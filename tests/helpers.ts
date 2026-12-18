// テスト用の偽 Figma プラグインと小物。

import { createServer, type AddressInfo } from "node:net";
import { PROTOCOL_VERSION, type PluginMeta } from "../src/shared/protocol.ts";

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function meta(overrides: Partial<PluginMeta> = {}): PluginMeta {
  return {
    fileName: "Test File",
    fileKey: "abc123",
    pageId: "0:1",
    pageName: "Page 1",
    editorType: "figma",
    user: { id: "u1", name: "Tester" },
    readOnly: false,
    pluginVersion: "test",
    protocol: PROTOCOL_VERSION,
    ...overrides,
  };
}

type Handler = (params: Record<string, unknown>, progress: (message: string) => void) => unknown | Promise<unknown>;

/** 中継サーバーに plugin として繋ぎ、handlers で応答する偽プラグイン */
export class FakePlugin {
  ws!: WebSocket;
  received: Array<{ command: string; params: Record<string, unknown> }> = [];

  constructor(
    private port: number,
    readonly channel: string,
    private handlers: Record<string, Handler>,
    private pluginMeta: PluginMeta = meta(),
  ) {}

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(`ws://127.0.0.1:${this.port}`);
      this.ws.onerror = () => reject(new Error("fake plugin could not connect"));
      this.ws.onopen = () => this.ws.send(JSON.stringify({ type: "hello", role: "plugin", channel: this.channel, meta: this.pluginMeta }));
      this.ws.onmessage = async (event) => {
        const message = JSON.parse(String(event.data));
        if (message.type === "welcome") resolve();
        if (message.type !== "request") return;
        this.received.push({ command: message.command, params: message.params });
        const handler = this.handlers[message.command];
        const progress = (text: string) => this.ws.send(JSON.stringify({ type: "progress", id: message.id, data: { message: text } }));
        try {
          if (!handler) throw Object.assign(new Error(`Unknown command: ${message.command}`), { code: "UNKNOWN_COMMAND" });
          const result = await handler(message.params, progress);
          this.ws.send(JSON.stringify({ type: "response", id: message.id, ok: true, result }));
        } catch (error) {
          const e = error as Error & { code?: string };
          this.ws.send(JSON.stringify({ type: "response", id: message.id, ok: false, error: { message: e.message, code: e.code ?? "INTERNAL" } }));
        }
      };
    });
  }

  close() {
    this.ws.close();
  }
}

export function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      if (predicate()) return resolve();
      if (Date.now() - started > timeoutMs) return reject(new Error("timed out waiting"));
      setTimeout(tick, 20);
    };
    tick();
  });
}
