// get_node_raw（Figma REST API と同じ形の JSON）を必要な分だけに削る。

export interface PruneOptions {
  /** 子をたどる深さ。-1 で無制限 */
  depth?: number;
  /** 各ノードに残すキー（id / name / type / children は常に残す） */
  fields?: string[];
  /** 各ノードから消すキー */
  omit?: string[];
  includeHidden?: boolean;
}

const ALWAYS = new Set(["id", "name", "type", "children"]);

export function pruneRaw(node: unknown, options: PruneOptions, level = 0): unknown {
  if (typeof node !== "object" || node === null) return node;
  const source = node as Record<string, unknown>;
  const keep = options.fields ? new Set([...options.fields, ...ALWAYS]) : null;
  const omit = new Set(options.omit ?? []);
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    if (key === "children") continue;
    if (keep && !keep.has(key)) continue;
    if (omit.has(key)) continue;
    out[key] = value;
  }
  const children = source.children;
  if (Array.isArray(children)) {
    const depth = options.depth ?? -1;
    const visible = options.includeHidden === false ? children.filter((c) => (c as Record<string, unknown>).visible !== false) : children;
    if (depth !== -1 && level >= depth) out.childCount = visible.length;
    else out.children = visible.map((child) => pruneRaw(child, options, level + 1));
  }
  return out;
}
