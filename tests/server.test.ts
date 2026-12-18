// MCP クライアントから MCP サーバー（src/server/index.ts）を起動して、偽プラグインまで通しで試す。

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { startRelay, type RelayHandle } from "../src/relay/relay.ts";
import { FakePlugin, freePort, sleep, waitFor } from "./helpers.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const PNG_1PX = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

let port: number;
let relay: RelayHandle;
let plugin: FakePlugin;
let client: Client;
const outDir = mkdtempSync(join(tmpdir(), "figma-mcp-test-"));

type ToolResult = { content: Array<{ type: string; text?: string; data?: string; mimeType?: string }>; isError?: boolean };

async function call(name: string, args: Record<string, unknown> = {}) {
  return (await client.callTool({ name, arguments: args })) as ToolResult;
}

beforeAll(async () => {
  port = await freePort();
  relay = await startRelay({ port, quiet: true });
  plugin = new FakePlugin(port, "testchan", {
    get_document_info: () => ({ fileName: "Test File", pages: [{ id: "0:1", name: "Page 1" }] }),
    get_node_info: (p) => {
      if (p.nodeId === "big") return { id: "big", type: "FRAME", children: Array.from({ length: 3000 }, (_, i) => ({ id: `1:${i}`, type: "TEXT", name: `text ${i}` })) };
      if (p.nodeId === "missing") throw Object.assign(new Error("ノードが見つかりません: missing"), { code: "NOT_FOUND" });
      return { id: p.nodeId, name: "Node", type: "FRAME" };
    },
    export_node_as_image: (p) =>
      p.format === "SVG"
        ? { nodeId: p.nodeId, name: "Icon", format: "SVG", mimeType: "image/svg+xml", svg: "<svg></svg>" }
        : { nodeId: p.nodeId, name: "Frame", format: "PNG", mimeType: "image/png", width: 1, height: 1, scale: 1, bytes: { $base64: PNG_1PX.toString("base64") } },
    create_image: (p) => ({ id: "9:9", received: (p.image as { $base64: string }).$base64.length }),
    batch: (p) => ({ ok: true, results: p.operations }),
    execute_code: (p) => ({ result: { echoed: p.code }, logs: ["hello"], ms: 1 }),
    slow: async (_p, progress) => {
      progress("half");
      return "ok";
    },
  });
  await plugin.connect();

  client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["--import", "tsx", join(root, "src/server/index.ts")],
      env: { ...process.env, FIGMA_MCP_PORT: String(port), FIGMA_MCP_OUT_DIR: outDir } as Record<string, string>,
      stderr: "ignore",
    }),
  );
});

afterAll(async () => {
  await client?.close();
  plugin?.close();
  await relay?.stop();
});

describe("MCP server", () => {
  test("ツールが揃っていて、読み取り系に readOnlyHint が付く", async () => {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    for (const name of ["get_document_info", "get_node_info", "get_node_raw", "get_node_css", "get_variables", "execute_code", "batch", "join_channel", "get_status", "replace_text", "set_auto_layout"]) {
      expect(names).toContain(name);
    }
    expect(tools.length).toBeGreaterThan(65);
    expect(tools.find((t) => t.name === "get_node_info")!.annotations?.readOnlyHint).toBe(true);
    expect(tools.find((t) => t.name === "create_frame")!.annotations?.readOnlyHint).toBe(false);
    expect(tools.find((t) => t.name === "delete_node")!.annotations?.destructiveHint).toBe(true);
  });

  test("自動で接続し、最初の結果にその旨を添える", async () => {
    const result = await call("get_document_info");
    expect(result.isError).toBeFalsy();
    expect(result.content[0]!.text).toContain("Test File");
    expect(result.content[0]!.text).toContain("testchan");
  });

  test("失敗は isError で返る", async () => {
    const result = await call("get_node_info", { nodeId: "missing" });
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain("NOT_FOUND");
  });

  test("大きな結果はファイルに書いてパスを返す", async () => {
    const result = await call("get_node_info", { nodeId: "big" });
    const message = result.content[0]!.text!;
    expect(message).toContain("ファイルに書きました");
    // Windows のパス（C:\…）や空白を含むパスでも取り出せるように、行末まで取る
    const path = message.match(/ファイルに書きました: (.+\.json)\n/)![1]!;
    expect(existsSync(path)).toBe(true);
    expect(JSON.parse(readFileSync(path, "utf8")).children.length).toBe(3000);
  });

  test("outputPath を指定するとそこに書く", async () => {
    const path = join(outDir, "node.json");
    const result = await call("get_node_info", { nodeId: "1:2", outputPath: path });
    expect(result.content[0]!.text).toContain(path);
    expect(JSON.parse(readFileSync(path, "utf8")).id).toBe("1:2");
  });

  test("PNG の書き出しは画像として返る", async () => {
    const result = await call("export_node_as_image", { nodeId: "1:2" });
    expect(result.content[0]!.type).toBe("image");
    expect(result.content[0]!.mimeType).toBe("image/png");
    expect(Buffer.from(result.content[0]!.data!, "base64").equals(PNG_1PX)).toBe(true);
  });

  test("PNG を outputPath に書き出せる", async () => {
    const path = join(outDir, "frame.png");
    await call("export_node_as_image", { nodeId: "1:2", outputPath: path });
    expect(readFileSync(path).equals(PNG_1PX)).toBe(true);
  });

  test("SVG はテキストで返る", async () => {
    const result = await call("export_node_as_image", { nodeId: "1:2", format: "SVG" });
    expect(result.content[0]!.text).toBe("<svg></svg>");
  });

  test("ローカルの画像ファイルを base64 にして渡す", async () => {
    const path = join(outDir, "pixel.png");
    writeFileSync(path, PNG_1PX);
    const result = await call("create_image", { imagePath: path });
    expect(JSON.parse(result.content[0]!.text!).received).toBe(PNG_1PX.toString("base64").length);
    expect(plugin.received.at(-1)!.params.imagePath).toBeUndefined();
  });

  test("batch の中の画像パスも解決する", async () => {
    const path = join(outDir, "pixel2.png");
    writeFileSync(path, PNG_1PX);
    const result = await call("batch", { operations: [{ command: "create_image", params: { imagePath: path } }, { command: "get_document_info" }] });
    const body = JSON.parse(result.content[0]!.text!);
    expect(body.results[0].params.image.$base64).toBe(PNG_1PX.toString("base64"));
    expect(body.results[1].params).toEqual({});
  });

  test("execute_code の結果とログが返る", async () => {
    const result = await call("execute_code", { code: "figma.currentPage.name" });
    const body = JSON.parse(result.content[0]!.text!);
    expect(body.result.echoed).toBe("figma.currentPage.name");
    expect(body.logs).toEqual(["hello"]);
  });

  test("get_status で接続状況がわかる", async () => {
    const result = await call("get_status");
    const body = JSON.parse(result.content[0]!.text!);
    expect(body.sessions[0].channel).toBe("testchan");
    expect(body.joinedChannel).toBe("testchan");
  });

  test("join_channel で知らないチャンネルを指定すると一覧を返す", async () => {
    const result = await call("join_channel", { channel: "nope" });
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain("testchan");
  });
});

describe("relay auto start", () => {
  test("中継サーバーが動いていなければ MCP サーバーが起動する", async () => {
    const autoPort = await freePort();
    const auto = new Client({ name: "test-auto", version: "1.0.0" });
    await auto.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ["--import", "tsx", join(root, "src/server/index.ts")],
        env: { ...process.env, FIGMA_MCP_PORT: String(autoPort) } as Record<string, string>,
        stderr: "ignore",
      }),
    );
    let status: { app?: string; pid?: number } = {};
    await waitFor(() => {
      fetch(`http://127.0.0.1:${autoPort}/status`)
        .then((r) => r.json())
        .then((j) => (status = j as typeof status))
        .catch(() => undefined);
      return status.app === "figma-mcp-relay";
    }, 10_000);
    expect(status.app).toBe("figma-mcp-relay");
    // MCP サーバーが終わっても中継サーバーは残る（Figma のプラグインが繋がったままでいられる）
    await auto.close();
    await sleep(300);
    const still = await fetch(`http://127.0.0.1:${autoPort}/status`).then((r) => r.ok).catch(() => false);
    expect(still).toBe(true);
    process.kill(status.pid!);
  }, 20_000);
});
