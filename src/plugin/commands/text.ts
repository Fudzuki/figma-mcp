// テキストの書き換えと文字スタイル。
// 部分ごとにフォントが違うテキスト（太字混じりなど）も書き換えられるようにする。
// ここでは使われている全フォントを先に読み込み、部分置換（replace_text）では周りのスタイルを保つ。

import { normalizePaints, solidPaint } from "../lib/color.ts";
import { loadFont, loadTextNodeFonts, loadTextStyleFont, resolveFont } from "../lib/fonts.ts";
import { getNode, getSceneNode, invalid, isMixed, PluginError } from "../lib/util.ts";
import type { CommandContext, Handler } from "./types.ts";

type Params = Record<string, unknown>;

function num(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function parseLineHeight(value: unknown): LineHeight {
  if (value === "AUTO" || value === "auto") return { unit: "AUTO" };
  if (typeof value === "number") return { unit: "PIXELS", value };
  if (typeof value === "string" && value.endsWith("%")) return { unit: "PERCENT", value: parseFloat(value) };
  if (typeof value === "string" && !Number.isNaN(parseFloat(value))) return { unit: "PIXELS", value: parseFloat(value) };
  if (typeof value === "object" && value !== null && "unit" in value) return value as LineHeight;
  return invalid(`lineHeight は数値（px）/ "150%" / "AUTO" / {value, unit} のどれかです: ${JSON.stringify(value)}`);
}

export function parseLetterSpacing(value: unknown): LetterSpacing {
  if (typeof value === "number") return { unit: "PIXELS", value };
  if (typeof value === "string" && value.endsWith("%")) return { unit: "PERCENT", value: parseFloat(value) };
  if (typeof value === "string" && !Number.isNaN(parseFloat(value))) return { unit: "PIXELS", value: parseFloat(value) };
  if (typeof value === "object" && value !== null && "unit" in value) return value as LetterSpacing;
  return invalid(`letterSpacing は数値（px）/ "2%" / {value, unit} のどれかです: ${JSON.stringify(value)}`);
}

function asText(node: BaseNode): TextNode {
  if (node.type !== "TEXT") throw new PluginError(`テキストノードではありません: ${node.id} (${node.type})`, "INVALID_PARAMS");
  return node;
}

/**
 * 文字スタイルを当てる。start / end を渡すとその範囲だけ、渡さなければ全体。
 * 段落単位の項目（textAlign など）は常にノード全体に当たる。
 */
export async function applyTextProps(node: TextNode, params: Params, start?: number, end?: number) {
  await loadTextNodeFonts(node);
  const length = node.characters.length;
  const ranged = start !== undefined || end !== undefined;
  const s = Math.max(0, start ?? 0);
  const e = Math.min(length, end ?? length);
  if (ranged && (s >= e || length === 0)) invalid(`範囲が空です（start=${s}, end=${e}, 文字数=${length}）`);
  const whole = !ranged || (s === 0 && e === length);

  // フォント（family / style / weight / italic のどれか）
  if (params.fontFamily !== undefined || params.fontStyle !== undefined || params.fontWeight !== undefined || params.italic !== undefined) {
    const current = whole ? node.fontName : node.getRangeFontName(s, e);
    const family = (params.fontFamily as string | undefined) ?? (isMixed(current) ? undefined : current.family);
    if (!family) invalid("範囲内でフォントが混在しているので fontFamily も指定してください");
    const style = params.fontStyle as string | undefined;
    const font = await resolveFont(family, style, num(params.fontWeight), params.italic === true);
    await loadFont(font);
    if (whole) node.fontName = font;
    else node.setRangeFontName(s, e, font);
  }

  const set = <T>(value: T | undefined, all: (v: T) => void, range: (v: T) => void) => {
    if (value === undefined) return;
    if (whole) all(value);
    else range(value);
  };

  set(num(params.fontSize), (v) => (node.fontSize = v), (v) => node.setRangeFontSize(s, e, v));
  if (params.lineHeight !== undefined) {
    const lh = parseLineHeight(params.lineHeight);
    set(lh, (v) => (node.lineHeight = v), (v) => node.setRangeLineHeight(s, e, v));
  }
  if (params.letterSpacing !== undefined) {
    const ls = parseLetterSpacing(params.letterSpacing);
    set(ls, (v) => (node.letterSpacing = v), (v) => node.setRangeLetterSpacing(s, e, v));
  }
  const color = params.color ?? params.fontColor;
  if (params.fills !== undefined || color !== undefined) {
    const fills = params.fills !== undefined ? normalizePaints(params.fills) : [solidPaint(color)];
    set(fills, (v) => (node.fills = v), (v) => node.setRangeFills(s, e, v));
  }
  if (params.textCase !== undefined) set(params.textCase as TextCase, (v) => (node.textCase = v), (v) => node.setRangeTextCase(s, e, v));
  if (params.textDecoration !== undefined) {
    set(params.textDecoration as TextDecoration, (v) => (node.textDecoration = v), (v) => node.setRangeTextDecoration(s, e, v));
  }
  if (params.hyperlink !== undefined) {
    const link = params.hyperlink === null ? null : typeof params.hyperlink === "string" ? ({ type: "URL", value: params.hyperlink } as HyperlinkTarget) : (params.hyperlink as HyperlinkTarget);
    set(link, (v) => (node.hyperlink = v), (v) => node.setRangeHyperlink(s, e, v));
  }
  if (typeof params.textStyleId === "string") {
    await loadTextStyleFont(params.textStyleId);
    if (whole) await node.setTextStyleIdAsync(params.textStyleId);
    else await node.setRangeTextStyleIdAsync(s, e, params.textStyleId);
  }
  if (params.listType !== undefined) {
    const list = { type: params.listType as "ORDERED" | "UNORDERED" | "NONE" };
    if (whole) node.setRangeListOptions(0, length, list);
    else node.setRangeListOptions(s, e, list);
  }

  // 段落・ボックス単位
  if (params.textAlignHorizontal !== undefined) node.textAlignHorizontal = params.textAlignHorizontal as TextNode["textAlignHorizontal"];
  if (params.textAlignVertical !== undefined) node.textAlignVertical = params.textAlignVertical as TextNode["textAlignVertical"];
  if (params.textAutoResize !== undefined) node.textAutoResize = params.textAutoResize as TextNode["textAutoResize"];
  if (num(params.paragraphSpacing) !== undefined) node.paragraphSpacing = num(params.paragraphSpacing)!;
  if (num(params.paragraphIndent) !== undefined) node.paragraphIndent = num(params.paragraphIndent)!;
  if (params.textTruncation !== undefined) node.textTruncation = params.textTruncation as "DISABLED" | "ENDING";
  if (params.maxLines !== undefined) {
    if (node.textTruncation !== "ENDING") invalid("maxLines は textTruncation が ENDING のときだけ設定できます");
    node.maxLines = params.maxLines as number | null;
  }
  if (params.leadingTrim !== undefined) node.leadingTrim = params.leadingTrim as LeadingTrim;
}

async function setTextContent(params: Params) {
  const node = asText(await getNode(params.nodeId));
  if (params.text === undefined || params.text === null) invalid("text を指定してください");
  await loadTextNodeFonts(node);
  const before = node.characters;
  node.characters = String(params.text);
  return { id: node.id, name: node.name, previous: before, characters: node.characters, fontName: isMixed(node.fontName) ? "MIXED" : node.fontName };
}

async function setMultipleTextContents(params: Params, ctx: CommandContext) {
  const list = params.text;
  if (!Array.isArray(list)) invalid("text に [{ nodeId, text }] の配列を渡してください");
  const results = [];
  let ok = 0;
  for (let i = 0; i < list.length; i++) {
    const item = list[i] as Params;
    try {
      const node = asText(await getNode(item.nodeId));
      await loadTextNodeFonts(node);
      const originalText = node.characters;
      node.characters = String(item.text);
      results.push({ success: true, nodeId: node.id, originalText, translatedText: node.characters });
      ok++;
    } catch (error) {
      results.push({ success: false, nodeId: item.nodeId, error: error instanceof Error ? error.message : String(error) });
    }
    if ((i + 1) % 20 === 0) ctx.progress({ message: `テキスト ${i + 1}/${list.length}`, processed: i + 1, total: list.length });
  }
  return { success: ok > 0, nodeId: params.nodeId, replacementsApplied: ok, replacementsFailed: list.length - ok, totalReplacements: list.length, results };
}

/** $& / $1 / $<name> / $$ を、元の文章の中で見つけた一致そのものから展開する（前後の文脈を使う正規表現でも正しくなる） */
function expandReplacement(template: string, match: RegExpExecArray): string {
  return template.replace(/\$(\$|&|\d{1,2}|<([^>]+)>)/g, (all, token: string, name?: string) => {
    if (token === "$") return "$";
    if (token === "&") return match[0];
    if (name !== undefined) return match.groups?.[name] ?? "";
    const index = Number(token);
    return index < match.length ? (match[index] ?? "") : all;
  });
}

function findRanges(text: string, find: string, opts: { regex: boolean; caseSensitive: boolean; all: boolean }, replacement: string) {
  const ranges: Array<{ start: number; end: number; text: string }> = [];
  if (opts.regex) {
    const re = new RegExp(find, `g${opts.caseSensitive ? "" : "i"}`);
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      if (m[0] === "") {
        re.lastIndex++;
        continue;
      }
      ranges.push({ start: m.index, end: m.index + m[0].length, text: expandReplacement(replacement, m) });
      if (!opts.all) break;
    }
    return ranges;
  }
  const haystack = opts.caseSensitive ? text : text.toLowerCase();
  const needle = opts.caseSensitive ? find : find.toLowerCase();
  let from = 0;
  while (needle && from <= haystack.length) {
    const index = haystack.indexOf(needle, from);
    if (index === -1) break;
    ranges.push({ start: index, end: index + needle.length, text: replacement });
    if (!opts.all) break;
    from = index + needle.length;
  }
  return ranges;
}

/** 一致した部分だけを差し替える。差し替えた文字は、元の文字のスタイル（太字・色など）を引き継ぐ */
async function replaceText(params: Params) {
  const root = await getNode(params.nodeId ?? figma.currentPage.id);
  const find = params.find;
  if (typeof find !== "string" || find === "") invalid("find を指定してください");
  const replacement = params.replace === undefined ? "" : String(params.replace);
  const opts = { regex: params.regex === true, caseSensitive: params.caseSensitive !== false, all: params.all !== false };
  const targets: TextNode[] = root.type === "TEXT" ? [root] : "findAllWithCriteria" in root ? (root as ChildrenMixin).findAllWithCriteria({ types: ["TEXT"] }) : [];
  const changed = [];
  const failed = [];
  for (const node of targets) {
    const ranges = findRanges(node.characters, find, opts, replacement);
    if (!ranges.length) continue;
    try {
      await loadTextNodeFonts(node);
      const before = node.characters;
      // 後ろから順に差し替える（前の位置がずれないように）。挿入した文字は一致部分の最後の文字のスタイルを引き継ぐ
      for (const range of [...ranges].reverse()) {
        if (range.text) node.insertCharacters(range.end, range.text, "BEFORE");
        node.deleteCharacters(range.start, range.end);
      }
      changed.push({ id: node.id, name: node.name, count: ranges.length, before, after: node.characters });
    } catch (error) {
      failed.push({ id: node.id, name: node.name, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return { nodesChanged: changed.length, replacements: changed.reduce((n, c) => n + c.count, 0), changed, failed };
}

async function setTextStyle(params: Params) {
  const node = asText(await getSceneNode(params.nodeId));
  await applyTextProps(node, params, num(params.start), num(params.end));
  return {
    id: node.id,
    name: node.name,
    characters: node.characters.length > 200 ? node.characters.slice(0, 200) + "…" : node.characters,
    fontName: isMixed(node.fontName) ? "MIXED" : node.fontName,
    fontSize: isMixed(node.fontSize) ? "MIXED" : node.fontSize,
  };
}

export const textCommands: Record<string, Handler> = {
  set_text_content: setTextContent,
  set_multiple_text_contents: setMultipleTextContents,
  replace_text: replaceText,
  set_text_style: setTextStyle,
};
