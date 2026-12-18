/// <reference types="@figma/plugin-typings" />
// プラグイン側の、Figma 本体がなくても確かめられる部分のテスト（偽の figma を置いて動かす）。

import { beforeEach, describe, expect, test } from "vitest";

const mixed = Symbol("mixed");
const nodes = new Map<string, unknown>();
(globalThis as Record<string, unknown>).figma = {
  mixed,
  loadFontAsync: async () => undefined,
  getNodeByIdAsync: async (id: string) => nodes.get(id) ?? null,
  commitUndo: () => undefined,
};

const { parseColor, normalizePaint, toHex, normalizeEffect } = await import("../src/plugin/lib/color.ts");
const { pruneRaw } = await import("../src/plugin/lib/raw.ts");
const { toPlain } = await import("../src/plugin/lib/util.ts");
const { textCommands, parseLineHeight, parseLetterSpacing } = await import("../src/plugin/commands/text.ts");
const { annotateCommands } = await import("../src/plugin/commands/annotate.ts");
const { applyAutoLayout } = await import("../src/plugin/commands/layout.ts");
const { powerCommands } = await import("../src/plugin/commands/power.ts");

const ctx = { id: "t", progress: () => undefined, run: async () => undefined };

/** 1 文字ずつスタイル（ここでは font style）を持つ偽のテキストノード */
class FakeText {
  type = "TEXT";
  name = "text";
  parent = null;
  removed = false;
  hasMissingFont = false;
  chars: Array<{ c: string; style: string }>;
  constructor(public id: string, parts: Array<[string, string]>) {
    this.chars = parts.flatMap(([text, style]) => text.split("").map((c) => ({ c, style })));
    nodes.set(id, this);
  }
  get characters() {
    return this.chars.map((x) => x.c).join("");
  }
  set characters(value: string) {
    const style = this.chars[0]?.style ?? "Regular";
    this.chars = value.split("").map((c) => ({ c, style }));
  }
  get fontName() {
    const styles = new Set(this.chars.map((x) => x.style));
    return styles.size === 1 ? { family: "Inter", style: [...styles][0] } : mixed;
  }
  getRangeAllFontNames(start: number, end: number) {
    return [...new Set(this.chars.slice(start, end).map((x) => x.style))].map((style) => ({ family: "Inter", style }));
  }
  insertCharacters(start: number, text: string, useStyle: "BEFORE" | "AFTER" = "BEFORE") {
    const style = (useStyle === "BEFORE" ? this.chars[start - 1] : this.chars[start])?.style ?? "Regular";
    this.chars.splice(start, 0, ...text.split("").map((c) => ({ c, style })));
  }
  deleteCharacters(start: number, end: number) {
    this.chars.splice(start, end - start);
  }
  styled() {
    return this.chars.map((x) => (x.style === "Bold" ? x.c.toUpperCase() : x.c)).join("");
  }
}

beforeEach(() => nodes.clear());

describe("color", () => {
  test("16 進・rgba()・0〜255・0〜1 を読める", () => {
    expect(parseColor("#FF000080")).toEqual({ rgb: { r: 1, g: 0, b: 0 }, alpha: 128 / 255 });
    expect(parseColor("#0f0").rgb).toEqual({ r: 0, g: 1, b: 0 });
    expect(parseColor("rgba(255, 0, 0, 0.5)").alpha).toBe(0.5);
    expect(parseColor({ r: 255, g: 128, b: 0 }).rgb.g).toBeCloseTo(128 / 255);
    expect(parseColor({ r: 1, g: 0.5, b: 0, a: 0.25 }).alpha).toBe(0.25);
  });

  test("不透明度 0 を 1 に化けさせない", () => {
    expect(parseColor({ r: 0, g: 0, b: 0, a: 0 }).alpha).toBe(0);
    expect(parseColor("#00000000").alpha).toBe(0);
  });

  test("読めない色はエラー", () => {
    expect(() => parseColor("blue-ish")).toThrow(/読めません/);
  });

  test("グラデーションと影を Figma の形にする", () => {
    const paint = normalizePaint({ type: "GRADIENT_LINEAR", gradientStops: [{ color: "#000" }, { color: "#fff" }], angle: 90 }) as GradientPaint;
    expect(paint.gradientStops[1]!.position).toBe(1);
    expect(paint.gradientStops[0]!.color).toEqual({ r: 0, g: 0, b: 0, a: 1 });
    const shadow = normalizeEffect({ type: "DROP_SHADOW", color: "#00000040", radius: 8 }) as DropShadowEffect;
    expect(shadow.offset).toEqual({ x: 0, y: 4 });
    expect(shadow.color.a).toBeCloseTo(64 / 255);
    expect(toHex({ r: 1, g: 0, b: 0 }, 0.5)).toBe("#FF000080");
  });
});

describe("text", () => {
  test("lineHeight / letterSpacing の書き方", () => {
    expect(parseLineHeight("150%")).toEqual({ unit: "PERCENT", value: 150 });
    expect(parseLineHeight(24)).toEqual({ unit: "PIXELS", value: 24 });
    expect(parseLineHeight("AUTO")).toEqual({ unit: "AUTO" });
    expect(parseLetterSpacing("2%")).toEqual({ unit: "PERCENT", value: 2 });
  });

  test("replace_text は太字などの部分スタイルを保つ", async () => {
    const node = new FakeText("1:1", [["料金は ", "Regular"], ["1,000円", "Bold"], [" です", "Regular"]]);
    const result = (await textCommands.replace_text!({ nodeId: "1:1", find: "1,000円", replace: "2,500円" }, ctx)) as { replacements: number };
    expect(result.replacements).toBe(1);
    expect(node.characters).toBe("料金は 2,500円 です");
    // 差し替えた部分は Bold のまま、前後は Regular のまま
    expect(node.chars.slice(4, 10).every((x) => x.style === "Bold")).toBe(true);
    expect(node.chars[3]!.style).toBe("Regular");
    expect(node.chars[10]!.style).toBe("Regular");
  });

  test("replace_text は全件・正規表現・大文字小文字無視に対応する", async () => {
    const node = new FakeText("1:2", [["a-1 A-2 a-3", "Regular"]]);
    await textCommands.replace_text!({ nodeId: "1:2", find: "a-(\\d)", replace: "b$1", regex: true, caseSensitive: false }, ctx);
    expect(node.characters).toBe("b1 b2 b3");
  });

  test("replace_text の正規表現は前後の文脈（後読み）と $& / $<name> を使える", async () => {
    const node = new FakeText("1:5", [["料金 100 / 送料 100", "Regular"]]);
    await textCommands.replace_text!({ nodeId: "1:5", find: "(?<=料金 )(?<n>\\d+)", replace: "[$<n>円]", regex: true }, ctx);
    expect(node.characters).toBe("料金 [100円] / 送料 100");
  });

  test("set_text_content はフォントが混在していても書き換えられる", async () => {
    const node = new FakeText("1:3", [["Hello ", "Regular"], ["World", "Bold"]]);
    const result = (await textCommands.set_text_content!({ nodeId: "1:3", text: "こんにちは" }, ctx)) as { previous: string };
    expect(result.previous).toBe("Hello World");
    expect(node.characters).toBe("こんにちは");
  });

  test("端末にないフォントのテキストは理由つきで断る", async () => {
    const node = new FakeText("1:4", [["abc", "Regular"]]);
    node.hasMissingFont = true;
    await expect(textCommands.set_text_content!({ nodeId: "1:4", text: "x" }, ctx)).rejects.toThrow(/端末にないフォント/);
  });

  test("set_multiple_text_contents は失敗したものがあっても続け、ハイライトで塗りを変えない", async () => {
    const a = new FakeText("2:1", [["one", "Regular"]]);
    const b = new FakeText("2:2", [["two", "Regular"]]);
    b.hasMissingFont = true;
    const result = (await textCommands.set_multiple_text_contents!({ text: [{ nodeId: "2:1", text: "1" }, { nodeId: "2:2", text: "2" }, { nodeId: "nope", text: "3" }] }, ctx)) as {
      replacementsApplied: number;
      replacementsFailed: number;
    };
    expect(result.replacementsApplied).toBe(1);
    expect(result.replacementsFailed).toBe(2);
    expect(a.characters).toBe("1");
    expect("fills" in a).toBe(false);
  });
});

describe("annotations", () => {
  test("set_annotation は既存の注釈を消さずに足す", async () => {
    const node = { id: "3:1", type: "FRAME", name: "f", removed: false, annotations: [{ labelMarkdown: "old" }] };
    nodes.set("3:1", node);
    await annotateCommands.set_annotation!({ nodeId: "3:1", labelMarkdown: "new" }, ctx);
    expect(node.annotations.map((a) => a.labelMarkdown)).toEqual(["old", "new"]);
    await annotateCommands.set_annotation!({ nodeId: "3:1", labelMarkdown: "fixed", annotationIndex: 0 }, ctx);
    expect(node.annotations.map((a) => a.labelMarkdown)).toEqual(["fixed", "new"]);
    await annotateCommands.set_annotation!({ nodeId: "3:1", labelMarkdown: "only", mode: "replace" }, ctx);
    expect(node.annotations.map((a) => a.labelMarkdown)).toEqual(["only"]);
  });
});

describe("auto layout", () => {
  test("padding の省略記法と検証", () => {
    const frame: Record<string, unknown> = { type: "FRAME", name: "f", layoutMode: "NONE", layoutWrap: "NO_WRAP", parent: null };
    applyAutoLayout(frame as unknown as FrameNode, { layoutMode: "HORIZONTAL", padding: 8, paddingLeft: 16, itemSpacing: 12 });
    expect(frame).toMatchObject({ layoutMode: "HORIZONTAL", paddingTop: 8, paddingRight: 8, paddingBottom: 8, paddingLeft: 16, itemSpacing: 12 });
    expect(() => applyAutoLayout(frame as unknown as FrameNode, { counterAxisSpacing: 4 })).toThrow(/WRAP/);
    expect(() => applyAutoLayout(frame as unknown as FrameNode, { primaryAxisAlignItems: "MIDDLE" })).toThrow(/primaryAxisAlignItems/);
  });
});

describe("raw / plain", () => {
  test("pruneRaw は深さとキーで削る", () => {
    const raw = { id: "1", name: "a", type: "FRAME", fills: [1], effects: [2], children: [{ id: "2", name: "b", type: "TEXT", fills: [3], children: [{ id: "3", name: "c", type: "TEXT" }] }] };
    expect(pruneRaw(raw, { depth: 1, fields: ["fills"] })).toEqual({ id: "1", name: "a", type: "FRAME", fills: [1], children: [{ id: "2", name: "b", type: "TEXT", fills: [3], childCount: 1 }] });
    expect(pruneRaw(raw, { depth: 0, omit: ["effects"] })).toEqual({ id: "1", name: "a", type: "FRAME", fills: [1], childCount: 1 });
  });

  test("toPlain は figma.mixed・循環・バイト列を送れる形にする", () => {
    const loop: Record<string, unknown> = { a: mixed };
    loop.self = loop;
    const bytes = new Uint8Array([1, 2]);
    expect(toPlain({ loop, bytes, fn: () => 1 })).toEqual({ loop: { a: "MIXED", self: "[circular]" }, bytes });
  });
});

describe("execute_code / batch", () => {
  test("式はそのまま値を返し、文は return で返す", async () => {
    const expr = (await powerCommands.execute_code!({ code: "1 + 2;" }, ctx)) as { result: unknown };
    expect(expr.result).toBe(3);
    const body = (await powerCommands.execute_code!({ code: "const xs = [1,2,3];\nconsole.log('n', xs.length);\nreturn xs.map(x => x * args.k)", args: { k: 10 } }, ctx)) as {
      result: unknown;
      logs: string[];
    };
    expect(body.result).toEqual([10, 20, 30]);
    expect(body.logs).toEqual(["n 3"]);
  });

  test("例外はログつきで返す", async () => {
    await expect(powerCommands.execute_code!({ code: "console.log('before'); throw new Error('boom')" }, ctx)).rejects.toThrow(/boom[\s\S]*before/);
  });

  test("時間切れ", async () => {
    await expect(powerCommands.execute_code!({ code: "await new Promise(r => setTimeout(r, 1000))", timeoutMs: 50 }, ctx)).rejects.toThrow(/50ms/);
  });

  test("batch は失敗で止まる（stopOnError=false なら続ける）", async () => {
    const run = async (command: string) => {
      if (command === "bad") throw new Error("bad");
      return command;
    };
    const c = { ...ctx, run };
    const stop = (await powerCommands.batch!({ operations: [{ command: "a" }, { command: "bad" }, { command: "c" }] }, c)) as { results: unknown[]; ok: boolean };
    expect(stop.results.length).toBe(2);
    expect(stop.ok).toBe(false);
    const go = (await powerCommands.batch!({ operations: [{ command: "a" }, { command: "bad" }, { command: "c" }], stopOnError: false }, c)) as { results: unknown[]; completed: number };
    expect(go.results.length).toBe(3);
    expect(go.completed).toBe(2);
  });
});
