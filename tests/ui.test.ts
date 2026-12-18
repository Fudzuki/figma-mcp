// ビルドした figma-plugin/ui.html を本物のブラウザ（ヘッドレス Chromium）で動かす。
// Figma と同じく origin が null の iframe に入れ、親ページがプラグインのメインスレッドの代わりをする。
// Chromium が見つからなければ飛ばす。

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { startRelay, type RelayHandle } from "../src/relay/relay.ts";
import { FigmaBridge } from "../src/server/bridge.ts";
import { freePort, sleep, waitFor } from "./helpers.ts";

function findChromium(): string | null {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  const cache = join(homedir(), "Library/Caches/ms-playwright");
  if (existsSync(cache)) {
    for (const dir of readdirSync(cache).filter((d) => d.startsWith("chromium_headless_shell")).sort().reverse()) {
      for (const sub of readdirSync(join(cache, dir))) {
        const bin = join(cache, dir, sub, "chrome-headless-shell");
        if (existsSync(bin)) return bin;
      }
    }
  }
  const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  return existsSync(chrome) ? chrome : null;
}

const chromium = findChromium();
const uiHtml = readFileSync(new URL("../figma-plugin/ui.html", import.meta.url), "utf8");

const HARNESS = (relayPort: number) => `<!doctype html><html><body>
<iframe id="ui" sandbox="allow-scripts" src="/ui.html" style="width:340px;height:500px"></iframe>
<script>
  const frame = document.getElementById("ui");
  const toUi = (msg) => frame.contentWindow.postMessage({ pluginMessage: msg }, "*");
  window.addEventListener("message", (event) => {
    const msg = event.data && event.data.pluginMessage;
    if (!msg) return;
    if (msg.type === "request") {
      const params = msg.params || {};
      if (msg.command === "fail") return toUi({ type: "response", id: msg.id, ok: false, error: { message: "boom", code: "INTERNAL" } });
      toUi({ type: "progress", id: msg.id, data: { message: "working" } });
      toUi({
        type: "response",
        id: msg.id,
        ok: true,
        result: {
          command: msg.command,
          imageWasBytes: params.image instanceof Uint8Array,
          imageLength: params.image ? params.image.length : 0,
          bytes: new Uint8Array([1, 2, 3, 250]),
        },
      });
    }
  });
  frame.addEventListener("load", () => {
    toUi({ type: "init", settings: { port: ${relayPort}, readOnly: false }, meta: {
      fileName: "Harness", fileKey: null, pageId: "0:1", pageName: "Page 1", editorType: "figma",
      user: null, readOnly: false, pluginVersion: "test", protocol: 3 } });
  });
</script></body></html>`;

describe.skipIf(!chromium)("plugin UI in a real browser", () => {
  let relayPort: number;
  let relay: RelayHandle;
  let web: Server;
  let browser: ChildProcess;
  let bridge: FigmaBridge;

  beforeAll(async () => {
    relayPort = await freePort();
    relay = await startRelay({ port: relayPort, quiet: true });
    web = createServer((req, res) => {
      const path = new URL(req.url ?? "/", "http://localhost").pathname;
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(path === "/ui.html" ? uiHtml : HARNESS(relayPort));
    });
    await new Promise<void>((resolve) => web.listen(0, "127.0.0.1", resolve));
    const webPort = (web.address() as AddressInfo).port;
    browser = spawn(chromium!, ["--headless", "--disable-gpu", "--no-first-run", "--remote-debugging-port=0", `--user-data-dir=${join(tmpdir(), `figma-mcp-ui-${Date.now()}`)}`, `http://127.0.0.1:${webPort}/`], {
      stdio: "ignore",
    });
    bridge = new FigmaBridge({ port: relayPort, autoStartRelay: false });
    await waitFor(() => {
      bridge.listSessions().then((s) => s.length > 0 && (bridge.channel = s[0]!.channel)).catch(() => undefined);
      return bridge.channel !== null;
    }, 15_000);
  }, 30_000);

  afterAll(async () => {
    bridge?.close();
    browser?.kill();
    web?.closeAllConnections();
    web?.close();
    await relay?.stop();
  });

  test("UI が中継サーバーに plugin として名乗る（Origin null で通る）", async () => {
    const sessions = await bridge.listSessions();
    expect(sessions[0]!.meta.fileName).toBe("Harness");
    expect(sessions[0]!.channel).toMatch(/^[a-z]{8}$/);
  });

  test("要求を取り次ぎ、バイト列を base64 との間で変換する", async () => {
    const progress: string[] = [];
    const result = await bridge.request<Record<string, unknown>>(
      "set_image_fill",
      { image: { $base64: Buffer.from([9, 8, 7, 6, 5]).toString("base64") } },
      { onProgress: (d) => progress.push(d.message) },
    );
    expect(result.command).toBe("set_image_fill");
    expect(result.imageWasBytes).toBe(true);
    expect(result.imageLength).toBe(5);
    expect(result.bytes).toEqual({ $base64: Buffer.from([1, 2, 3, 250]).toString("base64") });
    expect(progress).toEqual(["working"]);
  });

  test("エラーもそのまま返る", async () => {
    await expect(bridge.request("fail")).rejects.toThrow("boom");
  });

  test("中継サーバーが再起動しても、同じチャンネルで繋ぎ直してくる", async () => {
    const channel = bridge.channel;
    bridge.close();
    await relay.stop();
    await sleep(300);
    relay = await startRelay({ port: relayPort, quiet: true });
    bridge = new FigmaBridge({ port: relayPort, autoStartRelay: false });
    await waitFor(() => {
      bridge.listSessions().then((s) => s.length > 0 && (bridge.channel = s[0]!.channel)).catch(() => undefined);
      return bridge.channel !== null;
    }, 15_000);
    expect(bridge.channel).toBe(channel);
    const result = await bridge.request<Record<string, unknown>>("ping");
    expect(result.command).toBe("ping");
  }, 20_000);
});
