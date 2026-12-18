// 書き込んだ結果の検収（lint_design）。デザイナーがあとで直しやすい構造になっているかを確かめる。
// 読み取りだけで、ファイルは書き換えない。

import { type ComponentIndex, loadComponentIndex, matchComponent } from "../lib/components.ts";
import { nameProblem } from "../lib/naming.ts";
import { getNode, nodePath, pageOf, yieldEvery } from "../lib/util.ts";
import type { CommandContext, Handler } from "./types.ts";

type Params = Record<string, unknown>;

interface Issue {
  rule: string;
  id: string;
  name: string;
  path: string;
  message: string;
}

const MESSAGES = {
  name: "役割で名前を付けてください（例: ヘッダー、保存ボタン、Button / Primary）",
  group: "グループです。ロゴのように一体で拡縮する図形でなければ、フレーム（必要なら Auto Layout）にしてください",
  absoluteLayout: "子が複数あるのに Auto Layout ではありません。並び・間隔・余白は Auto Layout で表してください",
  wrapper: "子が 1 つだけで、塗り・線・影・余白のないフレームです。意味のない入れ子なら外してください",
  color: "の色が変数・スタイルに結び付いていません（bind_variable / apply_style）",
  textStyle: "テキストスタイルが当たっていません（apply_style の target: text）",
  missingFont: "端末にないフォントを使っています",
  overlap: "ページ直下でほかのノードと重なっています",
  variants: "バリアントどうしが重なっています",
  repeated: "コンポーネントにして、インスタンスで置いてください",
  instance: "インスタンスではありません。create_component_instance で置き直してください（swap_component で差し替えも可）",
} as const;

/** 先に直すと効くもの（部品にすると、名前・色・Auto Layout の指摘もまとめて減る）を上に並べる */
const PRIORITY = ["should-be-instance", "repeated-structure"];

/** 繰り返しを数えるフレームの大きさの下限（自分と子孫を合わせたノード数） */
const MIN_PART_SIZE = 3;

type Box = { x: number; y: number; width: number; height: number };

function overlaps(a: Box, b: Box) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

function visiblePaints(paints: ReadonlyArray<Paint> | PluginAPI["mixed"]): Paint[] {
  return Array.isArray(paints) ? paints.filter((p) => p.visible !== false) : [];
}

/** 変数にもスタイルにも結び付いていない SOLID の塗り・線があれば、どちらかを返す */
function hardcodedColor(node: SceneNode): "塗り" | "線" | null {
  const unbound = (paints: Paint[]) => paints.some((p) => p.type === "SOLID" && !p.boundVariables?.color);
  if ("fills" in node && !(typeof node.fillStyleId === "string" && node.fillStyleId) && node.fillStyleId !== figma.mixed) {
    if (unbound(visiblePaints(node.fills))) return "塗り";
  }
  // セクションの線は Figma が付ける既定の枠なので見ない
  if (node.type !== "SECTION" && "strokes" in node && !("strokeStyleId" in node && node.strokeStyleId)) {
    if (unbound(visiblePaints(node.strokes))) return "線";
  }
  return null;
}

function isWrapper(node: FrameNode): boolean {
  if (node.children.length !== 1) return false;
  if (visiblePaints(node.fills).length || visiblePaints(node.strokes).length) return false;
  if (node.effects.some((e) => e.visible !== false)) return false;
  return node.layoutMode === "NONE" || node.paddingTop + node.paddingRight + node.paddingBottom + node.paddingLeft === 0;
}

function paintKey(paints: ReadonlyArray<Paint> | PluginAPI["mixed"]) {
  return visiblePaints(paints)
    .map((p) => {
      if (p.type !== "SOLID") return p.type;
      const bound = p.boundVariables?.color;
      if (bound) return bound.id;
      const c = p.color;
      return `${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},${Math.round((p.opacity ?? 1) * 100)}`;
    })
    .join(";");
}

/** 見た目と並べ方だけで作った、フレーム自身の形の文字列（大きさや文言は部品ごとに違ってよいので入れない） */
function frameShape(node: FrameNode) {
  const radius = typeof node.cornerRadius === "number" ? node.cornerRadius : "m";
  const size = node.layoutMode === "NONE" ? `${Math.round(node.width)}x${Math.round(node.height)}` : "";
  return [
    node.layoutMode,
    node.itemSpacing,
    `${node.paddingTop},${node.paddingRight},${node.paddingBottom},${node.paddingLeft}`,
    radius,
    paintKey(node.fills),
    paintKey(node.strokes),
    node.effects.filter((e) => e.visible !== false).length,
    size,
  ].join("|");
}

/** 部品の候補になる見た目を持つか（並べるためだけの箱は繰り返していても部品にしない） */
function looksLikePart(node: FrameNode) {
  const radius = typeof node.cornerRadius === "number" ? node.cornerRadius : 1;
  return visiblePaints(node.fills).length > 0 || visiblePaints(node.strokes).length > 0 || node.effects.some((e) => e.visible !== false) || radius > 0;
}

function depth(node: BaseNode) {
  let d = 0;
  for (let p = node.parent; p; p = p.parent) d++;
  return d;
}

async function lintDesign(params: Params, ctx: CommandContext) {
  const limit = typeof params.limit === "number" ? params.limit : 100;
  let roots: BaseNode[];
  if (params.nodeId) roots = [await getNode(params.nodeId)];
  else if (figma.currentPage.selection.length) roots = [...figma.currentPage.selection];
  else {
    await figma.currentPage.loadAsync();
    roots = [figma.currentPage];
  }
  ctx.progress({ message: "コンポーネントを集めています" });
  const components: ComponentIndex = await loadComponentIndex();

  const found: { rule: string; node: BaseNode; message: string }[] = [];
  const add = (rule: string, node: BaseNode, message: string) => found.push({ rule, node, message });

  // 構造の文字列を番号に置き換えて、親の構造の文字列が長くならないようにする
  const shapeIds = new Map<string, number>();
  const intern = (shape: string) => {
    let id = shapeIds.get(shape);
    if (id === undefined) {
      id = shapeIds.size;
      shapeIds.set(shape, id);
    }
    return id;
  };
  const candidates = new Map<number, FrameNode[]>();

  let checked = 0;
  /** ノードを確かめ、構造の番号と、自分と子孫のノード数を返す */
  const visit = async (node: SceneNode, inComponent: boolean): Promise<{ shape: number; size: number }> => {
    checked++;
    await yieldEvery(checked, 500);
    const problem = nameProblem(node.name, node.type);
    if (problem) add("name", node, `${problem}。${MESSAGES.name}`);
    if (node.type === "GROUP") add("group", node, MESSAGES.group);
    if ((node.type === "FRAME" || node.type === "COMPONENT") && node.layoutMode === "NONE" && node.children.length >= 2) {
      add("absolute-layout", node, MESSAGES.absoluteLayout);
    }
    if (node.type === "FRAME" && isWrapper(node)) add("redundant-wrapper", node, MESSAGES.wrapper);
    if (node.type === "COMPONENT_SET" && node.children.some((a, i) => node.children.slice(i + 1).some((b) => overlaps(a, b)))) {
      add("overlapping-variants", node, MESSAGES.variants);
    }
    if (node.type === "FRAME" || node.type === "GROUP") {
      // コンポーネントの中では "Card / 本文" のような下位の名前を付けることがあるので、名前がまったく同じものだけを見る
      const component = matchComponent(node.name, components, { exact: inComponent });
      if (component) add("should-be-instance", node, `"${component.name}"（${component.id}）というコンポーネントがあるのに${MESSAGES.instance}`);
    }
    if (node.type === "TEXT") {
      if (node.hasMissingFont) add("missing-font", node, MESSAGES.missingFont);
      if (node.textStyleId === "") add("text-style", node, MESSAGES.textStyle);
    }
    // インスタンスの見た目と中身はメインコンポーネント側で直すので、ここでは見ない
    if (node.type === "INSTANCE") return { shape: intern(`INSTANCE:${node.name}`), size: 1 };
    const color = hardcodedColor(node);
    if (color) add("hardcoded-color", node, `${color}${MESSAGES.color}`);
    // 文言は部品ごとに違ってよいので、テキストは種類だけで比べる
    if (!("children" in node)) return { shape: intern(node.type), size: 1 };

    const inside = inComponent || node.type === "COMPONENT" || node.type === "COMPONENT_SET";
    const childShapes: number[] = [];
    let size = 1;
    for (const child of node.children) {
      const result = await visit(child, inside);
      childShapes.push(result.shape);
      size += result.size;
    }
    const own = node.type === "FRAME" ? frameShape(node) : "";
    const shape = intern(`${node.type}|${own}[${childShapes.join(",")}]`);
    if (node.type === "FRAME" && !inside && size >= MIN_PART_SIZE && looksLikePart(node)) {
      const list = candidates.get(shape) ?? [];
      list.push(node);
      candidates.set(shape, list);
    }
    return { shape, size };
  };

  for (const root of roots) {
    if (root.type === "PAGE") {
      for (const child of root.children) await visit(child, false);
      const children = root.children;
      for (let i = 0; i < children.length; i++) {
        if (children.some((other, j) => j !== i && overlaps(children[i]!, other))) add("overlap", children[i]!, MESSAGES.overlap);
      }
    } else if (root.type !== "DOCUMENT") {
      const scene = root as SceneNode;
      let inComponent = false;
      for (let p = scene.parent; p; p = p.parent) if (p.type === "COMPONENT" || p.type === "COMPONENT_SET") inComponent = true;
      await visit(scene, inComponent);
      const page = pageOf(scene);
      if (page && scene.parent === page && page.children.some((other) => other !== scene && overlaps(scene, other))) add("overlap", scene, MESSAGES.overlap);
    }
  }

  // 同じ構造のフレームの繰り返し。外側から見て、外側が部品になれば中の繰り返し（カードの中のボタンなど）は数えない
  const covered = new Set<string>();
  const coveredAbove = (node: BaseNode) => {
    for (let p = node.parent; p; p = p.parent) if (covered.has(p.id)) return true;
    return false;
  };
  const groups = [...candidates.values()].filter((g) => g.length >= 2).sort((a, b) => depth(a[0]!) - depth(b[0]!));
  for (const group of groups) {
    const members = group.filter((n) => !coveredAbove(n));
    if (members.length < 2) continue;
    for (const m of members) covered.add(m.id);
    const others = members.slice(1, 4).map((m) => `${m.name}（${m.id}）`);
    const more = members.length > 4 ? ` ほか ${members.length - 4} 個` : "";
    add("repeated-structure", members[0]!, `同じ構造のフレームが ${members.length} 個あります（${others.join("、")}${more}）。${MESSAGES.repeated}`);
  }

  ctx.progress({ message: `${checked} 個を確認`, processed: checked });
  const rank = (rule: string) => (PRIORITY.includes(rule) ? PRIORITY.indexOf(rule) : PRIORITY.length);
  const ordered = found.map((f, i) => ({ f, i })).sort((a, b) => rank(a.f.rule) - rank(b.f.rule) || a.i - b.i);
  const issues: Issue[] = ordered.slice(0, limit).map(({ f }) => ({ rule: f.rule, id: f.node.id, name: f.node.name, path: nodePath(f.node), message: f.message }));
  const summary: Record<string, number> = {};
  for (const f of found) summary[f.rule] = (summary[f.rule] ?? 0) + 1;
  return {
    roots: roots.map((r) => ({ id: r.id, name: r.name, type: r.type })),
    checked,
    issueCount: found.length,
    truncated: found.length > issues.length,
    summary,
    issues,
  };
}

export const lintCommands: Record<string, Handler> = {
  lint_design: lintDesign,
};
