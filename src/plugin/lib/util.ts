// プラグイン側で共通に使う小物。

export class PluginError extends Error {
  code: string;
  constructor(message: string, code = "INTERNAL") {
    super(message);
    this.code = code;
  }
}

export function invalid(message: string): never {
  throw new PluginError(message, "INVALID_PARAMS");
}

export function isMixed(value: unknown): value is PluginAPI["mixed"] {
  return value === figma.mixed;
}

export function round(value: number, digits = 2): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

export function requireString(params: Record<string, unknown>, key: string): string {
  const value = params[key];
  if (typeof value !== "string" || value === "") invalid(`${key} を指定してください`);
  return value;
}

export async function getNode(id: unknown): Promise<BaseNode> {
  if (typeof id !== "string" || id === "") invalid("nodeId を指定してください");
  const node = await figma.getNodeByIdAsync(id);
  if (!node) throw new PluginError(`ノードが見つかりません: ${id}`, "NOT_FOUND");
  // dynamic-page では、ページの子にさわる前に読み込む必要がある
  if (node.type === "PAGE") await node.loadAsync();
  return node;
}

export async function getSceneNode(id: unknown): Promise<SceneNode> {
  const node = await getNode(id);
  if (node.type === "DOCUMENT" || node.type === "PAGE") {
    throw new PluginError(`${node.type} ではなくレイヤーの ID を指定してください: ${node.id}`, "INVALID_PARAMS");
  }
  return node as SceneNode;
}

export async function getNodes(ids: unknown): Promise<{ nodes: SceneNode[]; missing: string[] }> {
  if (!Array.isArray(ids) || ids.length === 0) invalid("nodeIds を 1 つ以上指定してください");
  const nodes: SceneNode[] = [];
  const missing: string[] = [];
  for (const id of ids) {
    const node = typeof id === "string" ? await figma.getNodeByIdAsync(id) : null;
    if (node && node.type !== "DOCUMENT" && node.type !== "PAGE") nodes.push(node as SceneNode);
    else missing.push(String(id));
  }
  return { nodes, missing };
}

/** 親として子を持てるノードを取る。省略時は現在のページ */
export async function getParent(parentId: unknown): Promise<BaseNode & ChildrenMixin> {
  if (parentId === undefined || parentId === null || parentId === "") return figma.currentPage;
  const node = await getNode(parentId);
  if (!("appendChild" in node)) {
    throw new PluginError(`このノードは子を持てません: ${node.id} (${node.type})`, "INVALID_PARAMS");
  }
  return node as BaseNode & ChildrenMixin;
}

export function appendTo(parent: BaseNode & ChildrenMixin, node: SceneNode, index?: unknown) {
  if (typeof index === "number" && Number.isFinite(index)) {
    parent.insertChild(Math.max(0, Math.min(index, parent.children.length)), node);
  } else {
    parent.appendChild(node);
  }
}

export function pageOf(node: BaseNode): PageNode | null {
  let current: BaseNode | null = node;
  while (current && current.type !== "PAGE") current = current.parent;
  return current as PageNode | null;
}

export function nodePath(node: BaseNode): string {
  const names: string[] = [];
  let current: BaseNode | null = node;
  while (current && current.type !== "PAGE" && current.type !== "DOCUMENT") {
    names.unshift(current.name);
    current = current.parent;
  }
  return names.join(" > ");
}

export function brief(node: BaseNode) {
  const result: Record<string, unknown> = { id: node.id, name: node.name, type: node.type };
  if ("x" in node) {
    result.x = round(node.x);
    result.y = round(node.y);
    result.width = round(node.width);
    result.height = round(node.height);
  }
  return result;
}

export function isSceneNode(value: unknown): value is SceneNode {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as BaseNode).id === "string" &&
    typeof (value as BaseNode).type === "string" &&
    "removed" in (value as object)
  );
}

/**
 * Figma の API が返す値を postMessage で送れる素の値にする。
 * figma.mixed（Symbol）や関数・ノードはそのままだと送れない。
 */
export function toPlain(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (value === figma.mixed) return "MIXED";
  if (value === null || value === undefined) return value ?? null;
  const type = typeof value;
  if (type === "string" || type === "boolean") return value;
  if (type === "number") return Number.isFinite(value as number) ? value : String(value);
  if (type === "bigint") return String(value);
  if (type === "symbol" || type === "function") return undefined;
  if (value instanceof Uint8Array) return value;
  if (depth > 40) return "[depth limit]";
  const object = value as object;
  if (seen.has(object)) return "[circular]";
  if (isSceneNode(object) || (object as BaseNode).type === "PAGE" || (object as BaseNode).type === "DOCUMENT") {
    try {
      return brief(object as BaseNode);
    } catch {
      return { id: (object as BaseNode).id, removed: true };
    }
  }
  seen.add(object);
  try {
    if (Array.isArray(object)) return object.map((item) => toPlain(item, depth + 1, seen));
    if (object instanceof Map) return Array.from(object.entries()).map(([k, v]) => [toPlain(k, depth + 1, seen), toPlain(v, depth + 1, seen)]);
    if (object instanceof Set) return Array.from(object.values()).map((v) => toPlain(v, depth + 1, seen));
    if (object instanceof Error) return { name: object.name, message: object.message };
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(object)) {
      const plain = toPlain((object as Record<string, unknown>)[key], depth + 1, seen);
      if (plain !== undefined) result[key] = plain;
    }
    return result;
  } finally {
    seen.delete(object);
  }
}

export function delay(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

/** 長い処理の途中で Figma の UI を固めないように、ときどき処理を譲る */
export function yieldEvery(count: number, every = 200) {
  return count % every === 0 ? delay(0) : Promise.resolve();
}
