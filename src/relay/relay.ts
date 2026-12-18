// 中継サーバー。Figma プラグイン（plugin）と MCP サーバー・CLI（agent）の WebSocket をチャンネル単位でつなぐ。
//
// - ループバック（127.0.0.1 と ::1）だけで待ち受ける。LAN からは繋がらない。
// - ブラウザのページからの接続（Origin がある）は Figma 以外を拒否する。
// - 要求は 1 チャンネル 1 プラグインに届け、応答・進捗は要求した agent にだけ返す。
// - ログには要約（コマンド名・サイズ・所要時間）だけを書く。デザインの中身は書かない。

import { appendFileSync, renameSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { WebSocketServer, type RawData, type WebSocket } from "ws";
import {
  APP_VERSION,
  DEFAULT_PORT,
  ErrorCodes,
  PROTOCOL_VERSION,
  type ClientMessage,
  type EventMessage,
  type PluginMeta,
  type ResponseMessage,
  type SessionInfo,
} from "../shared/protocol.ts";

interface SocketData {
  id: number;
  role: "plugin" | "agent" | null;
  channel: string | null;
  name: string | null;
}

type Socket = WebSocket & { data: SocketData };

interface PluginEntry {
  ws: Socket;
  meta: PluginMeta;
  connectedAt: number;
}

interface PendingEntry {
  agent: Socket;
  channel: string;
  command: string;
  startedAt: number;
}

export interface RelayOptions {
  port?: number;
  /** 既定はループバックのみ。0.0.0.0 などを渡すと LAN に開く（非推奨） */
  hostnames?: string[];
  logFile?: string | null;
  /** テスト用。console に出さない */
  quiet?: boolean;
}

export interface RelayHandle {
  port: number;
  stop(): Promise<void>;
}

const ALLOWED_ORIGIN = /^(null|https:\/\/([a-z0-9-]+\.)*figma\.com|app:\/\/.*|file:\/\/.*)$/i;
const MAX_LOG_BYTES = 5 * 1024 * 1024;
// 大きなフレームの raw や画像の書き出しが通るように上げる（ws の既定は 100MB）
const MAX_PAYLOAD = 1024 * 1024 * 1024;

export async function startRelay(options: RelayOptions = {}): Promise<RelayHandle> {
  const port = options.port ?? DEFAULT_PORT;
  const hostnames = options.hostnames ?? ["127.0.0.1", "::1"];
  const logFile = options.logFile ?? null;

  const plugins = new Map<string, PluginEntry>();
  const agents = new Set<Socket>();
  const pending = new Map<string, PendingEntry>();
  let nextSocketId = 1;

  function log(line: string) {
    const text = `${new Date().toISOString()} ${line}`;
    if (!options.quiet) console.log(text);
    if (!logFile) return;
    try {
      if ((statSync(logFile, { throwIfNoEntry: false })?.size ?? 0) > MAX_LOG_BYTES) {
        renameSync(logFile, `${logFile}.1`);
      }
      appendFileSync(logFile, text + "\n");
    } catch {
      // ログに書けなくても中継は続ける
    }
  }

  function send(ws: Socket, message: unknown) {
    try {
      ws.send(JSON.stringify(message));
    } catch (error) {
      log(`send failed: ${String(error)}`);
    }
  }

  function sessions(): SessionInfo[] {
    return [...plugins.entries()].map(([channel, entry]) => ({
      channel,
      meta: entry.meta,
      connectedAt: entry.connectedAt,
    }));
  }

  function broadcastEvent(event: EventMessage) {
    for (const agent of agents) send(agent, event);
  }

  function failPending(filter: (entry: PendingEntry) => boolean, code: string, message: string) {
    for (const [id, entry] of pending) {
      if (!filter(entry)) continue;
      pending.delete(id);
      const response: ResponseMessage = { type: "response", id, ok: false, error: { code, message } };
      send(entry.agent, response);
    }
  }

  function handleMessage(ws: Socket, raw: string, size: number) {
    let message: ClientMessage;
    try {
      message = JSON.parse(raw);
    } catch {
      log(`#${ws.data.id} invalid JSON (${size} bytes)`);
      return;
    }

    switch (message.type) {
      case "hello": {
        if (message.role === "plugin") {
          const channel = String(message.channel || "").trim();
          if (!channel) {
            ws.close(4000, "channel is required");
            return;
          }
          const previous = plugins.get(channel);
          if (previous && previous.ws !== ws) {
            // 同じチャンネルで繋ぎ直してきた（プラグインの再接続）。古い方は閉じる
            previous.ws.close(4001, "replaced by a newer connection");
          }
          ws.data.role = "plugin";
          ws.data.channel = channel;
          plugins.set(channel, { ws, meta: message.meta, connectedAt: Date.now() });
          send(ws, { type: "welcome", role: "plugin", channel, relayVersion: APP_VERSION, protocol: PROTOCOL_VERSION });
          log(`plugin joined channel=${channel} file="${message.meta.fileName}" page="${message.meta.pageName}"`);
          broadcastEvent({ type: "event", event: "plugin_connected", channel, meta: message.meta });
        } else {
          ws.data.role = "agent";
          ws.data.name = message.name ?? null;
          agents.add(ws);
          send(ws, { type: "welcome", role: "agent", relayVersion: APP_VERSION, protocol: PROTOCOL_VERSION });
          log(`agent #${ws.data.id} connected${message.name ? ` (${message.name})` : ""}`);
        }
        return;
      }

      case "meta": {
        if (ws.data.role !== "plugin" || !ws.data.channel) return;
        const entry = plugins.get(ws.data.channel);
        if (!entry || entry.ws !== ws) return;
        entry.meta = message.meta;
        broadcastEvent({ type: "event", event: "plugin_meta", channel: ws.data.channel, meta: message.meta });
        return;
      }

      case "list": {
        send(ws, { type: "sessions", id: message.id, sessions: sessions() });
        return;
      }

      case "request": {
        if (ws.data.role !== "agent") return;
        const entry = plugins.get(message.channel);
        if (!entry) {
          send(ws, {
            type: "response",
            id: message.id,
            ok: false,
            error: {
              code: ErrorCodes.NO_PLUGIN,
              message: `チャンネル "${message.channel}" に Figma プラグインが繋がっていません`,
            },
          } satisfies ResponseMessage);
          return;
        }
        pending.set(message.id, { agent: ws, channel: message.channel, command: message.command, startedAt: Date.now() });
        send(entry.ws, message);
        log(`→ ${message.command} id=${message.id.slice(0, 8)} channel=${message.channel} (${size} bytes)`);
        return;
      }

      case "response":
      case "progress": {
        if (ws.data.role !== "plugin") return;
        const entry = pending.get(message.id);
        if (!entry) return;
        if (message.type === "response") {
          pending.delete(message.id);
          const ms = Date.now() - entry.startedAt;
          log(
            `← ${entry.command} id=${message.id.slice(0, 8)} ${message.ok ? "ok" : `error: ${message.error?.message ?? "unknown"}`} (${size} bytes, ${ms}ms)`,
          );
        }
        if (entry.agent.readyState === entry.agent.OPEN) entry.agent.send(raw);
        return;
      }

      case "shutdown": {
        log("shutdown requested");
        setTimeout(() => void handle.stop(), 10);
        return;
      }
    }
  }

  function handleClose(ws: Socket) {
    if (ws.data.role === "plugin" && ws.data.channel) {
      const channel = ws.data.channel;
      const entry = plugins.get(channel);
      if (entry?.ws === ws) {
        plugins.delete(channel);
        failPending(
          (p) => p.channel === channel,
          ErrorCodes.PLUGIN_DISCONNECTED,
          "Figma プラグインとの接続が切れました（プラグインが閉じられた可能性があります）",
        );
        log(`plugin left channel=${channel}`);
        broadcastEvent({ type: "event", event: "plugin_disconnected", channel });
      }
    } else if (ws.data.role === "agent") {
      agents.delete(ws);
      for (const [id, entry] of pending) if (entry.agent === ws) pending.delete(id);
      log(`agent #${ws.data.id} disconnected`);
    }
  }

  function isAllowedOrigin(req: IncomingMessage) {
    const origin = req.headers.origin;
    if (!origin || ALLOWED_ORIGIN.test(origin)) return true;
    log(`rejected origin ${origin}`);
    return false;
  }

  function handleHttp(req: IncomingMessage, res: ServerResponse) {
    if (!isAllowedOrigin(req)) {
      res.writeHead(403, { "content-type": "text/plain" }).end("forbidden origin");
      return;
    }
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname === "/status") {
      res.writeHead(200, { "content-type": "application/json" }).end(
        JSON.stringify({
          app: "figma-mcp-relay",
          version: APP_VERSION,
          protocol: PROTOCOL_VERSION,
          pid: process.pid,
          agents: agents.size,
          pending: pending.size,
          sessions: sessions(),
        }),
      );
      return;
    }
    res.writeHead(200, { "content-type": "text/plain" }).end("figma-mcp relay\n");
  }

  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD, perMessageDeflate: false });
  wss.on("connection", (socket: WebSocket) => {
    const ws = Object.assign(socket, { data: { id: nextSocketId++, role: null, channel: null, name: null } as SocketData });
    ws.on("message", (data: RawData) => {
      const buffer = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as Buffer);
      handleMessage(ws, buffer.toString("utf8"), buffer.byteLength);
    });
    ws.on("close", () => handleClose(ws));
    ws.on("error", (error) => log(`#${ws.data.id} socket error: ${error.message}`));
  });

  function listen(hostname: string, listenPort: number) {
    return new Promise<Server>((resolve, reject) => {
      const server = createServer(handleHttp);
      server.on("upgrade", (req, socket, head) => {
        if (!isAllowedOrigin(req)) {
          socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\nforbidden origin");
          return;
        }
        wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
      });
      server.once("error", reject);
      server.listen(listenPort, hostname, () => {
        server.off("error", reject);
        resolve(server);
      });
    });
  }

  const servers: Server[] = [];
  let actualPort = port;
  for (const hostname of hostnames) {
    try {
      const server = await listen(hostname, actualPort);
      servers.push(server);
      // port 0 なら最初に決まった番号でほかのアドレスも待ち受ける
      const address = server.address();
      if (address && typeof address === "object") actualPort = address.port;
    } catch (error) {
      // ::1 が使えない環境もあるので、1 つでも待ち受けられればよい
      if (hostname === hostnames[0]) {
        for (const server of servers) server.close();
        throw error;
      }
      log(`could not listen on [${hostname}]:${actualPort}: ${String(error)}`);
    }
  }

  const handle: RelayHandle = {
    port: actualPort,
    async stop() {
      for (const client of wss.clients) client.terminate();
      wss.close();
      await Promise.all(
        servers.map(
          (server) =>
            new Promise<void>((resolve) => {
              server.close(() => resolve());
              server.closeAllConnections();
            }),
        ),
      );
    },
  };
  log(`figma-mcp relay ${APP_VERSION} listening on ${hostnames.map((h) => (h.includes(":") ? `[${h}]` : h)).join(", ")}:${handle.port} (pid ${process.pid})`);
  return handle;
}
