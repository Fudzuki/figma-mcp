// ローカルのコンポーネントを名前で引く。作るコマンドの warnings と lint_design で、
// コンポーネントにある部品をインスタンスにせずベタで作っていないかを確かめるのに使う。

export interface ComponentEntry {
  id: string;
  name: string;
  type: "COMPONENT" | "COMPONENT_SET";
}

/** 名前（スラッシュの前後の空白をそろえたもの）→ その名前のコンポーネント。同じ名前が複数あることもある */
export type ComponentIndex = Map<string, ComponentEntry[]>;

/** 続けて作るときに毎回全ページを探さないよう、少しのあいだ使い回す */
const CACHE_MS = 10_000;
let cache: { index: ComponentIndex; at: number } | null = null;

/** スラッシュの前後の空白をそろえる（"Button/Primary" と "Button / Primary" を同じに扱う） */
function normalize(name: string) {
  return name
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean)
    .join(" / ");
}

/** 全ページのコンポーネントとセットの名前の索引。バリアント（"Size=Large" など）はセットの名前で引く */
export async function loadComponentIndex(): Promise<ComponentIndex> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.index;
  await figma.loadAllPagesAsync();
  const index: ComponentIndex = new Map();
  for (const node of figma.root.findAllWithCriteria({ types: ["COMPONENT", "COMPONENT_SET"] })) {
    if (node.type === "COMPONENT" && node.parent && node.parent.type === "COMPONENT_SET") continue;
    const key = normalize(node.name);
    if (!key) continue;
    const list = index.get(key) ?? [];
    list.push({ id: node.id, name: node.name, type: node.type });
    index.set(key, list);
  }
  cache = { index, at: Date.now() };
  return index;
}

/** コンポーネントを作ったり名前を変えたりしたら、次に引くときに探し直す */
export function forgetComponentIndex() {
  cache = null;
}

/**
 * 名前がコンポーネントの名前か、その下の階層（コンポーネント "Button" に対する "Button / 保存"）なら、そのコンポーネントを返す。
 * exact のときは名前がまったく同じものだけを見る。excludeId のノード自身は除く。
 */
export function matchComponent(name: string, index: ComponentIndex, options: { exact?: boolean; excludeId?: string } = {}): ComponentEntry | null {
  const parts = normalize(name).split(" / ");
  for (let n = parts.length; n > 0; n--) {
    const found = (index.get(parts.slice(0, n).join(" / ")) ?? []).find((c) => c.id !== options.excludeId);
    if (found) return found;
    if (options.exact) break;
  }
  return null;
}

/** 作ったフレームの名前が既存のコンポーネントと重なっていたら、インスタンスを使うよう注意する */
export async function instanceWarnings(node: { id: string; name: string }, given: unknown): Promise<string[]> {
  if (typeof given !== "string" || given.trim() === "") return [];
  const found = matchComponent(node.name, await loadComponentIndex(), { excludeId: node.id });
  if (!found) return [];
  return [`"${found.name}"（${found.id}）というコンポーネントがあります。同じ部品なら作り直さずに create_component_instance で置いてください`];
}

/** 作ったコンポーネントと同じ名前のコンポーネントがほかにあれば注意する */
export async function duplicateComponentWarnings(node: { id: string; name: string }): Promise<string[]> {
  forgetComponentIndex();
  const found = matchComponent(node.name, await loadComponentIndex(), { exact: true, excludeId: node.id });
  if (!found) return [];
  return [`同じ名前のコンポーネント "${found.name}"（${found.id}）がすでにあります。同じ部品ならそちらを使い、別の部品なら名前で区別してください`];
}
