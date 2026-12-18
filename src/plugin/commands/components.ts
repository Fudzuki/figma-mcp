// コンポーネント・インスタンスのコマンド。

import { duplicateComponentWarnings } from "../lib/components.ts";
import { loadTextNodeFonts } from "../lib/fonts.ts";
import { nameWarnings } from "../lib/naming.ts";
import { brief, getNode, getNodes, getParent, getSceneNode, invalid, PluginError, requireString, toPlain } from "../lib/util.ts";
import { place } from "./create.ts";
import { resolveInstance } from "./read.ts";
import type { Handler } from "./types.ts";

type Params = Record<string, unknown>;

/** componentId（ローカル。セットなら既定のバリアント）か componentKey（ライブラリ）からコンポーネントを得る */
async function resolveComponent(params: Params): Promise<ComponentNode> {
  if (params.componentId) {
    const node = await getNode(params.componentId);
    if (node.type === "COMPONENT") return node;
    if (node.type === "COMPONENT_SET") return node.defaultVariant;
    if (node.type === "INSTANCE") {
      const main = await node.getMainComponentAsync();
      if (main) return main;
    }
    throw new PluginError(`コンポーネントではありません: ${node.id} (${node.type})。get_local_components で ID を調べられます`, "INVALID_PARAMS");
  }
  if (typeof params.componentKey === "string" && params.componentKey) {
    try {
      return await figma.importComponentByKeyAsync(params.componentKey);
    } catch {
      try {
        const set = await figma.importComponentSetByKeyAsync(params.componentKey);
        return set.defaultVariant;
      } catch (error) {
        throw new PluginError(`ライブラリからコンポーネントを読み込めません（key=${params.componentKey}）: ${String(error)}`, "NOT_FOUND");
      }
    }
  }
  return invalid("componentId（ローカル）か componentKey（公開ライブラリ）を指定してください");
}

/** "Label" のように # 以降を省いた名前でもプロパティを指定できるようにする */
function mapPropertyNames(instance: InstanceNode, properties: Params) {
  const keys = Object.keys(instance.componentProperties);
  const mapped: Record<string, string | boolean> = {};
  const unknown: string[] = [];
  for (const [name, value] of Object.entries(properties)) {
    const exact = keys.find((k) => k === name);
    const loose = exact ?? keys.find((k) => k.split("#")[0]!.toLowerCase() === name.toLowerCase());
    if (!loose) {
      unknown.push(name);
      continue;
    }
    mapped[loose] = value as string | boolean;
  }
  if (unknown.length) {
    invalid(`このインスタンスにないプロパティです: ${unknown.join(", ")}。使えるプロパティ: ${keys.join(", ")}`);
  }
  return mapped;
}

async function createComponentInstance(params: Params) {
  let component = await resolveComponent(params);
  // バリアントの指定（{ Size: "Large" } など）があれば、セットの中から合うものを選ぶ
  const variant = params.variant as Record<string, string> | undefined;
  if (variant && component.parent?.type === "COMPONENT_SET") {
    const match = component.parent.children.find((child) => {
      const props = (child as ComponentNode).variantProperties ?? {};
      return Object.entries(variant).every(([k, v]) => props[k] === v);
    });
    if (!match) invalid(`指定のバリアントが見つかりません: ${JSON.stringify(variant)}`);
    component = match as ComponentNode;
  }
  const instance = component.createInstance();
  await place(instance, params);
  if (params.properties) instance.setProperties(mapPropertyNames(instance, params.properties as Params));
  if (typeof params.name === "string") instance.name = params.name;
  return { ...brief(instance), parentId: instance.parent?.id, mainComponentId: component.id, mainComponentName: component.name };
}

async function createComponent(params: Params) {
  if (params.nodeId) {
    const node = await getSceneNode(params.nodeId);
    const component = figma.createComponentFromNode(node);
    if (typeof params.name === "string") component.name = params.name;
    if (typeof params.description === "string") component.description = params.description;
    const warnings = [...nameWarnings(component, component.name), ...(await duplicateComponentWarnings(component))];
    return withWarnings({ ...brief(component), key: component.key }, warnings);
  }
  const component = figma.createComponent();
  component.name = typeof params.name === "string" ? params.name : "Component";
  component.resize(typeof params.width === "number" ? params.width : 100, typeof params.height === "number" ? params.height : 100);
  if (typeof params.description === "string") component.description = params.description;
  await place(component, params);
  const warnings = [...nameWarnings(component, params.name), ...(await duplicateComponentWarnings(component))];
  return withWarnings({ ...brief(component), key: component.key }, warnings);
}

function withWarnings(result: Params, warnings: string[]) {
  return warnings.length ? { ...result, warnings } : result;
}

const VARIANT_GAP = 24;

function overlapping(nodes: SceneNode[]) {
  return nodes.some((a, i) =>
    nodes.slice(i + 1).some((b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height),
  );
}

/**
 * 重なっているバリアントを格子に並べ直す（結合した直後は同じ位置に重なることがある）。
 * 最後のバリアントプロパティ（State など）を列、残り（Size など）を行にする。
 */
function arrangeVariants(set: ComponentSetNode): boolean {
  const variants = set.children.filter((c): c is ComponentNode => c.type === "COMPONENT");
  if (set.layoutMode !== "NONE" || !overlapping(variants)) return false;
  const named = variants.every((v) => v.variantProperties && Object.keys(v.variantProperties).length > 0);
  const perRow = Math.ceil(Math.sqrt(variants.length));
  const rows: string[] = [];
  const cols: string[] = [];
  const cells = variants.map((v, i) => {
    let row = String(Math.floor(i / perRow));
    let col = String(i % perRow);
    if (named) {
      const entries = Object.entries(v.variantProperties!);
      col = entries[entries.length - 1]![1];
      row = entries.slice(0, -1).map(([k, value]) => `${k}=${value}`).join(", ");
    }
    if (!rows.includes(row)) rows.push(row);
    if (!cols.includes(col)) cols.push(col);
    return { v, row: rows.indexOf(row), col: cols.indexOf(col) };
  });
  const offsets = (count: number, size: (i: number) => number) => {
    const out: number[] = [];
    let at = VARIANT_GAP;
    for (let i = 0; i < count; i++) {
      out.push(at);
      at += size(i) + VARIANT_GAP;
    }
    return { out, total: at };
  };
  const colSize = (c: number) => Math.max(...cells.filter((x) => x.col === c).map((x) => x.v.width));
  const rowSize = (r: number) => Math.max(...cells.filter((x) => x.row === r).map((x) => x.v.height));
  const xs = offsets(cols.length, colSize);
  const ys = offsets(rows.length, rowSize);
  for (const { v, row, col } of cells) {
    v.x = xs.out[col]!;
    v.y = ys.out[row]!;
  }
  set.resizeWithoutConstraints(xs.total, ys.total);
  return true;
}

async function combineAsVariants(params: Params) {
  const { nodes, missing } = await getNodes(params.nodeIds);
  if (missing.length) invalid(`見つからないノードがあります: ${missing.join(", ")}`);
  const components = nodes.filter((n): n is ComponentNode => n.type === "COMPONENT");
  if (components.length !== nodes.length) invalid("COMPONENT だけを渡してください（create_component で変換できます）");
  const parent = params.parentId ? await getParent(params.parentId) : (components[0]!.parent as BaseNode & ChildrenMixin);
  const set = figma.combineAsVariants(components, parent);
  if (typeof params.name === "string") set.name = params.name;
  if (typeof params.description === "string") set.description = params.description;
  const arranged = arrangeVariants(set);
  return withWarnings(
    { ...brief(set), key: set.key, arranged, componentPropertyDefinitions: toPlain(set.componentPropertyDefinitions) },
    [...nameWarnings(set, set.name), ...(await duplicateComponentWarnings(set))],
  );
}

const PROPERTY_FIELDS: Record<string, "characters" | "visible" | "mainComponent"> = {
  TEXT: "characters",
  BOOLEAN: "visible",
  INSTANCE_SWAP: "mainComponent",
};

function isInside(node: BaseNode, ancestor: BaseNode) {
  for (let current = node.parent; current; current = current.parent) if (current === ancestor) return true;
  return false;
}

/**
 * コンポーネント（セット）にプロパティを足し、中のレイヤーに結び付ける。
 * TEXT は文言、BOOLEAN は表示・非表示、INSTANCE_SWAP は中のインスタンスの差し替え。
 * 返る property（"Label#12:0" のような # つきの名前）はこちらで推測せず、Figma が付けたものをそのまま返す。
 */
async function addComponentProperty(params: Params) {
  const node = await getSceneNode(params.nodeId);
  // バリアントのプロパティはセットが持つので、バリアントを渡されたらセットに足す
  const owner = node.type === "COMPONENT" && node.parent?.type === "COMPONENT_SET" ? node.parent : node;
  if (owner.type !== "COMPONENT" && owner.type !== "COMPONENT_SET") invalid(`コンポーネントかコンポーネントセットを指定してください: ${node.id} (${node.type})`);
  const name = requireString(params, "name");
  const type = String(params.type ?? "").toUpperCase();
  const field = PROPERTY_FIELDS[type];
  if (!field) invalid("type は TEXT / BOOLEAN / INSTANCE_SWAP のどれかです（VARIANT はバリアントの名前 \"Size=Large\" で作ります）");

  const { nodes: targets, missing } = params.targetNodeIds === undefined ? { nodes: [], missing: [] } : await getNodes(params.targetNodeIds);
  if (missing.length) invalid(`見つからないノードがあります: ${missing.join(", ")}`);
  for (const target of targets) {
    if (!isInside(target, owner)) invalid(`${target.name}（${target.id}）は ${owner.name} の中にありません`);
    if (type === "TEXT" && target.type !== "TEXT") invalid(`TEXT のプロパティはテキストにしか結び付けられません: ${target.name}（${target.type}）`);
    if (type === "INSTANCE_SWAP" && target.type !== "INSTANCE") invalid(`INSTANCE_SWAP のプロパティはインスタンスにしか結び付けられません: ${target.name}（${target.type}）`);
  }

  // 既定値を省いたら、結び付けるレイヤーの今の状態から取る
  const first = targets[0];
  let defaultValue: string | boolean;
  if (type === "TEXT") {
    defaultValue = params.defaultValue !== undefined ? String(params.defaultValue) : first?.type === "TEXT" ? first.characters : name;
  } else if (type === "BOOLEAN") {
    defaultValue = params.defaultValue !== undefined ? params.defaultValue === true || params.defaultValue === "true" : first ? first.visible : true;
  } else {
    const main = first?.type === "INSTANCE" ? await first.getMainComponentAsync() : null;
    const ref = params.defaultValue ?? main?.id;
    if (typeof ref !== "string" || !ref) invalid("INSTANCE_SWAP は defaultValue に既定のコンポーネントの ID を渡すか、targetNodeIds にインスタンスを渡してください");
    defaultValue = ref;
  }

  const property = owner.addComponentProperty(name, type as ComponentPropertyType, defaultValue);
  for (const target of targets) {
    if (target.type === "TEXT") await loadTextNodeFonts(target);
    target.componentPropertyReferences = { ...(target.componentPropertyReferences ?? {}), [field]: property };
  }
  return { id: owner.id, name: owner.name, property, type, defaultValue, linked: targets.map((t) => ({ id: t.id, name: t.name, field })) };
}

async function setInstanceProperties(params: Params) {
  const instance = await resolveInstance(params);
  const properties = params.properties as Params | undefined;
  if (!properties || typeof properties !== "object") invalid("properties に { プロパティ名: 値 } を渡してください");
  instance.setProperties(mapPropertyNames(instance, properties));
  return { id: instance.id, name: instance.name, componentProperties: toPlain(instance.componentProperties) };
}

async function swapComponent(params: Params) {
  const instance = await resolveInstance(params);
  const component = await resolveComponent(params);
  instance.swapComponent(component);
  return { id: instance.id, name: instance.name, mainComponentId: component.id, mainComponentName: component.name };
}

async function detachInstance(params: Params) {
  const instance = await resolveInstance(params);
  const frame = instance.detachInstance();
  return { ...brief(frame), detachedFrom: params.nodeId ?? params.instanceNodeId };
}

async function resetInstanceOverrides(params: Params) {
  const instance = await resolveInstance(params);
  instance.removeOverrides();
  return { id: instance.id, name: instance.name, success: true };
}

/** sourceInstanceId のインスタンスの上書き（テキスト・色・プロパティなど）を targetNodeIds に写す */
async function setInstanceOverrides(params: Params) {
  const source = await getNode(params.sourceInstanceId);
  if (source.type !== "INSTANCE") invalid("sourceInstanceId にはインスタンスを指定してください");
  if (!Array.isArray(params.targetNodeIds) || params.targetNodeIds.length === 0) invalid("targetNodeIds を 1 つ以上指定してください");
  const main = await source.getMainComponentAsync();
  if (!main) throw new PluginError("元インスタンスのメインコンポーネントが見つかりません", "NOT_FOUND");

  const results = [];
  let total = 0;
  for (const targetId of params.targetNodeIds as string[]) {
    const target = await figma.getNodeByIdAsync(targetId);
    if (!target || target.type !== "INSTANCE") {
      results.push({ success: false, instanceId: targetId, message: "インスタンスではありません" });
      continue;
    }
    try {
      const targetMain = await target.getMainComponentAsync();
      if (targetMain?.id !== main.id) target.swapComponent(main);
      // トップレベルのコンポーネントプロパティ
      const props: Record<string, string | boolean> = {};
      for (const [key, prop] of Object.entries(source.componentProperties)) props[key] = prop.value;
      if (Object.keys(props).length) target.setProperties(props);

      let applied = 0;
      for (const override of source.overrides) {
        if (override.id === source.id) continue;
        const targetChildId = override.id.replace(source.id, target.id);
        const [from, to] = await Promise.all([figma.getNodeByIdAsync(override.id), figma.getNodeByIdAsync(targetChildId)]);
        if (!from || !to) continue;
        for (const field of override.overriddenFields) {
          try {
            if (field === "characters" && to.type === "TEXT" && from.type === "TEXT") {
              await loadTextNodeFonts(to);
              to.characters = from.characters;
            } else if (field === "componentProperties" && to.type === "INSTANCE" && from.type === "INSTANCE") {
              const nested: Record<string, string | boolean> = {};
              for (const [key, prop] of Object.entries(from.componentProperties)) nested[key] = prop.value;
              to.setProperties(nested);
            } else if (field in to) {
              (to as unknown as Params)[field] = (from as unknown as Params)[field];
            } else continue;
            applied++;
          } catch {
            // 写せない項目（読み取り専用など）は飛ばす
          }
        }
      }
      total += applied;
      results.push({ success: true, instanceId: target.id, instanceName: target.name, appliedCount: applied });
    } catch (error) {
      results.push({ success: false, instanceId: target.id, instanceName: target.name, message: String(error) });
    }
  }
  return { success: results.some((r) => r.success), totalCount: total, results };
}

export const componentCommands: Record<string, Handler> = {
  create_component: createComponent,
  combine_as_variants: combineAsVariants,
  add_component_property: addComponentProperty,
  create_component_instance: createComponentInstance,
  set_instance_properties: setInstanceProperties,
  swap_component: swapComponent,
  detach_instance: detachInstance,
  reset_instance_overrides: resetInstanceOverrides,
  set_instance_overrides: setInstanceOverrides,
};

