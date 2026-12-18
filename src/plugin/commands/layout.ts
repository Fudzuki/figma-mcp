// Auto Layout まわり。個別のツール（set_layout_mode など）も残し、
// 中身は 1 つの applyAutoLayout にまとめた。

import { loadTextNodeFonts } from "../lib/fonts.ts";
import { getSceneNode, invalid, PluginError } from "../lib/util.ts";
import type { Handler } from "./types.ts";

type Params = Record<string, unknown>;
type LayoutContainer = FrameNode | ComponentNode | ComponentSetNode | InstanceNode;

function num(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function asContainer(node: SceneNode): LayoutContainer {
  if (node.type !== "FRAME" && node.type !== "COMPONENT" && node.type !== "COMPONENT_SET" && node.type !== "INSTANCE") {
    throw new PluginError(`Auto Layout は FRAME / COMPONENT / COMPONENT_SET / INSTANCE にしか設定できません（${node.type}）`, "INVALID_PARAMS");
  }
  return node;
}

function requireAutoLayout(node: LayoutContainer, what: string) {
  if (node.layoutMode === "NONE") {
    throw new PluginError(`${what} は Auto Layout のフレームにしか設定できません。先に layoutMode を HORIZONTAL か VERTICAL にしてください`, "INVALID_PARAMS");
  }
}

/** 自分自身の大きさの決め方（FIXED / HUG / FILL）。Auto Layout の子でも親でもよい */
export function applySizing(node: SceneNode, params: Params) {
  if (!("layoutSizingHorizontal" in node)) return;
  const h = params.layoutSizingHorizontal;
  const v = params.layoutSizingVertical;
  const valid = ["FIXED", "HUG", "FILL"];
  const parentIsAuto = !!node.parent && "layoutMode" in node.parent && (node.parent as FrameNode).layoutMode !== "NONE";
  const selfIsAuto = "layoutMode" in node && (node as FrameNode).layoutMode !== "NONE";
  for (const [axis, value] of [["Horizontal", h], ["Vertical", v]] as const) {
    if (value === undefined) continue;
    if (typeof value !== "string" || !valid.includes(value)) invalid(`layoutSizing${axis} は FIXED / HUG / FILL のどれかです`);
    if (value === "FILL" && !parentIsAuto) invalid(`FILL は Auto Layout のフレームの子にしか指定できません（${node.name}）`);
    if (value === "HUG" && !selfIsAuto && node.type !== "TEXT") invalid(`HUG は Auto Layout のフレームかテキストにしか指定できません（${node.name}）`);
    if (axis === "Horizontal") node.layoutSizingHorizontal = value as "FIXED" | "HUG" | "FILL";
    else node.layoutSizingVertical = value as "FIXED" | "HUG" | "FILL";
  }
  // 横幅を親に合わせるテキストは、幅を固定して高さだけ伸ばす（WIDTH_AND_HEIGHT のままだと横幅が潰れることがある）
  if (node.type === "TEXT" && h === "FILL" && node.textAutoResize === "WIDTH_AND_HEIGHT") node.textAutoResize = "HEIGHT";
}

export function applyAutoLayout(node: LayoutContainer, params: Params) {
  if (params.layoutMode !== undefined) {
    const mode = String(params.layoutMode).toUpperCase();
    if (!["NONE", "HORIZONTAL", "VERTICAL", "GRID"].includes(mode)) invalid("layoutMode は NONE / HORIZONTAL / VERTICAL / GRID のどれかです");
    node.layoutMode = mode as LayoutContainer["layoutMode"];
  }
  if (node.layoutMode === "NONE") return;

  const wrap = params.layoutWrap ?? params.wrap;
  if (wrap !== undefined) {
    const value = wrap === true ? "WRAP" : wrap === false ? "NO_WRAP" : String(wrap).toUpperCase();
    if (value === "WRAP" && node.layoutMode !== "HORIZONTAL" && node.layoutMode !== "VERTICAL") invalid("折り返し（WRAP）は HORIZONTAL か VERTICAL のときだけ使えます");
    node.layoutWrap = value as "WRAP" | "NO_WRAP";
  }

  const all = num(params.padding);
  const horizontal = num(params.paddingHorizontal) ?? all;
  const vertical = num(params.paddingVertical) ?? all;
  const top = num(params.paddingTop) ?? vertical;
  const right = num(params.paddingRight) ?? horizontal;
  const bottom = num(params.paddingBottom) ?? vertical;
  const left = num(params.paddingLeft) ?? horizontal;
  if (top !== undefined) node.paddingTop = top;
  if (right !== undefined) node.paddingRight = right;
  if (bottom !== undefined) node.paddingBottom = bottom;
  if (left !== undefined) node.paddingLeft = left;

  if (params.itemSpacing !== undefined) {
    if (params.itemSpacing === "AUTO") node.primaryAxisAlignItems = "SPACE_BETWEEN";
    else if (num(params.itemSpacing) !== undefined) node.itemSpacing = num(params.itemSpacing)!;
    else invalid("itemSpacing は数値か \"AUTO\" です");
  }
  if (params.counterAxisSpacing !== undefined) {
    if (node.layoutWrap !== "WRAP") invalid("counterAxisSpacing は layoutWrap が WRAP のときだけ設定できます");
    node.counterAxisSpacing = params.counterAxisSpacing === "AUTO" || params.counterAxisSpacing === null ? null : num(params.counterAxisSpacing)!;
  }

  if (params.primaryAxisAlignItems !== undefined) {
    const value = String(params.primaryAxisAlignItems).toUpperCase();
    if (!["MIN", "MAX", "CENTER", "SPACE_BETWEEN"].includes(value)) invalid("primaryAxisAlignItems は MIN / MAX / CENTER / SPACE_BETWEEN のどれかです");
    node.primaryAxisAlignItems = value as LayoutContainer["primaryAxisAlignItems"];
  }
  if (params.counterAxisAlignItems !== undefined) {
    const value = String(params.counterAxisAlignItems).toUpperCase();
    if (!["MIN", "MAX", "CENTER", "BASELINE"].includes(value)) invalid("counterAxisAlignItems は MIN / MAX / CENTER / BASELINE のどれかです");
    if (value === "BASELINE" && node.layoutMode !== "HORIZONTAL") invalid("BASELINE は HORIZONTAL のときだけ使えます");
    node.counterAxisAlignItems = value as LayoutContainer["counterAxisAlignItems"];
  }
  if (params.counterAxisAlignContent !== undefined) {
    if (node.layoutWrap !== "WRAP") invalid("counterAxisAlignContent は layoutWrap が WRAP のときだけ設定できます");
    node.counterAxisAlignContent = params.counterAxisAlignContent as "AUTO" | "SPACE_BETWEEN";
  }
  if (typeof params.itemReverseZIndex === "boolean") node.itemReverseZIndex = params.itemReverseZIndex;
  if (typeof params.strokesIncludedInLayout === "boolean") node.strokesIncludedInLayout = params.strokesIncludedInLayout;
  // GRID（新しい Auto Layout のグリッド）用の値はそのまま渡す
  for (const key of ["gridRowCount", "gridColumnCount", "gridRowGap", "gridColumnGap"]) {
    if (params[key] !== undefined) (node as unknown as Record<string, unknown>)[key] = params[key];
  }
  applySizing(node, params);
}

function layoutSummary(node: LayoutContainer) {
  return {
    id: node.id,
    name: node.name,
    layoutMode: node.layoutMode,
    layoutWrap: node.layoutWrap,
    padding: { top: node.paddingTop, right: node.paddingRight, bottom: node.paddingBottom, left: node.paddingLeft },
    itemSpacing: node.itemSpacing,
    counterAxisSpacing: node.counterAxisSpacing,
    primaryAxisAlignItems: node.primaryAxisAlignItems,
    counterAxisAlignItems: node.counterAxisAlignItems,
    layoutSizingHorizontal: node.layoutSizingHorizontal,
    layoutSizingVertical: node.layoutSizingVertical,
  };
}

async function setAutoLayout(params: Params) {
  const node = asContainer(await getSceneNode(params.nodeId));
  applyAutoLayout(node, params);
  return layoutSummary(node);
}

async function setLayoutMode(params: Params) {
  const node = asContainer(await getSceneNode(params.nodeId));
  applyAutoLayout(node, { layoutMode: params.layoutMode ?? "NONE", layoutWrap: params.layoutMode === "HORIZONTAL" ? params.layoutWrap : undefined });
  return layoutSummary(node);
}

async function setPadding(params: Params) {
  const node = asContainer(await getSceneNode(params.nodeId));
  requireAutoLayout(node, "padding");
  applyAutoLayout(node, {
    padding: params.padding,
    paddingTop: params.paddingTop,
    paddingRight: params.paddingRight,
    paddingBottom: params.paddingBottom,
    paddingLeft: params.paddingLeft,
    paddingHorizontal: params.paddingHorizontal,
    paddingVertical: params.paddingVertical,
  });
  return layoutSummary(node);
}

async function setAxisAlign(params: Params) {
  const node = asContainer(await getSceneNode(params.nodeId));
  requireAutoLayout(node, "揃え");
  applyAutoLayout(node, { primaryAxisAlignItems: params.primaryAxisAlignItems, counterAxisAlignItems: params.counterAxisAlignItems });
  return layoutSummary(node);
}

async function setLayoutSizing(params: Params) {
  // Auto Layout の子（テキストや画像など）にも FILL を指定できる
  const node = await getSceneNode(params.nodeId);
  // テキストの大きさの決め方を変えるには、使っているフォントを読み込んでおく必要がある
  if (node.type === "TEXT") await loadTextNodeFonts(node);
  applySizing(node, params);
  return {
    id: node.id,
    name: node.name,
    layoutSizingHorizontal: "layoutSizingHorizontal" in node ? node.layoutSizingHorizontal : undefined,
    layoutSizingVertical: "layoutSizingVertical" in node ? node.layoutSizingVertical : undefined,
  };
}

async function setItemSpacing(params: Params) {
  const node = asContainer(await getSceneNode(params.nodeId));
  requireAutoLayout(node, "間隔");
  if (params.itemSpacing === undefined && params.counterAxisSpacing === undefined) invalid("itemSpacing か counterAxisSpacing を指定してください");
  applyAutoLayout(node, { itemSpacing: params.itemSpacing, counterAxisSpacing: params.counterAxisSpacing });
  return layoutSummary(node);
}

export const layoutCommands: Record<string, Handler> = {
  set_auto_layout: setAutoLayout,
  set_layout_mode: setLayoutMode,
  set_padding: setPadding,
  set_axis_align: setAxisAlign,
  set_layout_sizing: setLayoutSizing,
  set_item_spacing: setItemSpacing,
};
