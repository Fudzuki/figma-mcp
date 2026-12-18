// 変数（Variables）とスタイルを作る・当てるコマンド。

import { normalizeEffects, normalizePaints, parseColor } from "../lib/color.ts";
import { loadFont, loadTextNodeFonts, loadTextStyleFont, resolveFont } from "../lib/fonts.ts";
import { getSceneNode, invalid, PluginError, toPlain } from "../lib/util.ts";
import { parseLetterSpacing, parseLineHeight } from "./text.ts";
import type { Handler } from "./types.ts";

type Params = Record<string, unknown>;

async function getCollection(id: unknown): Promise<VariableCollection> {
  if (typeof id !== "string" || !id) invalid("collectionId を指定してください");
  const byId = await figma.variables.getVariableCollectionByIdAsync(id);
  if (byId) return byId;
  const all = await figma.variables.getLocalVariableCollectionsAsync();
  const byName = all.find((c) => c.name === id);
  if (!byName) throw new PluginError(`変数コレクションが見つかりません: ${id}`, "NOT_FOUND");
  return byName;
}

/** 変数を ID か名前（"color/primary" など）で引く */
async function getVariable(ref: unknown): Promise<Variable> {
  if (typeof ref !== "string" || !ref) invalid("variableId を指定してください");
  const byId = await figma.variables.getVariableByIdAsync(ref);
  if (byId) return byId;
  const all = await figma.variables.getLocalVariablesAsync();
  const byName = all.filter((v) => v.name === ref);
  if (byName.length === 1) return byName[0]!;
  if (byName.length > 1) invalid(`同じ名前の変数が複数あります（${ref}）。ID で指定してください: ${byName.map((v) => v.id).join(", ")}`);
  throw new PluginError(`変数が見つかりません: ${ref}`, "NOT_FOUND");
}

function modeIdOf(collection: VariableCollection, mode: unknown): string {
  if (mode === undefined || mode === null || mode === "") return collection.defaultModeId;
  const found = collection.modes.find((m) => m.modeId === mode || m.name === mode);
  if (!found) invalid(`モードが見つかりません: ${String(mode)}（${collection.modes.map((m) => m.name).join(", ")}）`);
  return found.modeId;
}

async function toVariableValue(type: VariableResolvedDataType, value: unknown): Promise<VariableValue> {
  if (typeof value === "object" && value !== null && "alias" in value) {
    const target = await getVariable((value as { alias: string }).alias);
    return figma.variables.createVariableAlias(target);
  }
  switch (type) {
    case "COLOR": {
      const { rgb, alpha } = parseColor(value);
      return { ...rgb, a: alpha };
    }
    case "FLOAT":
      if (typeof value !== "number") invalid(`FLOAT の値は数値です: ${JSON.stringify(value)}`);
      return value;
    case "BOOLEAN":
      return Boolean(value);
    default:
      return String(value);
  }
}

async function createVariableCollection(params: Params) {
  if (typeof params.name !== "string" || !params.name) invalid("name を指定してください");
  const collection = figma.variables.createVariableCollection(params.name);
  const modes = Array.isArray(params.modes) ? (params.modes as string[]) : [];
  if (modes.length) {
    try {
      collection.renameMode(collection.defaultModeId, modes[0]!);
      for (const mode of modes.slice(1)) collection.addMode(mode);
    } catch (error) {
      // 作りかけのコレクションを残さない
      collection.remove();
      const message = error instanceof Error ? error.message : String(error);
      if (/Limited to \d+ modes?/i.test(message)) {
        throw new PluginError(`このファイルのプランでは、コレクションあたりのモードが ${modes.length} 個は作れません（${message}）。modes を減らすか、モードを増やせるプランのチームのファイルで試してください`, "PLAN_LIMIT");
      }
      throw error;
    }
  }
  return { id: collection.id, name: collection.name, modes: collection.modes.map((m) => ({ id: m.modeId, name: m.name })) };
}

async function createVariable(params: Params) {
  const collection = await getCollection(params.collectionId ?? params.collection);
  if (typeof params.name !== "string" || !params.name) invalid("name を指定してください");
  const type = String(params.type ?? params.resolvedType ?? "").toUpperCase() as VariableResolvedDataType;
  if (!["COLOR", "FLOAT", "STRING", "BOOLEAN"].includes(type)) invalid("type は COLOR / FLOAT / STRING / BOOLEAN のどれかです");
  const variable = figma.variables.createVariable(params.name, collection, type);
  if (typeof params.description === "string") variable.description = params.description;
  if (Array.isArray(params.scopes)) variable.scopes = params.scopes as VariableScope[];
  if (params.codeSyntax && typeof params.codeSyntax === "object") {
    for (const [platform, syntax] of Object.entries(params.codeSyntax as Record<string, string>)) {
      variable.setVariableCodeSyntax(platform as CodeSyntaxPlatform, syntax);
    }
  }
  const values = (params.values as Params | undefined) ?? (params.value !== undefined ? { [collection.defaultModeId]: params.value } : {});
  for (const [mode, value] of Object.entries(values)) {
    variable.setValueForMode(modeIdOf(collection, mode), await toVariableValue(type, value));
  }
  const warnings: string[] = [];
  const empty = collection.modes.filter((m) => !(m.modeId in variable.valuesByMode));
  if (empty.length) warnings.push(`値のないモードがあります: ${empty.map((m) => m.name).join(", ")}。values で全モードの値を入れてください`);
  if (!Array.isArray(params.scopes)) {
    warnings.push('scopes がないので、すべてのプロパティの候補に出ます。用途に絞ってください（例: 背景色なら ["FRAME_FILL","SHAPE_FILL"]、余白なら ["GAP"]）');
  }
  return {
    id: variable.id,
    name: variable.name,
    type: variable.resolvedType,
    collectionId: collection.id,
    valuesByMode: toPlain(variable.valuesByMode),
    ...(warnings.length ? { warnings } : {}),
  };
}

async function setVariableValue(params: Params) {
  const variable = await getVariable(params.variableId ?? params.variable);
  const collection = await getCollection(variable.variableCollectionId);
  const modeId = modeIdOf(collection, params.mode ?? params.modeId);
  variable.setValueForMode(modeId, await toVariableValue(variable.resolvedType, params.value));
  return { id: variable.id, name: variable.name, mode: collection.modes.find((m) => m.modeId === modeId)?.name, valuesByMode: toPlain(variable.valuesByMode) };
}

/**
 * ノードのプロパティに変数を割り当てる（null で解除）。
 * field は width / itemSpacing / paddingLeft / cornerRadius / opacity / characters などのほか、
 * fills / strokes（paintIndex 番目の塗りの色）と effects（effectIndex 番目の影の color など）。
 */
async function bindVariable(params: Params) {
  const node = await getSceneNode(params.nodeId);
  const field = params.field;
  if (typeof field !== "string" || !field) invalid("field を指定してください（例: fills / itemSpacing / cornerRadius）");
  const variable = params.variableId === null || params.variable === null ? null : await getVariable(params.variableId ?? params.variable);

  if (field === "fills" || field === "strokes") {
    if (!(field in node)) invalid(`このノードは ${field} を持てません`);
    const holder = node as SceneNode & MinimalFillsMixin & MinimalStrokesMixin;
    if (holder[field] === figma.mixed) invalid("部分ごとに塗りが違うテキストには割り当てられません。set_text_style で範囲ごとに色を変えてください");
    const paints = [...(holder[field] as Paint[])];
    const index = typeof params.paintIndex === "number" ? params.paintIndex : 0;
    if (!paints[index]) {
      if (!variable) invalid("解除する塗りがありません");
      paints[index] = { type: "SOLID", color: { r: 0, g: 0, b: 0 } };
    }
    const paint = paints[index]!;
    if (paint.type !== "SOLID") invalid("変数を割り当てられるのは SOLID の塗りだけです");
    paints[index] = figma.variables.setBoundVariableForPaint(paint, "color", variable);
    holder[field] = paints;
    // 変数をつないだ塗りを入れると Figma が不透明度を 1 に戻す。つないだあとに元の不透明度で入れ直すと保たれる
    const opacity = paint.opacity;
    if (variable && opacity !== undefined && opacity !== 1) {
      const again = [...(holder[field] as Paint[])];
      again[index] = { ...again[index]!, opacity };
      holder[field] = again;
    }
    return { id: node.id, name: node.name, field, variable: variable?.name ?? null };
  }

  if (field === "effects") {
    const holder = node as SceneNode & BlendMixin;
    const effects = [...holder.effects];
    const index = typeof params.effectIndex === "number" ? params.effectIndex : 0;
    if (!effects[index]) invalid(`effects[${index}] がありません`);
    const effectField = (params.effectField as VariableBindableEffectField) ?? "color";
    effects[index] = figma.variables.setBoundVariableForEffect(effects[index]!, effectField, variable);
    holder.effects = effects;
    return { id: node.id, name: node.name, field: `effects[${index}].${effectField}`, variable: variable?.name ?? null };
  }

  if (!("setBoundVariable" in node)) invalid("このノードには変数を割り当てられません");
  if (node.type === "TEXT") await loadTextNodeFonts(node);
  (node as SceneNode & SceneNodeMixin).setBoundVariable(field as VariableBindableNodeField, variable);
  return { id: node.id, name: node.name, field, variable: variable?.name ?? null };
}

async function createStyle(params: Params) {
  const type = String(params.type ?? "PAINT").toUpperCase();
  if (typeof params.name !== "string" || !params.name) invalid("name を指定してください");
  let style: BaseStyle;
  if (type === "PAINT" || type === "COLOR" || type === "FILL") {
    const paint = figma.createPaintStyle();
    paint.paints = params.paints !== undefined ? normalizePaints(params.paints) : normalizePaints([params.color ?? "#000000"]);
    style = paint;
  } else if (type === "TEXT") {
    const text = figma.createTextStyle();
    const font = await resolveFont(String(params.fontFamily ?? "Inter"), params.fontStyle as string | undefined, params.fontWeight as number | undefined);
    await loadFont(font);
    text.fontName = font;
    if (typeof params.fontSize === "number") text.fontSize = params.fontSize;
    if (params.lineHeight !== undefined) text.lineHeight = parseLineHeight(params.lineHeight);
    if (params.letterSpacing !== undefined) text.letterSpacing = parseLetterSpacing(params.letterSpacing);
    if (params.textCase !== undefined) text.textCase = params.textCase as TextCase;
    if (params.textDecoration !== undefined) text.textDecoration = params.textDecoration as TextDecoration;
    if (typeof params.paragraphSpacing === "number") text.paragraphSpacing = params.paragraphSpacing;
    style = text;
  } else if (type === "EFFECT") {
    const effect = figma.createEffectStyle();
    effect.effects = normalizeEffects(params.effects);
    style = effect;
  } else if (type === "GRID") {
    const grid = figma.createGridStyle();
    grid.layoutGrids = (params.layoutGrids as LayoutGrid[]) ?? [];
    style = grid;
  } else {
    return invalid("type は PAINT / TEXT / EFFECT / GRID のどれかです");
  }
  style.name = params.name;
  if (typeof params.description === "string") style.description = params.description;
  return { id: style.id, name: style.name, key: style.key, type: style.type };
}

async function findStyle(ref: unknown, kind: StyleType): Promise<BaseStyle> {
  if (typeof ref !== "string" || !ref) invalid("styleId（または styleKey / styleName）を指定してください");
  const byId = await figma.getStyleByIdAsync(ref);
  if (byId) return byId;
  const locals =
    kind === "PAINT"
      ? await figma.getLocalPaintStylesAsync()
      : kind === "TEXT"
        ? await figma.getLocalTextStylesAsync()
        : kind === "EFFECT"
          ? await figma.getLocalEffectStylesAsync()
          : await figma.getLocalGridStylesAsync();
  const byName = (locals as BaseStyle[]).find((s) => s.name === ref || s.key === ref);
  if (byName) return byName;
  try {
    return await figma.importStyleByKeyAsync(ref);
  } catch {
    throw new PluginError(`スタイルが見つかりません: ${ref}`, "NOT_FOUND");
  }
}

/** スタイルをノードに当てる（null で解除）。target: fill / stroke / text / effect / grid */
async function applyStyle(params: Params) {
  const node = await getSceneNode(params.nodeId);
  const target = String(params.target ?? "fill").toLowerCase();
  const kind: StyleType = target === "text" ? "TEXT" : target === "effect" ? "EFFECT" : target === "grid" ? "GRID" : "PAINT";
  const ref = params.styleId ?? params.styleKey ?? params.styleName;
  const styleId = ref === null ? "" : (await findStyle(ref, kind)).id;
  const anyNode = node as SceneNode & {
    setFillStyleIdAsync?: (id: string) => Promise<void>;
    setStrokeStyleIdAsync?: (id: string) => Promise<void>;
    setTextStyleIdAsync?: (id: string) => Promise<void>;
    setEffectStyleIdAsync?: (id: string) => Promise<void>;
    setGridStyleIdAsync?: (id: string) => Promise<void>;
  };
  const setter = {
    fill: anyNode.setFillStyleIdAsync,
    stroke: anyNode.setStrokeStyleIdAsync,
    text: anyNode.setTextStyleIdAsync,
    effect: anyNode.setEffectStyleIdAsync,
    grid: anyNode.setGridStyleIdAsync,
  }[target];
  if (!setter) invalid(`このノード（${node.type}）には ${target} のスタイルを当てられません`);
  if (target === "text" && node.type === "TEXT") {
    await loadTextNodeFonts(node);
    await loadTextStyleFont(styleId);
  }
  await setter.call(node, styleId);
  return { id: node.id, name: node.name, target, styleId: styleId || null };
}

export const tokenCommands: Record<string, Handler> = {
  create_variable_collection: createVariableCollection,
  create_variable: createVariable,
  set_variable_value: setVariableValue,
  bind_variable: bindVariable,
  create_style: createStyle,
  apply_style: applyStyle,
};
