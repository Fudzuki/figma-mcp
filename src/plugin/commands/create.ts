// ノードを作るコマンド。

import { normalizeEffects, normalizePaints, solidPaint } from "../lib/color.ts";
import { instanceWarnings } from "../lib/components.ts";
import { loadFont, resolveFont } from "../lib/fonts.ts";
import { nameWarnings } from "../lib/naming.ts";
import { appendTo, brief, getNode, getNodes, getParent, getSceneNode, invalid, PluginError } from "../lib/util.ts";
import { applyAutoLayout, applySizing } from "./layout.ts";
import { applyTextProps } from "./text.ts";
import type { Handler } from "./types.ts";

type Params = Record<string, unknown>;

function num(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && !Number.isNaN(Number(value))) return Number(value);
  return undefined;
}

/** 塗り・線・角丸・効果など、多くのノードに共通する見た目を当てる */
export function applyAppearance(node: SceneNode, params: Params) {
  if (params.fills !== undefined && "fills" in node) node.fills = normalizePaints(params.fills);
  else if (params.fillColor !== undefined && "fills" in node) node.fills = params.fillColor === null ? [] : [solidPaint(params.fillColor)];

  if (params.strokes !== undefined && "strokes" in node) node.strokes = normalizePaints(params.strokes);
  else if (params.strokeColor !== undefined && "strokes" in node) node.strokes = params.strokeColor === null ? [] : [solidPaint(params.strokeColor)];
  if (num(params.strokeWeight) !== undefined && "strokeWeight" in node) node.strokeWeight = num(params.strokeWeight)!;
  if (typeof params.strokeAlign === "string" && "strokeAlign" in node) node.strokeAlign = params.strokeAlign as "CENTER" | "INSIDE" | "OUTSIDE";
  if (Array.isArray(params.dashPattern) && "dashPattern" in node) node.dashPattern = params.dashPattern as number[];

  if (num(params.cornerRadius) !== undefined && "cornerRadius" in node) (node as SceneNode & CornerMixin).cornerRadius = num(params.cornerRadius)!;
  if (params.effects !== undefined && "effects" in node) node.effects = normalizeEffects(params.effects);
  if (num(params.opacity) !== undefined && "opacity" in node) node.opacity = num(params.opacity)!;
  if (num(params.rotation) !== undefined && "rotation" in node) node.rotation = num(params.rotation)!;
  if (typeof params.visible === "boolean") node.visible = params.visible;
  if (typeof params.locked === "boolean") node.locked = params.locked;
  if (typeof params.clipsContent === "boolean" && "clipsContent" in node) node.clipsContent = params.clipsContent;
  if (typeof params.blendMode === "string" && "blendMode" in node) node.blendMode = params.blendMode as BlendMode;
}

/** ページ直下の最上位どうしの間隔 */
const PAGE_GAP = 100;

/** ページ直下に x / y なしで置いたノードを、既存の内容の右に並べる（(0, 0) に重ねない） */
function placeBesideContent(node: SceneNode, page: BaseNode & ChildrenMixin) {
  let right = -Infinity;
  let top = Infinity;
  for (const child of page.children) {
    if (child === node) continue;
    right = Math.max(right, child.x + child.width);
    top = Math.min(top, child.y);
  }
  if (right === -Infinity) return;
  node.x = right + PAGE_GAP;
  node.y = top;
}

/** 親に入れてから位置を決める（x / y は親からの相対。ページ直下で x / y がなければ既存の内容の右） */
export async function place(node: SceneNode, params: Params) {
  const parent = await getParent(params.parentId);
  appendTo(parent, node, params.index);
  // Auto Layout の子は ABSOLUTE にしてからでないと x / y が効かない
  if (typeof params.layoutPositioning === "string" && "layoutPositioning" in node) {
    node.layoutPositioning = params.layoutPositioning as "AUTO" | "ABSOLUTE";
  }
  const x = num(params.x);
  const y = num(params.y);
  if (x !== undefined) node.x = x;
  if (y !== undefined) node.y = y;
  if (x === undefined && y === undefined && parent.type === "PAGE") placeBesideContent(node, parent);
  applySizing(node, params);
}

function created(node: SceneNode, extra: Params = {}, warnings: string[] = []) {
  return { ...brief(node), parentId: node.parent?.id, ...extra, ...(warnings.length ? { warnings } : {}) };
}

async function createFrame(params: Params) {
  const frame = figma.createFrame();
  frame.name = typeof params.name === "string" ? params.name : "Frame";
  frame.resize(num(params.width) ?? 100, num(params.height) ?? 100);
  // Figma の既定の白い塗りは付けない（並べるためだけのフレームに色をベタ書きしない）
  if (params.fills === undefined && params.fillColor === undefined) frame.fills = [];
  applyAppearance(frame, params);
  // HUG は Auto Layout を有効にした後、FILL は Auto Layout の親に入れた後でないと指定できないので最後に当てる
  const withoutSizing = { ...params, layoutSizingHorizontal: undefined, layoutSizingVertical: undefined };
  await place(frame, withoutSizing);
  const layoutMode = params.layoutMode as string | undefined;
  if (layoutMode && layoutMode !== "NONE") {
    applyAutoLayout(frame, withoutSizing);
    // 大きさを書いた向きは固定、書かなかった向きは中身に合わせる（Figma の createAutoLayout と同じ）
    if (params.layoutSizingHorizontal === undefined) frame.layoutSizingHorizontal = num(params.width) !== undefined ? "FIXED" : "HUG";
    if (params.layoutSizingVertical === undefined) frame.layoutSizingVertical = num(params.height) !== undefined ? "FIXED" : "HUG";
  }
  applySizing(frame, params);
  const warnings = [...nameWarnings(frame, params.name), ...(await instanceWarnings(frame, params.name))];
  return created(frame, { layoutMode: frame.layoutMode }, warnings);
}

async function createShape(params: Params) {
  const shape = String(params.shape ?? params.type ?? "RECTANGLE").toUpperCase();
  let node: SceneNode;
  switch (shape) {
    case "RECTANGLE":
      node = figma.createRectangle();
      break;
    case "ELLIPSE":
      node = figma.createEllipse();
      if (params.arcData) (node as EllipseNode).arcData = params.arcData as ArcData;
      break;
    case "POLYGON":
      node = figma.createPolygon();
      if (num(params.pointCount)) (node as PolygonNode).pointCount = num(params.pointCount)!;
      break;
    case "STAR":
      node = figma.createStar();
      if (num(params.pointCount)) (node as StarNode).pointCount = num(params.pointCount)!;
      if (num(params.innerRadius) !== undefined) (node as StarNode).innerRadius = num(params.innerRadius)!;
      break;
    case "LINE": {
      const line = figma.createLine();
      line.resize(num(params.length) ?? num(params.width) ?? 100, 0);
      if (params.strokeColor === undefined && params.strokes === undefined) line.strokes = [solidPaint("#000000")];
      node = line;
      break;
    }
    default:
      return invalid(`shape は RECTANGLE / ELLIPSE / POLYGON / STAR / LINE のどれかです: ${shape}`);
  }
  node.name = typeof params.name === "string" ? params.name : shape.charAt(0) + shape.slice(1).toLowerCase();
  if (shape !== "LINE") (node as RectangleNode).resize(num(params.width) ?? 100, num(params.height) ?? 100);
  applyAppearance(node, params);
  await place(node, params);
  return created(node, {}, nameWarnings(node, params.name));
}

const CJK = /[぀-ヿ㐀-鿿＀-￯]/;
const JAPANESE_FALLBACKS = ["Noto Sans JP", "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic", "Meiryo"];

async function defaultFont(text: string, weight?: number, italic?: boolean, style?: string): Promise<FontName> {
  if (CJK.test(text)) {
    for (const family of JAPANESE_FALLBACKS) {
      try {
        return await resolveFont(family, style, weight, italic);
      } catch {
        // 次の候補へ
      }
    }
  }
  return resolveFont("Inter", style, weight, italic);
}

async function createText(params: Params) {
  const text = params.text === undefined ? "Text" : String(params.text);
  const weight = num(params.fontWeight);
  const italic = params.italic === true;
  const style = typeof params.fontStyle === "string" ? params.fontStyle : undefined;
  const font =
    typeof params.fontFamily === "string" && params.fontFamily
      ? await resolveFont(params.fontFamily, style, weight, italic)
      : await defaultFont(text, weight, italic, style);
  await loadFont(font);
  const node = figma.createText();
  node.fontName = font;
  node.characters = text;
  node.name = typeof params.name === "string" && params.name ? params.name : text.slice(0, 40) || "Text";
  node.fontSize = num(params.fontSize) ?? 14;
  const color = params.fontColor ?? params.color;
  node.fills = params.fills !== undefined ? normalizePaints(params.fills) : [solidPaint(color ?? "#000000")];
  await applyTextProps(node, { ...params, fontFamily: undefined, fontStyle: undefined, fontWeight: undefined, fontSize: undefined, fills: undefined, color: undefined });
  if (num(params.width) !== undefined) {
    node.resize(num(params.width)!, num(params.height) ?? node.height);
    node.textAutoResize = (params.textAutoResize as TextNode["textAutoResize"]) ?? (num(params.height) !== undefined ? "NONE" : "HEIGHT");
  }
  applyAppearance(node, { ...params, fills: undefined, fillColor: undefined });
  await place(node, params);
  return created(node, { characters: node.characters, fontName: node.fontName, fontSize: node.fontSize });
}

async function createSection(params: Params) {
  const section = figma.createSection();
  section.name = typeof params.name === "string" ? params.name : "Section";
  section.resizeWithoutConstraints(num(params.width) ?? 100, num(params.height) ?? 100);
  if (params.fillColor !== undefined || params.fills !== undefined) applyAppearance(section as unknown as SceneNode, { fills: params.fills, fillColor: params.fillColor });
  if (params.parentId) {
    const parent = await getNode(params.parentId);
    if (parent.type !== "SECTION" && parent.type !== "PAGE") invalid("セクションはページか別のセクションの中にしか置けません");
    (parent as SectionNode).appendChild(section);
  }
  if (num(params.x) !== undefined) section.x = num(params.x)!;
  if (num(params.y) !== undefined) section.y = num(params.y)!;
  if (num(params.x) === undefined && num(params.y) === undefined && section.parent?.type === "PAGE") placeBesideContent(section, section.parent);
  return created(section, {}, nameWarnings(section, params.name));
}

async function createPage(params: Params) {
  const page = figma.createPage();
  page.name = typeof params.name === "string" ? params.name : "Page";
  if (num(params.index) !== undefined) figma.root.insertChild(num(params.index)!, page);
  if (params.switchTo) await figma.setCurrentPageAsync(page);
  return { id: page.id, name: page.name, index: figma.root.children.indexOf(page) };
}

async function createFromSvg(params: Params) {
  const svg = params.svg;
  if (typeof svg !== "string" || !svg.includes("<svg")) invalid("svg に SVG の文字列を渡してください");
  const node = figma.createNodeFromSvg(svg);
  if (typeof params.name === "string") node.name = params.name;
  if (num(params.width) !== undefined || num(params.height) !== undefined) {
    const w = num(params.width) ?? (node.width * (num(params.height)! / node.height));
    const h = num(params.height) ?? (node.height * (num(params.width)! / node.width));
    node.resize(w, h);
  }
  await place(node, params);
  return created(node, {}, nameWarnings(node, params.name));
}

function toBytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (typeof value === "string") return figma.base64Decode(value.replace(/^data:[^,]+,/, ""));
  return invalid("画像（image / imageBase64）を渡してください");
}

export async function makeImage(params: Params): Promise<Image> {
  const bytes = toBytes(params.image ?? params.imageBase64);
  try {
    return figma.createImage(bytes);
  } catch (error) {
    throw new PluginError(`Figma が画像を受け付けませんでした（PNG / JPG / GIF / WEBP、4096px 以内）: ${String(error)}`, "INVALID_PARAMS");
  }
}

async function createImage(params: Params) {
  const image = await makeImage(params);
  const size = await image.getSizeAsync();
  let width = num(params.width);
  let height = num(params.height);
  if (width === undefined && height === undefined) {
    width = size.width;
    height = size.height;
  } else if (width === undefined) width = (height! * size.width) / size.height;
  else if (height === undefined) height = (width * size.height) / size.width;
  const rect = figma.createRectangle();
  rect.name = typeof params.name === "string" ? params.name : "Image";
  rect.resize(width!, height!);
  rect.fills = [{ type: "IMAGE", imageHash: image.hash, scaleMode: (params.scaleMode as ImagePaint["scaleMode"]) ?? "FILL" }];
  applyAppearance(rect, { ...params, fills: undefined, fillColor: undefined });
  await place(rect, params);
  return created(rect, { imageHash: image.hash, imageWidth: size.width, imageHeight: size.height }, nameWarnings(rect, params.name));
}

async function cloneNode(params: Params) {
  const node = await getSceneNode(params.nodeId);
  const clone = node.clone();
  if (params.parentId) {
    appendTo(await getParent(params.parentId), clone, params.index);
  } else if (node.parent && "insertChild" in node.parent) {
    const parent = node.parent as BaseNode & ChildrenMixin;
    parent.insertChild(num(params.index) ?? parent.children.indexOf(node) + 1, clone);
  }
  if (num(params.x) !== undefined) clone.x = num(params.x)!;
  if (num(params.y) !== undefined) clone.y = num(params.y)!;
  if (num(params.x) === undefined && num(params.y) === undefined && clone.parent?.type === "PAGE") placeBesideContent(clone, clone.parent);
  if (typeof params.name === "string") clone.name = params.name;
  return created(clone);
}

async function groupNodes(params: Params) {
  const { nodes, missing } = await getNodes(params.nodeIds);
  if (missing.length) invalid(`見つからないノードがあります: ${missing.join(", ")}`);
  const parent = params.parentId ? await getParent(params.parentId) : (nodes[0]!.parent as BaseNode & ChildrenMixin);
  const group = figma.group(nodes, parent, num(params.index));
  if (typeof params.name === "string") group.name = params.name;
  return created(group, { childCount: group.children.length }, nameWarnings(group, params.name));
}

async function ungroupNode(params: Params) {
  const node = await getSceneNode(params.nodeId);
  if (!("children" in node)) invalid(`子を持つノードではありません: ${node.id} (${node.type})`);
  const children = figma.ungroup(node as SceneNode & ChildrenMixin);
  return { ungrouped: node.id, children: children.map(brief) };
}

async function booleanOperation(params: Params) {
  const { nodes, missing } = await getNodes(params.nodeIds);
  if (missing.length) invalid(`見つからないノードがあります: ${missing.join(", ")}`);
  const parent = nodes[0]!.parent as BaseNode & ChildrenMixin;
  const op = String(params.operation ?? "UNION").toUpperCase();
  const fn = { UNION: figma.union, SUBTRACT: figma.subtract, INTERSECT: figma.intersect, EXCLUDE: figma.exclude }[op];
  if (!fn) invalid("operation は UNION / SUBTRACT / INTERSECT / EXCLUDE のどれかです");
  const result = fn.call(figma, nodes, parent);
  if (typeof params.name === "string") result.name = params.name;
  return created(result);
}

async function flattenNodes(params: Params) {
  const { nodes, missing } = await getNodes(params.nodeIds);
  if (missing.length) invalid(`見つからないノードがあります: ${missing.join(", ")}`);
  const vector = figma.flatten(nodes);
  if (typeof params.name === "string") vector.name = params.name;
  return created(vector);
}

async function deleteNode(params: Params) {
  const node = await getSceneNode(params.nodeId);
  const info = { id: node.id, name: node.name, type: node.type };
  try {
    node.remove();
  } catch (error) {
    throw new PluginError(`削除できません（インスタンスの中の要素は消せません）: ${String(error)}`, "INVALID_PARAMS");
  }
  return info;
}

async function deleteMultipleNodes(params: Params) {
  const { nodes, missing } = await getNodes(params.nodeIds);
  const results: Array<Record<string, unknown>> = missing.map((id) => ({ success: false, nodeId: id, error: "not found" }));
  let deleted = 0;
  for (const node of nodes) {
    try {
      const info = { id: node.id, name: node.name, type: node.type };
      node.remove();
      deleted++;
      results.push({ success: true, nodeId: info.id, nodeInfo: info });
    } catch (error) {
      results.push({ success: false, nodeId: node.id, error: String(error) });
    }
  }
  return { success: deleted > 0, nodesDeleted: deleted, nodesFailed: results.length - deleted, results };
}

export const createCommands: Record<string, Handler> = {
  create_frame: createFrame,
  create_rectangle: (p) => createShape({ ...p, shape: "RECTANGLE" }),
  create_ellipse: (p) => createShape({ ...p, shape: "ELLIPSE" }),
  create_shape: createShape,
  create_text: createText,
  create_section: createSection,
  create_page: createPage,
  create_from_svg: createFromSvg,
  create_image: createImage,
  clone_node: cloneNode,
  group_nodes: groupNodes,
  ungroup_node: ungroupNode,
  boolean_operation: booleanOperation,
  flatten_nodes: flattenNodes,
  delete_node: deleteNode,
  delete_multiple_nodes: deleteMultipleNodes,
};

