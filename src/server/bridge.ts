// MCP サーバーと CLI が使う、中継サーバー経由で Figma プラグインにコマンドを送る部分。
//
// - 中継サーバーが動いていなければ自分で起動する（別プロセスで常駐させる）
// - チャンネルを指定しなくても、Figma で開いているプラグインが 1 つならそこに繋ぐ
// - プラグインを開き直してチャンネルが変わっても、1 つしかなければ自動で繋ぎ直す

import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_PORT,
  ErrorCodes,
  PROTOCOL_VERSION,
  type ErrorPayload,
  type PluginMeta,
  type ProgressData,
  type RelayMessage,
  type SessionInfo,
} from "../shared/protocol.ts";

export class FigmaError extends Error {
  code: string;
  constructor(message: string, code: string = ErrorCodes.INTERNAL) {
    super(message);
    this.code = code;
  }
}

export interface BridgeOptions {
  port?: number;
  host?: string;
  /** 中継サーバーに名乗る名前（ログ用） */
  name?: string;
  /** 中継サーバーが動いていなければ起動する（既定 true） */
  autoStartRelay?: boolean;
  /** 応答が来ないまま何 ms 待つか（進捗通知が来るたびに延びる） */
  timeoutMs?: number;
  log?: (message: string) => void;
}

export interface RequestOptions {
  timeoutMs?: number;
  onProgress?: (data: ProgressData) => void;
  /** 指定するとそのチャンネルに送る（既定は join したチャンネルか自動選択） */
  channel?: string;
}

interface Pending {
  resolve(value: unknown): void;
  reject(error: Error): void;
  timer: ReturnType<typeof setTimeout>;
  timeoutMs: number;
  command: string;
  onProgress?: (data: ProgressData) => void;
}

export const RELAY_LOG = join(tmpdir(), "figma-mcp", "relay.log");

/** ポートを使っているプロセスを止めるコマンド（OS ごと） */
export function stopPortCommand(port: number, platform: NodeJS.Platform = process.platform): string {
  return platform === "win32"
    ? `Stop-Process -Id (Get-NetTCPConnection -LocalPort ${port} -State Listen).OwningProcess`
    : `lsof -tiTCP:${port} -sTCP:LISTEN | xargs kill`;
}

/** dist/server.js から見た dist/relay.js、src/server/bridge.ts から見た src/relay/main.ts */
export function relayScriptPath(): string {
  const candidates = [new URL("./relay.js", import.meta.url), new URL("../relay/main.ts", import.meta.url)];
  for (const url of candidates) {
    const path = fileURLToPath(url);
    if (existsSync(path)) return path;
  }
  throw new FigmaError("中継サーバーのスクリプト（relay.js）が見つかりません");
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class FigmaBridge {
  readonly port: number;
  readonly host: string;
  private ws: WebSocket | null = null;
  private connecting: Promise<void> | null = null;
  private pending = new Map<string, Pending>();
  private listWaiters = new Map<string, (sessions: SessionInfo[]) => void>();
  private options: BridgeOptions;
  /** join したチャンネル（null なら自動選択） */
  channel: string | null;
  /** 最後に繋いだプラグインの情報 */
  meta: PluginMeta | null = null;
  relayVersion: string | null = null;

  constructor(options: BridgeOptions = {}) {
    this.options = options;
    this.port = options.port ?? Number(process.env.FIGMA_MCP_PORT || DEFAULT_PORT);
    this.host = options.host ?? "127.0.0.1";
    this.channel = process.env.FIGMA_CHANNEL || null;
  }

  private log(message: string) {
    this.options.log?.(message);
  }

  get url() {
    return `ws://${this.host}:${this.port}`;
  }

  async ensureConnected(): Promise<void> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return;
    if (!this.connecting) {
      this.connecting = this.connect().finally(() => {
        this.connecting = null;
      });
    }
    return this.connecting;
  }

  private async connect() {
    try {
      await this.open();
      return;
    } catch (error) {
      if (error instanceof FigmaError && error.code === "OLD_RELAY") throw error;
      if (error instanceof FigmaError && error.code === "RELAY_OUTDATED") {
        await this.restartRelay();
        return;
      }
      if (this.options.autoStartRelay === false) {
        throw new FigmaError(`中継サーバー（${this.url}）に繋がりません。\`node dist/relay.js\` で起動してください`, "RELAY_UNAVAILABLE");
      }
    }
    this.startRelay();
    const deadline = Date.now() + 8000;
    let lastError: unknown;
    while (Date.now() < deadline) {
      await sleep(200);
      try {
        await this.open();
        return;
      } catch (error) {
        lastError = error;
      }
    }
    throw new FigmaError(
      `中継サーバーを起動できませんでした（${this.url}）。ログ: ${RELAY_LOG}\n${lastError instanceof Error ? lastError.message : String(lastError)}`,
      "RELAY_UNAVAILABLE",
    );
  }

  /** 中継サーバーに繋いで welcome を待つ */
  private open(): Promise<void> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(this.url);
      const fail = (error: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          ws.close();
        } catch {
          // 閉じられなくてもよい
        }
        reject(error);
      };
      const timer = setTimeout(() => fail(new FigmaError("中継サーバーから応答がありません", "RELAY_UNAVAILABLE")), 3000);
      ws.onerror = () => fail(new FigmaError(`中継サーバー（${this.url}）に繋がりません`, "RELAY_UNAVAILABLE"));
      ws.onopen = () => ws.send(JSON.stringify({ type: "hello", role: "agent", name: this.options.name ?? "figma-mcp" }));
      ws.onmessage = (event) => {
        let message: RelayMessage | { type: "system" };
        try {
          message = JSON.parse(String(event.data));
        } catch {
          return;
        }
        if (!settled) {
          if (message.type === "welcome") {
            if (message.protocol !== PROTOCOL_VERSION) {
              fail(new FigmaError(`中継サーバーの版が違います（${message.relayVersion}）`, "RELAY_OUTDATED"));
              return;
            }
            settled = true;
            clearTimeout(timer);
            this.ws = ws;
            this.relayVersion = message.relayVersion;
            ws.onmessage = (e) => this.onMessage(String(e.data));
            ws.onclose = () => this.onClose(ws);
            ws.onerror = () => undefined;
            resolve();
            return;
          }
          if (message.type === "system") {
            fail(
              new FigmaError(
                `ポート ${this.port} を別の中継サーバーが使っています。止めてから使ってください: ${stopPortCommand(this.port)}`,
                "OLD_RELAY",
              ),
            );
          }
        }
      };
    });
  }

  private startRelay() {
    const script = relayScriptPath();
    mkdirSync(join(tmpdir(), "figma-mcp"), { recursive: true });
    this.log(`starting relay: ${script}`);
    // 今の node と同じ起動オプションで動かす（開発中に tsx で .ts を読んでいるときもそのまま動く）
    const child = spawn(process.execPath, [...process.execArgv, script], {
      detached: true,
      stdio: "ignore",
      // Windows で detached にするとコンソールの窓が開くので隠す
      windowsHide: true,
      env: { ...process.env, FIGMA_MCP_PORT: String(this.port), FIGMA_RELAY_LOG: RELAY_LOG },
    });
    child.on("error", (error) => this.log(`failed to start relay: ${error.message}`));
    child.unref();
  }

  /** 版の違う中継サーバーを止めて、この版のものを起動し直す。プラグインは自動で繋ぎ直してくる */
  private async restartRelay() {
    this.log("relay protocol mismatch; restarting relay");
    await new Promise<void>((resolve) => {
      const ws = new WebSocket(this.url);
      ws.onopen = () => {
        ws.send(JSON.stringify({ type: "shutdown" }));
        setTimeout(resolve, 300);
      };
      ws.onerror = () => resolve();
    });
    await sleep(300);
    this.startRelay();
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      await sleep(200);
      try {
        await this.open();
        return;
      } catch {
        // 起動待ち
      }
    }
    throw new FigmaError("中継サーバーを起動し直せませんでした", "RELAY_UNAVAILABLE");
  }

  private onClose(ws: WebSocket) {
    if (this.ws !== ws) return;
    this.ws = null;
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(new FigmaError("中継サーバーとの接続が切れました。もう一度試してください", "RELAY_UNAVAILABLE"));
      this.pending.delete(id);
    }
  }

  private onMessage(raw: string) {
    let message: RelayMessage;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    switch (message.type) {
      case "response": {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        clearTimeout(pending.timer);
        this.pending.delete(message.id);
        if (message.ok) pending.resolve(message.result);
        else pending.reject(new FigmaError(message.error?.message ?? "Figma でエラーが起きました", message.error?.code));
        return;
      }
      case "progress": {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        clearTimeout(pending.timer);
        pending.timer = this.armTimeout(message.id, pending.timeoutMs, pending.command);
        pending.onProgress?.(message.data);
        return;
      }
      case "sessions": {
        const waiter = this.listWaiters.get(message.id);
        if (waiter) {
          this.listWaiters.delete(message.id);
          waiter(message.sessions);
        }
        return;
      }
      case "event": {
        if (message.channel === this.channel && message.meta) this.meta = message.meta;
        return;
      }
    }
  }

  private armTimeout(id: string, timeoutMs: number, command: string) {
    return setTimeout(() => {
      const pending = this.pending.get(id);
      if (!pending) return;
      this.pending.delete(id);
      pending.reject(
        new FigmaError(
          `${command} の応答が ${Math.round(timeoutMs / 1000)} 秒ありません。Figma のプラグインが閉じていないか、重い処理で止まっていないか確認してください`,
          ErrorCodes.TIMEOUT,
        ),
      );
    }, timeoutMs);
  }

  async listSessions(): Promise<SessionInfo[]> {
    await this.ensureConnected();
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.listWaiters.delete(id);
        reject(new FigmaError("中継サーバーから一覧が返ってきません", "RELAY_UNAVAILABLE"));
      }, 3000);
      this.listWaiters.set(id, (sessions) => {
        clearTimeout(timer);
        resolve(sessions);
      });
      this.ws!.send(JSON.stringify({ type: "list", id }));
    });
  }

  /** 送り先のチャンネルを決める */
  async resolveChannel(): Promise<SessionInfo> {
    const sessions = await this.listSessions();
    if (this.channel) {
      const joined = sessions.find((s) => s.channel === this.channel);
      if (joined) return this.accept(joined);
      // join していたプラグインがいない（開き直した等）。1 つだけなら乗り換える
      if (sessions.length === 1) {
        this.log(`channel ${this.channel} is gone; switching to ${sessions[0]!.channel}`);
        this.channel = sessions[0]!.channel;
        return this.accept(sessions[0]!);
      }
      throw new FigmaError(
        sessions.length === 0
          ? `チャンネル "${this.channel}" の Figma プラグインが閉じています。${noPluginHint()}`
          : `チャンネル "${this.channel}" の Figma プラグインが閉じています。繋ぎ先を join_channel で選んでください:\n${describeSessions(sessions)}`,
        ErrorCodes.NO_PLUGIN,
      );
    }
    if (sessions.length === 1) {
      this.channel = sessions[0]!.channel;
      return this.accept(sessions[0]!);
    }
    if (sessions.length === 0) throw new FigmaError(noPluginHint(), ErrorCodes.NO_PLUGIN);
    throw new FigmaError(
      `Figma のプラグインが ${sessions.length} 個開いています。join_channel でどれに繋ぐか選んでください:\n${describeSessions(sessions)}`,
      "MULTIPLE_SESSIONS",
    );
  }

  private accept(session: SessionInfo): SessionInfo {
    if (session.meta.protocol !== PROTOCOL_VERSION) {
      throw new FigmaError(
        `Figma のプラグインの版（${session.meta.pluginVersion}）が MCP サーバーと合いません。Figma でプラグインを閉じて開き直してください（manifest.json の読み込み直しは不要です）`,
        "PLUGIN_OUTDATED",
      );
    }
    this.meta = session.meta;
    return session;
  }

  async join(channel: string): Promise<SessionInfo> {
    const sessions = await this.listSessions();
    const session = sessions.find((s) => s.channel === channel.trim());
    if (!session) {
      throw new FigmaError(
        sessions.length
          ? `チャンネル "${channel}" は見つかりません。開いているもの:\n${describeSessions(sessions)}`
          : `チャンネル "${channel}" は見つかりません。${noPluginHint()}`,
        ErrorCodes.NO_PLUGIN,
      );
    }
    this.channel = session.channel;
    return this.accept(session);
  }

  async request<T = unknown>(command: string, params: Record<string, unknown> = {}, options: RequestOptions = {}): Promise<T> {
    await this.ensureConnected();
    const channel = options.channel ?? (await this.resolveChannel()).channel;
    try {
      return await this.send<T>(channel, command, params, options);
    } catch (error) {
      // 送った瞬間にプラグインがいなかった（届いていない）ときだけ、選び直して 1 回だけ再送する
      if (error instanceof FigmaError && error.code === ErrorCodes.NO_PLUGIN && !options.channel) {
        const session = await this.resolveChannel();
        return this.send<T>(session.channel, command, params, options);
      }
      throw error;
    }
  }

  private send<T>(channel: string, command: string, params: Record<string, unknown>, options: RequestOptions): Promise<T> {
    const id = crypto.randomUUID();
    const timeoutMs = options.timeoutMs ?? this.options.timeoutMs ?? Number(process.env.FIGMA_MCP_TIMEOUT_MS || 120_000);
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
        timer: this.armTimeout(id, timeoutMs, command),
        timeoutMs,
        command,
        onProgress: options.onProgress,
      });
      try {
        this.ws!.send(JSON.stringify({ type: "request", id, channel, command, params }));
      } catch (error) {
        clearTimeout(this.pending.get(id)?.timer);
        this.pending.delete(id);
        reject(new FigmaError(`送信できませんでした: ${String(error)}`, "RELAY_UNAVAILABLE"));
      }
    });
  }

  /** 中継サーバーを止める（CLI の relay stop 用） */
  async shutdownRelay() {
    await this.ensureConnected();
    this.ws!.send(JSON.stringify({ type: "shutdown" }));
    await sleep(200);
    this.close();
  }

  close() {
    this.ws?.close();
    this.ws = null;
  }
}

export function noPluginHint() {
  return "Figma で開いている Figma MCP プラグインがありません。Figma デスクトップのメニューで プラグイン → 開発 → Figma MCP（英語表示では Plugins → Development → Figma MCP）を開いてください（初回は「マニフェストからプラグインをインポート…」でこのリポジトリの figma-plugin/manifest.json を読み込みます）。";
}

export function describeSessions(sessions: SessionInfo[]) {
  return sessions
    .map((s) => `- ${s.channel}: ${s.meta.fileName}（ページ: ${s.meta.pageName}${s.meta.user ? `、${s.meta.user.name}` : ""}${s.meta.readOnly ? "、読み取り専用" : ""}）`)
    .join("\n");
}

export function errorPayload(error: unknown): ErrorPayload {
  if (error instanceof FigmaError) return { message: error.message, code: error.code };
  return { message: error instanceof Error ? error.message : String(error) };
}
