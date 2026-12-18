// 読み取り系のコマンド。どれもファイルを書き換えない。

import { simplifyEffect, simplifyPaint, toHex } from "../lib/color.ts";
import { listFonts } from "../lib/fonts.ts";
import { letterSpacingValue, lineHeightValue, NameResolver, serializeNode, type SerializeOptions } from "../lib/serialize.ts";
import { pruneRaw } from "../lib/raw.ts";
import { brief, getNode, getNodes, getSceneNode, invalid, isMixed, nodePath, pageOf, PluginError, round, toPlain, yieldEvery } from "../lib/util.ts";
import type { CommandContext, Handler } from "./types.ts";

function serializeOptions(params: Record<string, unknown>): SerializeOptions {
  return {
    depth: typeof params.depth === "number" ? params.depth : -1,
    includeHidden: params.includeHidden !== false,
    textSegments: params.textSegments !== false,
    maxNodes: typeof params.maxNodes === "number" ? params.maxNodes : 20000,
  };
}

async function getDocumentInfo() {
  const page = figma.currentPage;
  await page.loadAsync();
  return {
    fileName: figma.root.name,
    fileKey: figma.fileKey ?? null,
    editorType: figma.editorType,
    currentPage: { id: page.id, name: page.name, childCount: page.children.length },
    pages: figma.root.children.map((p) => ({ id: p.id, name: p.name, current: p.id === page.id })),
    children: page.children.map(brief),
    selection: page.selection.map((n) => ({ id: n.id, name: n.name, type: n.type })),
  };
}

async function getSelection(params: Record<string, unknown>) {
  const selection = figma.currentPage.selection;
  const result: Record<string, unknown> = {
    page: { id: figma.currentPage.id, name: figma.currentPage.name },
    selectionCount: selection.length,
  };
  if (params.detail) {
    const out = [];
    for (const node of selection) out.push(await serializeNode(node, serializeOptions(params)));
    result.selection = out;
  } else {
    result.selection = selection.map((n) => ({ ...brief(n), path: nodePath(n), visible: n.visible }));
  }
  return result;
}

async function readMyDesign(params: Record<string, unknown>) {
  const selection = figma.currentPage.selection;
  if (selection.length === 0) {
    throw new PluginError("Figma で何も選択されていません。読みたいレイヤーを選択してから呼んでください", "INVALID_PARAMS");
  }
  const out = [];
  for (const node of selection) out.push({ nodeId: node.id, document: await serializeNode(node, serializeOptions(params)) });
  return out;
}

async function getNodeInfo(params: Record<string, unknown>) {
  const node = await getNode(params.nodeId);
  return serializeNode(node, serializeOptions(params));
}

async function getNodesInfo(params: Record<string, unknown>) {
  const { nodes, missing } = await getNodes(params.nodeIds);
  const out = [];
  for (const node of nodes) out.push(await serializeNode(node, serializeOptions(params)));
  return missing.length ? { nodes: out, missing } : out;
}

async function getNodeRaw(params: Record<string, unknown>) {
  const node = await getSceneNode(params.nodeId);
  const exported = (await node.exportAsync({ format: "JSON_REST_V1" })) as Record<string, unknown>;
  const document = pruneRaw(exported.document, {
    depth: typeof params.depth === "number" ? params.depth : -1,
    fields: Array.isArray(params.fields) ? (params.fields as string[]) : undefined,
    omit: Array.isArray(params.omit) ? (params.omit as string[]) : undefined,
    includeHidden: params.includeHidden !== false,
  });
  if (params.includeDefinitions) {
    return { document, components: exported.components, componentSets: exported.componentSets, styles: exported.styles };
  }
  return document;
}

async function getNodeCss(params: Record<string, unknown>) {
  const root = await getSceneNode(params.nodeId);
  const maxDepth = typeof params.depth === "number" ? params.depth : 0;
  const includeHidden = params.includeHidden === true;
  const out: Array<Record<string, unknown>> = [];
  async function visit(node: SceneNode, level: number) {
    if (!includeHidden && !node.visible) return;
    out.push({ id: node.id, name: node.name, type: node.type, depth: level, css: await node.getCSSAsync() });
    if ((maxDepth === -1 || level < maxDepth) && "children" in node) {
      for (const child of node.children) await visit(child, level + 1);
    }
  }
  await visit(root, 0);
  return maxDepth === 0 ? out[0] : out;
}

function makeNameMatcher(name: unknown): ((value: string) => boolean) | null {
  if (typeof name !== "string" || name === "") return null;
  const regex = name.match(/^\/(.+)\/([a-z]*)$/);
  if (regex) {
    const re = new RegExp(regex[1]!, regex[2]);
    return (value) => re.test(value);
  }
  const needle = name.toLowerCase();
  return (value) => value.toLowerCase().includes(needle);
}

/** root から見て node が表示されているか（祖先に非表示がないか） */
function makeVisibility(root: BaseNode) {
  const cache = new Map<string, boolean>();
  const visible = (node: BaseNode): boolean => {
    if (node === root || node.type === "PAGE" || node.type === "DOCUMENT") return true;
    const hit = cache.get(node.id);
    if (hit !== undefined) return hit;
    const self = (node as SceneNode).visible !== false && (!node.parent || visible(node.parent));
    cache.set(node.id, self);
    return self;
  };
  return visible;
}

async function findNodes(params: Record<string, unknown>, ctx: CommandContext) {
  const nameMatch = makeNameMatcher(params.name);
  const textMatch = makeNameMatcher(params.text);
  const types = Array.isArray(params.types) && params.types.length ? (params.types as NodeType[]) : null;
  const limit = typeof params.limit === "number" ? params.limit : 200;
  const visibleOnly = params.visibleOnly === true;
  if (!nameMatch && !textMatch && !types) invalid("name / text / types のどれかを指定してください");

  let roots: BaseNode[];
  if (params.rootId) roots = [await getNode(params.rootId)];
  else if (params.allPages) {
    await figma.loadAllPagesAsync();
    roots = [...figma.root.children];
  } else roots = [figma.currentPage];

  const results: Array<Record<string, unknown>> = [];
  let scanned = 0;
  let truncated = false;
  for (const root of roots) {
    if (root.type === "PAGE") await root.loadAsync();
    const visible = makeVisibility(root);
    const searchTypes = textMatch ? (["TEXT"] as NodeType[]) : types;
    const container = root as BaseNode & ChildrenMixin;
    if (!("findAll" in container)) continue;
    const candidates: SceneNode[] = searchTypes
      ? (container as ChildrenMixin).findAllWithCriteria({ types: searchTypes as never[] })
      : (container as ChildrenMixin).findAll();
    for (const node of candidates) {
      scanned++;
      await yieldEvery(scanned, 500);
      if (types && !types.includes(node.type)) continue;
      if (nameMatch && !nameMatch(node.name)) continue;
      if (textMatch && !(node.type === "TEXT" && textMatch(node.characters))) continue;
      if (visibleOnly && !visible(node)) continue;
      if (results.length >= limit) {
        truncated = true;
        break;
      }
      const item: Record<string, unknown> = { ...brief(node), path: nodePath(node) };
      if (roots.length > 1) item.page = root.name;
      if (node.type === "TEXT") item.characters = node.characters.length > 200 ? node.characters.slice(0, 200) + "…" : node.characters;
      if (!node.visible) item.visible = false;
      results.push(item);
    }
    ctx.progress({ message: `${root.name}: ${results.length} 件`, processed: scanned });
    if (truncated) break;
  }
  return { count: results.length, truncated, limit, nodes: results };
}

async function scanTextNodes(params: Record<string, unknown>, ctx: CommandContext) {
  const root = await getNode(params.nodeId ?? figma.currentPage.id);
  const visibleOnly = params.visibleOnly !== false;
  const visible = makeVisibility(root);
  const list: TextNode[] = [];
  if (root.type === "TEXT") list.push(root);
  if ("findAllWithCriteria" in root) list.push(...(root as ChildrenMixin).findAllWithCriteria({ types: ["TEXT"] }));
  const textNodes = [];
  let index = 0;
  for (const node of list) {
    index++;
    await yieldEvery(index, 300);
    if (visibleOnly && !visible(node)) continue;
    const font = node.fontName;
    const box = node.absoluteBoundingBox;
    textNodes.push({
      id: node.id,
      name: node.name,
      characters: node.characters,
      fontFamily: isMixed(font) ? "MIXED" : font.family,
      fontStyle: isMixed(font) ? "MIXED" : font.style,
      fontSize: isMixed(node.fontSize) ? "MIXED" : node.fontSize,
      x: box ? round(box.x) : round(node.x),
      y: box ? round(box.y) : round(node.y),
      width: round(node.width),
      height: round(node.height),
      path: nodePath(node),
    });
    if (index % 500 === 0) ctx.progress({ message: `テキスト ${index}/${list.length}`, processed: index, total: list.length });
  }
  return { success: true, count: textNodes.length, textNodes };
}

async function scanNodesByTypes(params: Record<string, unknown>) {
  const root = await getNode(params.nodeId ?? figma.currentPage.id);
  const types = params.types;
  if (!Array.isArray(types) || types.length === 0) invalid("types を指定してください（例: [\"COMPONENT\", \"FRAME\"]）");
  const visibleOnly = params.visibleOnly !== false;
  const visible = makeVisibility(root);
  const found = "findAllWithCriteria" in root ? (root as ChildrenMixin).findAllWithCriteria({ types: types as never[] }) : [];
  const matchingNodes = (found as SceneNode[])
    .filter((n) => !visibleOnly || visible(n))
    .map((n) => ({ id: n.id, name: n.name, type: n.type, bbox: { x: round(n.x), y: round(n.y), width: round(n.width), height: round(n.height) }, path: nodePath(n) }));
  return { success: true, count: matchingNodes.length, matchingNodes, searchedTypes: types };
}

async function getStyles() {
  const resolver = new NameResolver();
  const [paints, texts, effects, grids] = await Promise.all([
    figma.getLocalPaintStylesAsync(),
    figma.getLocalTextStylesAsync(),
    figma.getLocalEffectStylesAsync(),
    figma.getLocalGridStylesAsync(),
  ]);
  const colors = [];
  for (const style of paints) {
    await resolver.preloadPaints(style.paints);
    colors.push({
      id: style.id,
      name: style.name,
      key: style.key,
      description: style.description || undefined,
      paints: style.paints.map((p) => simplifyPaint(p, resolver.cachedVariable)),
    });
  }
  return {
    colors,
    texts: texts.map((style) => ({
      id: style.id,
      name: style.name,
      key: style.key,
      description: style.description || undefined,
      fontFamily: style.fontName.family,
      fontStyle: style.fontName.style,
      fontSize: style.fontSize,
      lineHeight: lineHeightValue(style.lineHeight),
      letterSpacing: letterSpacingValue(style.letterSpacing),
      textCase: style.textCase,
      textDecoration: style.textDecoration,
      paragraphSpacing: style.paragraphSpacing,
      paragraphIndent: style.paragraphIndent,
      leadingTrim: style.leadingTrim,
    })),
    effects: effects.map((style) => ({ id: style.id, name: style.name, key: style.key, effects: style.effects.map(simplifyEffect) })),
    grids: grids.map((style) => ({ id: style.id, name: style.name, key: style.key, layoutGrids: style.layoutGrids })),
  };
}

function variableValue(value: VariableValue, names: Map<string, string>): unknown {
  if (typeof value === "object" && value !== null) {
    if ("type" in value && value.type === "VARIABLE_ALIAS") return { alias: names.get(value.id) ?? value.id, aliasId: value.id };
    if ("r" in value) return toHex(value as RGBA);
  }
  return value;
}

async function getVariables(params: Record<string, unknown>) {
  const collections = await figma.variables.getLocalVariableCollectionsAsync();
  const filter = typeof params.collection === "string" ? params.collection.toLowerCase() : null;
  const all = await figma.variables.getLocalVariablesAsync();
  const names = new Map(all.map((v) => [v.id, v.name]));
  const byId = new Map(all.map((v) => [v.id, v]));
  const out = [];
  for (const collection of collections) {
    if (filter && !collection.name.toLowerCase().includes(filter) && collection.id !== params.collection) continue;
    const modeName = new Map(collection.modes.map((m) => [m.modeId, m.name]));
    const variables = [];
    for (const id of collection.variableIds) {
      const variable = byId.get(id) ?? (await figma.variables.getVariableByIdAsync(id));
      if (!variable) continue;
      const values: Record<string, unknown> = {};
      for (const [modeId, value] of Object.entries(variable.valuesByMode)) {
        values[modeName.get(modeId) ?? modeId] = variableValue(value, names);
      }
      const entry: Record<string, unknown> = { id: variable.id, name: variable.name, type: variable.resolvedType, values };
      if (variable.description) entry.description = variable.description;
      if (params.includeScopes) entry.scopes = variable.scopes;
      if (Object.keys(variable.codeSyntax).length) entry.codeSyntax = variable.codeSyntax;
      variables.push(entry);
    }
    out.push({
      id: collection.id,
      name: collection.name,
      modes: collection.modes.map((m) => ({ id: m.modeId, name: m.name })),
      defaultMode: modeName.get(collection.defaultModeId),
      variables,
    });
  }
  const result: Record<string, unknown> = { collections: out };
  if (params.includeLibraries) {
    try {
      result.libraryCollections = await figma.teamLibrary.getAvailableLibraryVariableCollectionsAsync();
    } catch (error) {
      result.libraryCollections = { error: String(error) };
    }
  }
  return toPlain(result);
}

async function getLocalComponents(params: Record<string, unknown>, ctx: CommandContext) {
  ctx.progress({ message: "全ページを読み込んでいます" });
  await figma.loadAllPagesAsync();
  const nameMatch = makeNameMatcher(params.name);
  const found = figma.root.findAllWithCriteria({ types: ["COMPONENT", "COMPONENT_SET"] });
  const components = [];
  const componentSets = [];
  for (const node of found) {
    if (nameMatch && !nameMatch(node.name) && !(node.parent && nameMatch(node.parent.name))) continue;
    const page = pageOf(node);
    if (node.type === "COMPONENT_SET") {
      const set: Record<string, unknown> = { id: node.id, name: node.name, key: node.key, page: page?.name, variantCount: node.children.length };
      if (node.description) set.description = node.description;
      if (params.includeProperties) set.componentPropertyDefinitions = safely(() => toPlain(node.componentPropertyDefinitions));
      componentSets.push(set);
    } else {
      const item: Record<string, unknown> = { id: node.id, name: node.name, key: node.key, page: page?.name };
      if (node.parent?.type === "COMPONENT_SET") item.componentSet = node.parent.name;
      else if (params.includeProperties) item.componentPropertyDefinitions = safely(() => toPlain(node.componentPropertyDefinitions));
      if (node.description) item.description = node.description;
      components.push(item);
    }
  }
  return { count: components.length, components, componentSets };
}

/** バリアントが衝突しているコンポーネントセットなどは、プロパティを読むだけで例外になる */
function safely<T>(read: () => T): T | { error: string } {
  try {
    return read();
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

async function resolveInstance(params: Record<string, unknown>): Promise<InstanceNode> {
  if (params.instanceNodeId || params.nodeId) {
    const node = await getNode(params.instanceNodeId ?? params.nodeId);
    if (node.type !== "INSTANCE") throw new PluginError(`インスタンスではありません: ${node.id} (${node.type})`, "INVALID_PARAMS");
    return node;
  }
  const instance = figma.currentPage.selection.find((n) => n.type === "INSTANCE");
  if (!instance) throw new PluginError("インスタンスを選択するか instanceNodeId を指定してください", "INVALID_PARAMS");
  return instance as InstanceNode;
}

async function getInstanceOverrides(params: Record<string, unknown>) {
  const instance = await resolveInstance(params);
  const main = await instance.getMainComponentAsync();
  return {
    success: true,
    sourceInstanceId: instance.id,
    name: instance.name,
    mainComponentId: main?.id ?? null,
    mainComponentName: main?.name ?? null,
    componentProperties: safely(() => toPlain(instance.componentProperties)),
    overridesCount: instance.overrides.length,
    overrides: instance.overrides.map((o) => ({ id: o.id, overriddenFields: o.overriddenFields })),
  };
}

async function getAnnotations(params: Record<string, unknown>) {
  const includeCategories = params.includeCategories !== false;
  const categories = includeCategories ? await figma.annotations.getAnnotationCategoriesAsync() : [];
  const categoryLabel = new Map(categories.map((c) => [c.id, c.label]));
  const collect = (root: BaseNode) => {
    const out: Array<Record<string, unknown>> = [];
    const visit = (node: BaseNode) => {
      if ("annotations" in node && (node as SceneNode & { annotations: readonly Annotation[] }).annotations.length) {
        out.push({
          nodeId: node.id,
          name: node.name,
          annotations: (node as SceneNode & { annotations: readonly Annotation[] }).annotations.map((a) => ({
            ...(toPlain(a) as Record<string, unknown>),
            category: a.categoryId ? categoryLabel.get(a.categoryId) : undefined,
          })),
        });
      }
      if ("children" in node) for (const child of (node as ChildrenMixin).children) visit(child);
    };
    visit(root);
    return out;
  };
  const root = params.nodeId ? await getNode(params.nodeId) : figma.currentPage;
  const result: Record<string, unknown> = { annotatedNodes: collect(root) };
  if (includeCategories) result.categories = categories.map((c) => ({ id: c.id, label: c.label, color: c.color, isPreset: c.isPreset }));
  return result;
}

async function getReactions(params: Record<string, unknown>) {
  const { nodes, missing } = await getNodes(params.nodeIds);
  const found: Array<Record<string, unknown>> = [];
  const visit = (node: SceneNode, depth: number) => {
    if ("reactions" in node && node.reactions.length) {
      found.push({ id: node.id, name: node.name, type: node.type, depth, path: nodePath(node), reactions: toPlain(node.reactions) });
    }
    if ("children" in node) for (const child of node.children) visit(child, depth + 1);
  };
  for (const node of nodes) visit(node, 0);
  return { nodesCount: nodes.length, nodesWithReactions: found.length, nodes: found, missing };
}

const MIME: Record<string, string> = { PNG: "image/png", JPG: "image/jpeg", SVG: "image/svg+xml", PDF: "application/pdf" };

async function exportNodeAsImage(params: Record<string, unknown>) {
  const node = await getSceneNode(params.nodeId);
  const format = String(params.format ?? "PNG").toUpperCase();
  if (!MIME[format]) invalid(`format は PNG / JPG / SVG / PDF のどれかです: ${format}`);
  const base: Record<string, unknown> = {};
  if (params.contentsOnly !== undefined) base.contentsOnly = params.contentsOnly;
  if (params.useAbsoluteBounds !== undefined) base.useAbsoluteBounds = params.useAbsoluteBounds;
  if (format === "SVG") {
    const svg = await node.exportAsync({
      ...base,
      format: "SVG_STRING",
      svgOutlineText: params.svgOutlineText !== false,
      svgIdAttribute: params.svgIdAttribute === true,
      svgSimplifyStroke: params.svgSimplifyStroke !== false,
    } as ExportSettingsSVGString);
    return { nodeId: node.id, name: node.name, format, mimeType: MIME.SVG, svg };
  }
  let constraint: ExportSettingsConstraints | undefined;
  if (format === "PDF") constraint = undefined; // PDF の書き出し設定に constraint はない
  else if (typeof params.width === "number") constraint = { type: "WIDTH", value: params.width };
  else if (typeof params.height === "number") constraint = { type: "HEIGHT", value: params.height };
  else constraint = { type: "SCALE", value: typeof params.scale === "number" ? params.scale : 1 };
  const settings = { ...base, format, ...(constraint ? { constraint } : {}) } as ExportSettings;
  const bytes = await node.exportAsync(settings);
  return {
    nodeId: node.id,
    name: node.name,
    format,
    mimeType: MIME[format],
    width: round(node.width),
    height: round(node.height),
    scale: constraint?.type === "SCALE" ? constraint.value : undefined,
    byteLength: bytes.byteLength,
    bytes,
  };
}

async function getFonts(params: Record<string, unknown>) {
  const fonts = await listFonts();
  const query = typeof params.query === "string" ? params.query.toLowerCase() : "";
  const families = new Map<string, string[]>();
  for (const font of fonts) {
    const family = font.fontName.family;
    if (query && !family.toLowerCase().includes(query)) continue;
    const styles = families.get(family) ?? [];
    styles.push(font.fontName.style);
    families.set(family, styles);
  }
  const limit = typeof params.limit === "number" ? params.limit : 300;
  const list = [...families.entries()].slice(0, limit).map(([family, styles]) => ({ family, styles }));
  return { totalFamilies: families.size, truncated: families.size > list.length, families: list };
}

async function setCurrentPage(params: Record<string, unknown>) {
  let page: PageNode | undefined;
  if (params.pageId) {
    const node = await getNode(params.pageId);
    if (node.type !== "PAGE") invalid(`ページの ID ではありません: ${node.id} (${node.type})`);
    page = node;
  } else if (typeof params.pageName === "string") {
    const name = params.pageName.toLowerCase();
    page = figma.root.children.find((p) => p.name.toLowerCase() === name) ?? figma.root.children.find((p) => p.name.toLowerCase().includes(name));
  }
  if (!page) invalid("pageId か pageName で開くページを指定してください");
  await figma.setCurrentPageAsync(page);
  return { id: page.id, name: page.name };
}

async function setFocus(params: Record<string, unknown>) {
  const node = await getSceneNode(params.nodeId);
  const page = pageOf(node);
  if (page && page !== figma.currentPage) await figma.setCurrentPageAsync(page);
  figma.currentPage.selection = [node];
  figma.viewport.scrollAndZoomIntoView([node]);
  return { success: true, id: node.id, name: node.name, page: page?.name, message: `Focused on node "${node.name}"` };
}

async function setSelections(params: Record<string, unknown>) {
  const { nodes, missing } = await getNodes(params.nodeIds);
  if (nodes.length === 0) throw new PluginError(`ノードが見つかりません: ${missing.join(", ")}`, "NOT_FOUND");
  const page = pageOf(nodes[0]!);
  if (page && page !== figma.currentPage) await figma.setCurrentPageAsync(page);
  const onPage = nodes.filter((n) => pageOf(n) === figma.currentPage);
  const otherPages = nodes.filter((n) => pageOf(n) !== figma.currentPage).map((n) => n.id);
  figma.currentPage.selection = onPage;
  figma.viewport.scrollAndZoomIntoView(onPage);
  return {
    success: true,
    count: onPage.length,
    selectedNodes: onPage.map((n) => ({ id: n.id, name: n.name })),
    notFoundIds: missing,
    skippedOtherPageIds: otherPages,
  };
}

async function notify(params: Record<string, unknown>) {
  const message = String(params.message ?? "");
  if (!message) invalid("message を指定してください");
  figma.notify(message, { timeout: typeof params.timeout === "number" ? params.timeout : 4000, error: params.error === true });
  return { success: true };
}

export const readCommands: Record<string, Handler> = {
  get_document_info: getDocumentInfo,
  get_selection: getSelection,
  read_my_design: readMyDesign,
  get_node_info: getNodeInfo,
  get_nodes_info: getNodesInfo,
  get_node_raw: getNodeRaw,
  get_node_css: getNodeCss,
  find_nodes: findNodes,
  scan_text_nodes: scanTextNodes,
  scan_nodes_by_types: scanNodesByTypes,
  get_styles: getStyles,
  get_variables: getVariables,
  get_local_components: getLocalComponents,
  get_instance_overrides: getInstanceOverrides,
  get_annotations: getAnnotations,
  get_reactions: getReactions,
  export_node_as_image: exportNodeAsImage,
  get_fonts: getFonts,
  set_current_page: setCurrentPage,
  set_focus: setFocus,
  set_selections: setSelections,
  notify,
};

export { resolveInstance };
