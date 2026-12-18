// MCP ツールの結果の組み立て。
// 大きな結果はそのまま返すと AI の文脈を埋めてしまうので、ファイルに書いてパスと要約を返す。

import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { isBase64Bytes } from "../shared/protocol.ts";

/** これより長い JSON はファイルに書く（MCP クライアントには結果の長さの上限がある。Claude Code は 5 万文字で切るので、その手前） */
export const MAX_INLINE_CHARS = Number(process.env.FIGMA_MCP_MAX_INLINE_CHARS || 40_000);
/** これより大きい画像はファイルに書く */
export const MAX_INLINE_IMAGE_BYTES = Number(process.env.FIGMA_MCP_MAX_INLINE_IMAGE_BYTES || 3_500_000);

export function outDir() {
  return process.env.FIGMA_MCP_OUT_DIR || join(tmpdir(), "figma-mcp", "out");
}

function timestamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

export function resolveOutputPath(path: string) {
  return isAbsolute(path) ? path : resolve(process.cwd(), path);
}

export function writeOutput(path: string, data: string | Uint8Array) {
  const full = resolveOutputPath(path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, data);
  return full;
}

export function autoPath(tool: string, ext: string) {
  return join(outDir(), `${timestamp()}-${tool}.${ext}`);
}

/** 構造のあらまし（ファイルに逃がしたときに添える） */
export function outline(value: unknown, depth = 0): string {
  if (Array.isArray(value)) {
    return `配列 ${value.length} 件${value.length && depth < 1 ? `（先頭: ${outline(value[0], depth + 1)}）` : ""}`;
  }
  if (value && typeof value === "object") {
    const keys = Object.keys(value);
    const shown = keys.slice(0, 15).map((k) => {
      const v = (value as Record<string, unknown>)[k];
      if (Array.isArray(v)) return `${k}[${v.length}]`;
      if (v && typeof v === "object") return `${k}{…}`;
      return k;
    });
    return `{ ${shown.join(", ")}${keys.length > 15 ? ", …" : ""} }`;
  }
  return typeof value;
}

export function countNodes(value: unknown): number {
  let count = 0;
  const visit = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(visit);
    else if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      if (typeof o.id === "string" && typeof o.type === "string") count++;
      for (const child of Object.values(o)) if (child && typeof child === "object") visit(child);
    }
  };
  visit(value);
  return count;
}

export function text(message: string): CallToolResult {
  return { content: [{ type: "text", text: message }] };
}

export function errorResult(message: string): CallToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

/**
 * JSON の結果を返す。outputPath があればそこに書く。大きすぎれば自動でファイルに書く。
 * note は結果の前に添える一言（自動で繋いだチャンネルなど）。
 */
export function jsonResult(tool: string, data: unknown, options: { outputPath?: string; note?: string } = {}): CallToolResult {
  const compact = JSON.stringify(data ?? null);
  const prefix = options.note ? `${options.note}\n` : "";
  if (options.outputPath || compact.length > MAX_INLINE_CHARS) {
    const path = writeOutput(options.outputPath ?? autoPath(tool, "json"), JSON.stringify(data ?? null, null, 2));
    const nodes = countNodes(data);
    const reason = options.outputPath ? "指定のファイルに書きました" : `結果が大きい（${compact.length.toLocaleString()} 文字）のでファイルに書きました`;
    return text(
      `${prefix}${reason}: ${path}\n` +
        `構造: ${outline(data)}${nodes ? `、ノード ${nodes} 件` : ""}\n` +
        `jq などで必要な部分だけ読んでください（例: jq '.children[] | {id, name, type}' ${JSON.stringify(path)}）。` +
        `小さく取り直すなら depth / fields / maxNodes を指定してください。\n` +
        `--- 先頭 1500 文字 ---\n${compact.slice(0, 1500)}`,
    );
  }
  return text(prefix + compact);
}

/** 結果に含まれる {$base64} をバイト列に戻す */
export function decodeBase64(value: unknown): Uint8Array | null {
  if (!isBase64Bytes(value)) return null;
  return new Uint8Array(Buffer.from(value.$base64, "base64"));
}
