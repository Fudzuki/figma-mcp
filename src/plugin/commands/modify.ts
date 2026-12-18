// 既存ノードの見た目・位置・大きさ・親を変えるコマンド。

import { normalizeEffects, normalizePaints, simplifyEffect, simplifyPaint, solidPaint } from "../lib/color.ts";
import { forgetComponentIndex } from "../lib/components.ts";
import { nameWarnings } from "../lib/naming.ts";
import { appendTo, getNodes, getParent, getSceneNode, invalid, isMixed, PluginError, round, toPlain } from "../lib/util.ts";
import { makeImage } from "./create.ts";
import { applyTextProps } from "./text.ts";
import { loadTextNodeFonts, loadTextStyleFont } from "../lib/fonts.ts";
import type { Handler } from "./types.ts";

type Params = Record<string, unknown>;

function num(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** { r, g, b, a } をばらで渡す形と、color にまとめて渡す形の両方を受ける */
function colorParam(params: Params): unknown {
  if (params.color !== undefined) return params.color;
  if (params.r !== undefined || params.g !== undefined || params.b !== undefined) {
    return { r: params.r ?? 0, g: params.g ?? 0, b: params.b ?? 0, a: params.a ?? 1 };
  }
  return invalid("color（\"#RRGGBB\" か {r,g,b,a}）を指定してください");
}

function requireFills(node: SceneNode): asserts node is SceneNode & MinimalFillsMixin {
  if (!("fills" in node)) throw new PluginError(`このノードは塗りを持てません: ${node.id} (${node.type})`, "INVALID_PARAMS");
}

function requireStrokes(node: SceneNode): asserts node is SceneNode & MinimalStrokesMixin {
  if (!("strokes" in node)) throw new PluginError(`このノードは線を持てません: ${node.id} (${node.type})`, "INVALID_PARAMS");
}

function paintsOut(paints: ReadonlyArray<Paint> | typeof figma.mixed) {
  return isMixed(paints) ? "MIXED" : paints.map((p) => simplifyPaint(p));
}

async function setFillColor(params: Params) {
  const node = await getSceneNode(params.nodeId);
  requireFills(node);
  node.fills = [solidPaint(colorParam(params))];
  return { id: node.id, name: node.name, fills: paintsOut(node.fills) };
}

async function setFills(params: Params) {
  const node = await getSceneNode(params.nodeId);
  const target = params.target === "strokes" ? "strokes" : "fills";
  if (target === "fills") {
    requireFills(node);
    node.fills = normalizePaints(params.fills ?? params.paints);
    return { id: node.id, name: node.name, fills: paintsOut(node.fills) };
  }
  requireStrokes(node);
  node.strokes = normalizePaints(params.fills ?? params.paints ?? params.strokes);
  return { id: node.id, name: node.name, strokes: paintsOut(node.strokes) };
}

async function setStrokeColor(params: Params) {
  const node = await getSceneNode(params.nodeId);
  requireStrokes(node);
  if (params.color === null) node.strokes = [];
  else node.strokes = [solidPaint(colorParam(params))];
  const weight = num(params.weight) ?? num(params.strokeWeight);
  if (weight !== undefined) node.strokeWeight = weight;
  if (typeof params.align === "string" || typeof params.strokeAlign === "string") {
    node.strokeAlign = (params.align ?? params.strokeAlign) as "CENTER" | "INSIDE" | "OUTSIDE";
  }
  if (Array.isArray(params.dashPattern)) node.dashPattern = params.dashPattern as number[];
  const weights = params.weights as Record<string, number> | undefined;
  if (weights && "strokeTopWeight" in node) {
    const individual = node as SceneNode & IndividualStrokesMixin;
    if (weights.top !== undefined) individual.strokeTopWeight = weights.top;
    if (weights.right !== undefined) individual.strokeRightWeight = weights.right;
    if (weights.bottom !== undefined) individual.strokeBottomWeight = weights.bottom;
    if (weights.left !== undefined) individual.strokeLeftWeight = weights.left;
  }
  return {
    id: node.id,
    name: node.name,
    strokes: paintsOut(node.strokes),
    strokeWeight: isMixed(node.strokeWeight) ? "MIXED" : node.strokeWeight,
    strokeAlign: node.strokeAlign,
  };
}

async function setEffects(params: Params) {
  const node = await getSceneNode(params.nodeId);
  if (!("effects" in node)) throw new PluginError(`このノードは効果を持てません: ${node.id} (${node.type})`, "INVALID_PARAMS");
  node.effects = normalizeEffects(params.effects);
  return { id: node.id, name: node.name, effects: node.effects.map(simplifyEffect) };
}

async function setCornerRadius(params: Params) {
  const node = await getSceneNode(params.nodeId);
  if (!("cornerRadius" in node)) throw new PluginError(`このノードは角丸を持てません: ${node.id} (${node.type})`, "INVALID_PARAMS");
  const corners = node as SceneNode & CornerMixin & Partial<RectangleCornerMixin>;
  const radius = num(params.radius);
  const perCorner = {
    topLeftRadius: num(params.topLeft),
    topRightRadius: num(params.topRight),
    bottomRightRadius: num(params.bottomRight),
    bottomLeftRadius: num(params.bottomLeft),
  };
  const hasPerCorner = Object.values(perCorner).some((v) => v !== undefined);
  if (Array.isArray(params.corners) && params.corners.length === 4 && radius !== undefined) {
    // corners = [左上, 右上, 右下, 左下] の真偽値
    const flags = params.corners as boolean[];
    if (flags[0]) perCorner.topLeftRadius = radius;
    if (flags[1]) perCorner.topRightRadius = radius;
    if (flags[2]) perCorner.bottomRightRadius = radius;
    if (flags[3]) perCorner.bottomLeftRadius = radius;
  } else if (radius !== undefined) {
    corners.cornerRadius = radius;
  }
  if (hasPerCorner || Array.isArray(params.corners)) {
    if (!("topLeftRadius" in corners)) invalid("このノードは隅ごとの角丸を持てません");
    for (const [key, value] of Object.entries(perCorner)) {
      if (value !== undefined) (corners as unknown as Record<string, number>)[key] = value;
    }
  } else if (radius === undefined) {
    invalid("radius か topLeft / topRight / bottomRight / bottomLeft を指定してください");
  }
  if (num(params.smoothing) !== undefined) corners.cornerSmoothing = num(params.smoothing)!;
  return {
    id: node.id,
    name: node.name,
    cornerRadius: isMixed(corners.cornerRadius) ? "MIXED" : corners.cornerRadius,
    topLeftRadius: corners.topLeftRadius,
    topRightRadius: corners.topRightRadius,
    bottomRightRadius: corners.bottomRightRadius,
    bottomLeftRadius: corners.bottomLeftRadius,
    cornerSmoothing: corners.cornerSmoothing,
  };
}

async function moveNode(params: Params) {
  const node = await getSceneNode(params.nodeId);
  const x = num(params.x);
  const y = num(params.y);
  if (x === undefined && y === undefined) invalid("x か y を指定してください");
  if (x !== undefined) node.x = x;
  if (y !== undefined) node.y = y;
  return { id: node.id, name: node.name, x: round(node.x), y: round(node.y) };
}

async function resizeNode(params: Params) {
  const node = await getSceneNode(params.nodeId);
  if (!("resize" in node)) throw new PluginError(`このノードは大きさを変えられません: ${node.id} (${node.type})`, "INVALID_PARAMS");
  const width = num(params.width) ?? node.width;
  const height = num(params.height) ?? node.height;
  if (num(params.width) === undefined && num(params.height) === undefined) invalid("width か height を指定してください");
  if (params.withoutConstraints === true && "resizeWithoutConstraints" in node) node.resizeWithoutConstraints(width, height);
  else (node as SceneNode & LayoutMixin).resize(width, height);
  return { id: node.id, name: node.name, width: round(node.width), height: round(node.height) };
}

async function setParent(params: Params) {
  const node = await getSceneNode(params.nodeId);
  const parent = await getParent(params.parentId);
  for (let ancestor: BaseNode | null = parent; ancestor; ancestor = ancestor.parent) {
    if (ancestor.id === node.id) invalid("自分の子孫の中には移せません");
  }
  const absolute = node.absoluteTransform;
  appendTo(parent, node, params.index);
  if (num(params.x) !== undefined || num(params.y) !== undefined) {
    if (num(params.x) !== undefined) node.x = num(params.x)!;
    if (num(params.y) !== undefined) node.y = num(params.y)!;
  } else if (params.keepPosition !== false) {
    // 画面上の位置を変えずに親だけ変える（ページ直下なら絶対座標がそのまま x / y）
    const parentTransform: Transform = "absoluteTransform" in parent ? (parent as SceneNode).absoluteTransform : [[1, 0, 0], [0, 1, 0]];
    node.x = absolute[0][2] - parentTransform[0][2];
    node.y = absolute[1][2] - parentTransform[1][2];
  }
  return {
    id: node.id,
    name: node.name,
    parentId: parent.id,
    parentName: parent.name,
    x: round(node.x),
    y: round(node.y),
    index: parent.children.indexOf(node),
  };
}

async function renameNode(params: Params) {
  const node = await getSceneNode(params.nodeId);
  if (params.name === undefined || params.name === null) invalid("name を指定してください");
  const previousName = node.name;
  node.name = String(params.name);
  // コンポーネントの名前が変わったら、次に作るときの照合で探し直す
  if (node.type === "COMPONENT" || node.type === "COMPONENT_SET") forgetComponentIndex();
  const warnings = nameWarnings(node, node.name);
  return { id: node.id, previousName, name: node.name, ...(warnings.length ? { warnings } : {}) };
}

async function setImageFill(params: Params) {
  const node = await getSceneNode(params.nodeId);
  requireFills(node);
  const scaleMode = String(params.scaleMode ?? "FILL").toUpperCase() as ImagePaint["scaleMode"];
  if (!["FILL", "FIT", "CROP", "TILE"].includes(scaleMode)) invalid("scaleMode は FILL / FIT / CROP / TILE のどれかです");
  const image = await makeImage(params);
  const paint: ImagePaint = { type: "IMAGE", imageHash: image.hash, scaleMode };
  node.fills = params.append === true && !isMixed(node.fills) ? [...node.fills, paint] : [paint];
  let size: { width: number; height: number } | null = null;
  try {
    size = await image.getSizeAsync();
  } catch {
    size = null;
  }
  return { id: node.id, name: node.name, imageHash: image.hash, scaleMode, imageWidth: size?.width, imageHeight: size?.height };
}

const SPECIAL: Record<string, (node: SceneNode, value: unknown) => void> = {
  fills: (node, value) => ((node as SceneNode & MinimalFillsMixin).fills = normalizePaints(value)),
  strokes: (node, value) => ((node as SceneNode & MinimalStrokesMixin).strokes = normalizePaints(value)),
  effects: (node, value) => ((node as SceneNode & BlendMixin).effects = normalizeEffects(value)),
  width: (node, value) => (node as SceneNode & LayoutMixin).resize(Number(value), node.height),
  height: (node, value) => (node as SceneNode & LayoutMixin).resize(node.width, Number(value)),
};

const STYLE_SETTERS: Record<string, string> = {
  fillStyleId: "setFillStyleIdAsync",
  strokeStyleId: "setStrokeStyleIdAsync",
  effectStyleId: "setEffectStyleIdAsync",
  gridStyleId: "setGridStyleIdAsync",
  textStyleId: "setTextStyleIdAsync",
};

const TEXT_KEYS = new Set([
  "fontFamily",
  "fontStyle",
  "fontWeight",
  "fontSize",
  "lineHeight",
  "letterSpacing",
  "textCase",
  "textDecoration",
  "textAlignHorizontal",
  "textAlignVertical",
  "textAutoResize",
  "paragraphSpacing",
  "paragraphIndent",
  "hyperlink",
  "characters",
]);

/**
 * 任意のプロパティをまとめて代入する（Plugin API のプロパティ名そのまま）。
 * fills / strokes / effects は "#RRGGBB" などの簡単な書き方も受け付ける。テキストのフォント系は読み込んでから当てる。
 */
async function setNodeProperties(params: Params) {
  const ids = Array.isArray(params.nodeIds) ? params.nodeIds : [params.nodeId];
  const properties = params.properties as Params | undefined;
  if (!properties || typeof properties !== "object") invalid("properties に { プロパティ名: 値 } を渡してください");
  const { nodes, missing } = await getNodes(ids);
  const results = [];
  for (const node of nodes) {
    const applied: string[] = [];
    const errors: Record<string, string> = {};
    const textProps: Params = {};
    for (const [key, value] of Object.entries(properties)) {
      try {
        if (node.type === "TEXT" && TEXT_KEYS.has(key)) {
          textProps[key] = value;
          continue;
        }
        if (STYLE_SETTERS[key]) {
          // dynamic-page ではスタイル ID を直接代入できないので非同期の setter を使う
          const setter = (node as unknown as Record<string, (id: string) => Promise<void>>)[STYLE_SETTERS[key]];
          if (typeof setter !== "function") throw new Error(`${node.type} に ${key} はありません`);
          if (key === "textStyleId" && node.type === "TEXT") {
            await loadTextNodeFonts(node);
            await loadTextStyleFont(String(value ?? ""));
          }
          await setter.call(node, String(value ?? ""));
        } else if (SPECIAL[key]) SPECIAL[key](node, value);
        else if (key in node) (node as unknown as Params)[key] = value;
        else throw new Error(`${node.type} に ${key} はありません`);
        applied.push(key);
      } catch (error) {
        errors[key] = error instanceof Error ? error.message : String(error);
      }
    }
    if (Object.keys(textProps).length) {
      try {
        const characters = textProps.characters;
        delete textProps.characters;
        if (Object.keys(textProps).length) await applyTextProps(node as TextNode, textProps);
        if (characters !== undefined) (node as TextNode).characters = String(characters);
        applied.push(...Object.keys(textProps), ...(characters !== undefined ? ["characters"] : []));
      } catch (error) {
        errors.text = error instanceof Error ? error.message : String(error);
      }
    }
    const current: Params = {};
    for (const key of applied) {
      const value = (node as unknown as Params)[key];
      current[key] = key === "fills" || key === "strokes" ? paintsOut(value as Paint[]) : toPlain(value);
    }
    results.push({ id: node.id, name: node.name, applied: current, ...(Object.keys(errors).length ? { errors } : {}) });
  }
  return ids.length === 1 && !missing.length ? results[0] : { results, missing };
}

export const modifyCommands: Record<string, Handler> = {
  set_fill_color: setFillColor,
  set_fills: setFills,
  set_stroke_color: setStrokeColor,
  set_effects: setEffects,
  set_corner_radius: setCornerRadius,
  move_node: moveNode,
  resize_node: resizeNode,
  set_parent: setParent,
  rename_node: renameNode,
  set_image_fill: setImageFill,
  set_node_properties: setNodeProperties,
};
