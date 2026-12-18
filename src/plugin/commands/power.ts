// 何でもできる系: 任意の Plugin API コードの実行と、複数コマンドの一括実行。

import { normalizeEffects, normalizePaints, parseColor, solidPaint, toHex } from "../lib/color.ts";
import { listFonts, loadFont, loadTextNodeFonts, resolveFont } from "../lib/fonts.ts";
import { serializeNode } from "../lib/serialize.ts";
import { brief, delay, getNode, invalid, nodePath, PluginError, toPlain } from "../lib/util.ts";
import type { CommandContext, Handler } from "./types.ts";

type Params = Record<string, unknown>;
type AsyncFn = (...args: unknown[]) => Promise<unknown>;

const PARAM_NAMES = ["figma", "args", "helpers", "console"];

/**
 * 式ならそのまま値を返し、文（const / for / return など）なら関数本体として扱う。
 *   "figma.currentPage.name"                     → ページ名
 *   "const n = figma.currentPage.selection[0]; return n.name"
 */
function compileWith(body: string): AsyncFn {
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as new (...args: string[]) => AsyncFn;
  try {
    return new AsyncFunction(...PARAM_NAMES, body);
  } catch (error) {
    // 構文エラー以外（Function コンストラクタが使えない環境）は eval で作り直す
    if (error instanceof SyntaxError) throw error;
    const indirectEval = eval;
    return indirectEval(`(async function (${PARAM_NAMES.join(", ")}) {\n${body}\n})`) as AsyncFn;
  }
}

function compile(code: string): AsyncFn {
  try {
    return compileWith(`return (\n${code.trim().replace(/;+$/, "")}\n);`);
  } catch {
    // 式として読めなければ関数本体として読む
  }
  try {
    return compileWith(code);
  } catch (error) {
    throw new PluginError(`コードを読めません（構文エラー）: ${error instanceof Error ? error.message : String(error)}`, "INVALID_PARAMS");
  }
}

function format(values: unknown[]) {
  return values
    .map((v) => {
      if (typeof v === "string") return v;
      try {
        return JSON.stringify(toPlain(v));
      } catch {
        return String(v);
      }
    })
    .join(" ");
}

async function executeCode(params: Params, ctx: CommandContext) {
  const code = params.code;
  if (typeof code !== "string" || !code.trim()) invalid("code に実行する JavaScript を渡してください");
  const logs: string[] = [];
  const push = (level: string) => (...values: unknown[]) => {
    if (logs.length < 500) logs.push(level === "log" ? format(values) : `[${level}] ${format(values)}`);
  };
  const consoleProxy = { log: push("log"), info: push("info"), warn: push("warn"), error: push("error"), debug: push("debug") };
  const helpers = {
    getNode,
    serialize: (node: BaseNode, options?: Params) => serializeNode(node, options),
    brief,
    nodePath,
    parseColor,
    toHex,
    solidPaint,
    normalizePaints,
    normalizeEffects,
    loadFont,
    loadTextNodeFonts,
    resolveFont,
    listFonts,
    sleep: delay,
    progress: (message: string, progress?: number) => ctx.progress({ message, progress }),
    /** ほかのコマンド（get_node_info など）を呼ぶ */
    run: (command: string, commandParams: Params = {}) => ctx.run(command, commandParams),
  };
  const fn = compile(code);
  const timeoutMs = typeof params.timeoutMs === "number" ? params.timeoutMs : 120_000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const started = Date.now();
  try {
    const result = await Promise.race([
      fn(figma, params.args ?? {}, helpers, consoleProxy),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new PluginError(`execute_code が ${timeoutMs}ms で終わりませんでした`, "TIMEOUT")), timeoutMs);
      }),
    ]);
    return { result: toPlain(result) ?? null, logs, ms: Date.now() - started };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const stack = error instanceof Error && error.stack ? `\n${error.stack.split("\n").slice(0, 6).join("\n")}` : "";
    const wrapped = new PluginError(`${message}${stack}${logs.length ? `\n--- console ---\n${logs.join("\n")}` : ""}`, error instanceof PluginError ? error.code : "EXECUTION_ERROR");
    throw wrapped;
  } finally {
    clearTimeout(timer);
  }
}

type BatchResult = { index: number; command?: string; ok: boolean; result?: unknown; error?: string };

/** "$0.id" や "$2.nodes.0.id" のような、同じ batch の前の操作の結果への参照 */
const REF = /^\$(\d+)\.([A-Za-z_]\w*(?:\.\w+)*)$/;

/** 引数の中の参照を、前の操作の結果の値に置き換える（作ったフレームの ID を次の操作の parentId に使うなど） */
function resolveRefs(value: unknown, results: BatchResult[]): unknown {
  if (typeof value === "string") {
    const match = REF.exec(value);
    if (!match) return value;
    const index = Number(match[1]);
    const source = results[index];
    if (!source) invalid(`${value}: ${index} 番目の操作はまだ実行されていません（参照できるのは前の操作の結果だけです）`);
    if (!source.ok) invalid(`${value}: ${index} 番目の操作は失敗しています`);
    let current = source.result;
    for (const key of match[2]!.split(".")) {
      current = current !== null && typeof current === "object" ? (current as Record<string, unknown>)[key] : undefined;
    }
    if (current === undefined) invalid(`${value}: ${index} 番目の結果に ${match[2]} がありません`);
    return current;
  }
  if (Array.isArray(value)) return value.map((item) => resolveRefs(item, results));
  if (value !== null && typeof value === "object" && !(value instanceof Uint8Array)) {
    const out: Params = {};
    for (const [key, item] of Object.entries(value)) out[key] = resolveRefs(item, results);
    return out;
  }
  return value;
}

async function batch(params: Params, ctx: CommandContext) {
  const operations = params.operations ?? params.commands;
  if (!Array.isArray(operations) || operations.length === 0) invalid("operations に [{ command, params }] を渡してください");
  const stopOnError = params.stopOnError !== false;
  const results: BatchResult[] = [];
  let failed = 0;
  for (let i = 0; i < operations.length; i++) {
    const op = operations[i] as { command?: string; params?: Params };
    if (!op || typeof op.command !== "string") {
      results.push({ index: i, ok: false, error: "command がありません" });
      failed++;
      if (stopOnError) break;
      continue;
    }
    if (op.command === "batch") {
      results.push({ index: i, command: op.command, ok: false, error: "batch の入れ子はできません" });
      failed++;
      if (stopOnError) break;
      continue;
    }
    try {
      const result = await ctx.run(op.command, resolveRefs(op.params ?? {}, results) as Params);
      results.push({ index: i, command: op.command, ok: true, result });
    } catch (error) {
      failed++;
      results.push({ index: i, command: op.command, ok: false, error: error instanceof Error ? error.message : String(error) });
      if (stopOnError) break;
    }
    if ((i + 1) % 10 === 0) ctx.progress({ message: `batch ${i + 1}/${operations.length}`, processed: i + 1, total: operations.length });
  }
  return { ok: failed === 0 && results.length === operations.length, completed: results.length - failed, failed, total: operations.length, results };
}

export const powerCommands: Record<string, Handler> = {
  execute_code: executeCode,
  batch,
};
