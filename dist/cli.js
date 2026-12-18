#!/usr/bin/env node
// このファイルは scripts/build.ts が生成します。直接編集しないでください。
import { createRequire as __createRequire } from "node:module";
const require = __createRequire(import.meta.url);

// src/cli/cli.ts
import { readFileSync, existsSync as existsSync2 } from "node:fs";

// src/server/bridge.ts
import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// src/shared/protocol.ts
var PROTOCOL_VERSION = 3;
var DEFAULT_PORT = 3055;
function isBase64Bytes(value) {
  return typeof value === "object" && value !== null && typeof value.$base64 === "string";
}
var ErrorCodes = {
  NO_PLUGIN: "NO_PLUGIN",
  PLUGIN_DISCONNECTED: "PLUGIN_DISCONNECTED",
  UNKNOWN_COMMAND: "UNKNOWN_COMMAND",
  READ_ONLY: "READ_ONLY",
  NOT_FOUND: "NOT_FOUND",
  INVALID_PARAMS: "INVALID_PARAMS",
  PLAN_LIMIT: "PLAN_LIMIT",
  TIMEOUT: "TIMEOUT",
  INTERNAL: "INTERNAL"
};

// src/server/bridge.ts
var FigmaError = class extends Error {
  code;
  constructor(message, code = ErrorCodes.INTERNAL) {
    super(message);
    this.code = code;
  }
};
var RELAY_LOG = join(tmpdir(), "figma-mcp", "relay.log");
function stopPortCommand(port, platform = process.platform) {
  return platform === "win32" ? `Stop-Process -Id (Get-NetTCPConnection -LocalPort ${port} -State Listen).OwningProcess` : `lsof -tiTCP:${port} -sTCP:LISTEN | xargs kill`;
}
function relayScriptPath() {
  const candidates = [new URL("./relay.js", import.meta.url), new URL("../relay/main.ts", import.meta.url)];
  for (const url of candidates) {
    const path = fileURLToPath(url);
    if (existsSync(path)) return path;
  }
  throw new FigmaError("中継サーバーのスクリプト（relay.js）が見つかりません");
}
var sleep = (ms) => new Promise((r) => setTimeout(r, ms));
var FigmaBridge = class {
  port;
  host;
  ws = null;
  connecting = null;
  pending = /* @__PURE__ */ new Map();
  listWaiters = /* @__PURE__ */ new Map();
  options;
  /** join したチャンネル（null なら自動選択） */
  channel;
  /** 最後に繋いだプラグインの情報 */
  meta = null;
  relayVersion = null;
  constructor(options = {}) {
    this.options = options;
    this.port = options.port ?? Number(process.env.FIGMA_MCP_PORT || DEFAULT_PORT);
    this.host = options.host ?? "127.0.0.1";
    this.channel = process.env.FIGMA_CHANNEL || null;
  }
  log(message) {
    this.options.log?.(message);
  }
  get url() {
    return `ws://${this.host}:${this.port}`;
  }
  async ensureConnected() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return;
    if (!this.connecting) {
      this.connecting = this.connect().finally(() => {
        this.connecting = null;
      });
    }
    return this.connecting;
  }
  async connect() {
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
    const deadline = Date.now() + 8e3;
    let lastError;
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
      `中継サーバーを起動できませんでした（${this.url}）。ログ: ${RELAY_LOG}
${lastError instanceof Error ? lastError.message : String(lastError)}`,
      "RELAY_UNAVAILABLE"
    );
  }
  /** 中継サーバーに繋いで welcome を待つ */
  open() {
    return new Promise((resolve2, reject) => {
      let settled = false;
      const ws = new WebSocket(this.url);
      const fail = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          ws.close();
        } catch {
        }
        reject(error);
      };
      const timer = setTimeout(() => fail(new FigmaError("中継サーバーから応答がありません", "RELAY_UNAVAILABLE")), 3e3);
      ws.onerror = () => fail(new FigmaError(`中継サーバー（${this.url}）に繋がりません`, "RELAY_UNAVAILABLE"));
      ws.onopen = () => ws.send(JSON.stringify({ type: "hello", role: "agent", name: this.options.name ?? "figma-mcp" }));
      ws.onmessage = (event) => {
        let message;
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
            ws.onerror = () => void 0;
            resolve2();
            return;
          }
          if (message.type === "system") {
            fail(
              new FigmaError(
                `ポート ${this.port} を別の中継サーバーが使っています。止めてから使ってください: ${stopPortCommand(this.port)}`,
                "OLD_RELAY"
              )
            );
          }
        }
      };
    });
  }
  startRelay() {
    const script = relayScriptPath();
    mkdirSync(join(tmpdir(), "figma-mcp"), { recursive: true });
    this.log(`starting relay: ${script}`);
    const child = spawn(process.execPath, [...process.execArgv, script], {
      detached: true,
      stdio: "ignore",
      // Windows で detached にするとコンソールの窓が開くので隠す
      windowsHide: true,
      env: { ...process.env, FIGMA_MCP_PORT: String(this.port), FIGMA_RELAY_LOG: RELAY_LOG }
    });
    child.on("error", (error) => this.log(`failed to start relay: ${error.message}`));
    child.unref();
  }
  /** 版の違う中継サーバーを止めて、この版のものを起動し直す。プラグインは自動で繋ぎ直してくる */
  async restartRelay() {
    this.log("relay protocol mismatch; restarting relay");
    await new Promise((resolve2) => {
      const ws = new WebSocket(this.url);
      ws.onopen = () => {
        ws.send(JSON.stringify({ type: "shutdown" }));
        setTimeout(resolve2, 300);
      };
      ws.onerror = () => resolve2();
    });
    await sleep(300);
    this.startRelay();
    const deadline = Date.now() + 8e3;
    while (Date.now() < deadline) {
      await sleep(200);
      try {
        await this.open();
        return;
      } catch {
      }
    }
    throw new FigmaError("中継サーバーを起動し直せませんでした", "RELAY_UNAVAILABLE");
  }
  onClose(ws) {
    if (this.ws !== ws) return;
    this.ws = null;
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(new FigmaError("中継サーバーとの接続が切れました。もう一度試してください", "RELAY_UNAVAILABLE"));
      this.pending.delete(id);
    }
  }
  onMessage(raw) {
    let message;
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
  armTimeout(id, timeoutMs, command) {
    return setTimeout(() => {
      const pending = this.pending.get(id);
      if (!pending) return;
      this.pending.delete(id);
      pending.reject(
        new FigmaError(
          `${command} の応答が ${Math.round(timeoutMs / 1e3)} 秒ありません。Figma のプラグインが閉じていないか、重い処理で止まっていないか確認してください`,
          ErrorCodes.TIMEOUT
        )
      );
    }, timeoutMs);
  }
  async listSessions() {
    await this.ensureConnected();
    const id = crypto.randomUUID();
    return new Promise((resolve2, reject) => {
      const timer = setTimeout(() => {
        this.listWaiters.delete(id);
        reject(new FigmaError("中継サーバーから一覧が返ってきません", "RELAY_UNAVAILABLE"));
      }, 3e3);
      this.listWaiters.set(id, (sessions) => {
        clearTimeout(timer);
        resolve2(sessions);
      });
      this.ws.send(JSON.stringify({ type: "list", id }));
    });
  }
  /** 送り先のチャンネルを決める */
  async resolveChannel() {
    const sessions = await this.listSessions();
    if (this.channel) {
      const joined = sessions.find((s) => s.channel === this.channel);
      if (joined) return this.accept(joined);
      if (sessions.length === 1) {
        this.log(`channel ${this.channel} is gone; switching to ${sessions[0].channel}`);
        this.channel = sessions[0].channel;
        return this.accept(sessions[0]);
      }
      throw new FigmaError(
        sessions.length === 0 ? `チャンネル "${this.channel}" の Figma プラグインが閉じています。${noPluginHint()}` : `チャンネル "${this.channel}" の Figma プラグインが閉じています。繋ぎ先を join_channel で選んでください:
${describeSessions(sessions)}`,
        ErrorCodes.NO_PLUGIN
      );
    }
    if (sessions.length === 1) {
      this.channel = sessions[0].channel;
      return this.accept(sessions[0]);
    }
    if (sessions.length === 0) throw new FigmaError(noPluginHint(), ErrorCodes.NO_PLUGIN);
    throw new FigmaError(
      `Figma のプラグインが ${sessions.length} 個開いています。join_channel でどれに繋ぐか選んでください:
${describeSessions(sessions)}`,
      "MULTIPLE_SESSIONS"
    );
  }
  accept(session) {
    if (session.meta.protocol !== PROTOCOL_VERSION) {
      throw new FigmaError(
        `Figma のプラグインの版（${session.meta.pluginVersion}）が MCP サーバーと合いません。Figma でプラグインを閉じて開き直してください（manifest.json の読み込み直しは不要です）`,
        "PLUGIN_OUTDATED"
      );
    }
    this.meta = session.meta;
    return session;
  }
  async join(channel) {
    const sessions = await this.listSessions();
    const session = sessions.find((s) => s.channel === channel.trim());
    if (!session) {
      throw new FigmaError(
        sessions.length ? `チャンネル "${channel}" は見つかりません。開いているもの:
${describeSessions(sessions)}` : `チャンネル "${channel}" は見つかりません。${noPluginHint()}`,
        ErrorCodes.NO_PLUGIN
      );
    }
    this.channel = session.channel;
    return this.accept(session);
  }
  async request(command, params = {}, options = {}) {
    await this.ensureConnected();
    const channel = options.channel ?? (await this.resolveChannel()).channel;
    try {
      return await this.send(channel, command, params, options);
    } catch (error) {
      if (error instanceof FigmaError && error.code === ErrorCodes.NO_PLUGIN && !options.channel) {
        const session = await this.resolveChannel();
        return this.send(session.channel, command, params, options);
      }
      throw error;
    }
  }
  send(channel, command, params, options) {
    const id = crypto.randomUUID();
    const timeoutMs = options.timeoutMs ?? this.options.timeoutMs ?? Number(process.env.FIGMA_MCP_TIMEOUT_MS || 12e4);
    return new Promise((resolve2, reject) => {
      this.pending.set(id, {
        resolve: resolve2,
        reject,
        timer: this.armTimeout(id, timeoutMs, command),
        timeoutMs,
        command,
        onProgress: options.onProgress
      });
      try {
        this.ws.send(JSON.stringify({ type: "request", id, channel, command, params }));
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
    this.ws.send(JSON.stringify({ type: "shutdown" }));
    await sleep(200);
    this.close();
  }
  close() {
    this.ws?.close();
    this.ws = null;
  }
};
function noPluginHint() {
  return "Figma で開いている Figma MCP プラグインがありません。Figma デスクトップのメニューで プラグイン → 開発 → Figma MCP（英語表示では Plugins → Development → Figma MCP）を開いてください（初回は「マニフェストからプラグインをインポート…」でこのリポジトリの figma-plugin/manifest.json を読み込みます）。";
}
function describeSessions(sessions) {
  return sessions.map((s) => `- ${s.channel}: ${s.meta.fileName}（ページ: ${s.meta.pageName}${s.meta.user ? `、${s.meta.user.name}` : ""}${s.meta.readOnly ? "、読み取り専用" : ""}）`).join("\n");
}

// src/server/output.ts
import { mkdirSync as mkdirSync2, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join as join2, resolve } from "node:path";
var MAX_INLINE_CHARS = Number(process.env.FIGMA_MCP_MAX_INLINE_CHARS || 4e4);
var MAX_INLINE_IMAGE_BYTES = Number(process.env.FIGMA_MCP_MAX_INLINE_IMAGE_BYTES || 35e5);
function resolveOutputPath(path) {
  return isAbsolute(path) ? path : resolve(process.cwd(), path);
}
function writeOutput(path, data) {
  const full = resolveOutputPath(path);
  mkdirSync2(dirname(full), { recursive: true });
  writeFileSync(full, data);
  return full;
}
function decodeBase64(value) {
  if (!isBase64Bytes(value)) return null;
  return new Uint8Array(Buffer.from(value.$base64, "base64"));
}

// src/cli/cli.ts
var HELP = `figma-mcp CLI

使い方:
  cli status                        中継サーバーと、開いている Figma プラグインの一覧
  cli <command> [JSON] [options]    プラグインにコマンドを送る（command は MCP のツール名と同じ）
  cli exec <code|file.js> [options] Plugin API の JavaScript を実行する（execute_code）
  cli relay start|stop|status       中継サーバーを起動・停止・確認する

options:
  --channel <name>   送り先のチャンネル（開いているプラグインが 1 つなら省略可）
  --out <file>       結果をファイルに書く（画像・PDF はそのままのバイナリで）
  --args <JSON>      exec に渡す args
  --timeout <ms>     応答を待つ時間（既定 120000）。exec ではプラグインで実行する時間の上限にもなる
  --port <port>      中継サーバーのポート（既定 3055）`;
function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const [key, inline] = arg.slice(2).split("=", 2);
      flags[key] = inline ?? argv[++i] ?? "";
    } else positional.push(arg);
  }
  return { positional, flags };
}
function print(value, out) {
  if (out) {
    const bytes = findBytes(value);
    const path = writeOutput(out, bytes ?? (typeof value === "object" && value && "svg" in value ? String(value.svg) : JSON.stringify(value, null, 2)));
    console.error(`wrote ${path}`);
    return;
  }
  console.log(JSON.stringify(value, null, 2));
}
function findBytes(value) {
  if (!value || typeof value !== "object") return null;
  const direct = decodeBase64(value);
  if (direct) return direct;
  const record = value;
  return decodeBase64(record.bytes) ?? decodeBase64(record.result);
}
async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const [command, rawParams] = positional;
  if (!command || command === "help" || flags.help !== void 0) {
    console.log(HELP);
    return;
  }
  const timeout = flags.timeout ? Number(flags.timeout) : void 0;
  const bridge = new FigmaBridge({
    name: "cli",
    port: flags.port ? Number(flags.port) : void 0,
    // exec はプラグイン側の上限（timeoutMs）で止まったことを受け取れるよう、少し長めに待つ
    timeoutMs: timeout !== void 0 && command === "exec" ? timeout + 1e4 : timeout,
    autoStartRelay: !(command === "relay" && rawParams === "stop")
  });
  try {
    if (command === "status" || command === "sessions" || command === "relay" && rawParams === "status") {
      const sessions = await bridge.listSessions();
      console.log(`relay: ${bridge.url}（v${bridge.relayVersion}） log: ${RELAY_LOG}`);
      console.log(sessions.length ? describeSessions(sessions) : "開いている Figma プラグインはありません");
      return;
    }
    if (command === "relay") {
      if (rawParams === "stop") {
        await bridge.shutdownRelay();
        console.log("stopped");
      } else {
        await bridge.ensureConnected();
        console.log(`relay is running on ${bridge.url}`);
      }
      return;
    }
    if (flags.channel) await bridge.join(flags.channel);
    let name = command;
    let params;
    if (command === "exec") {
      if (!rawParams) throw new FigmaError("実行するコードかファイルを渡してください", "INVALID_PARAMS");
      const code = existsSync2(rawParams) ? readFileSync(rawParams, "utf8") : rawParams;
      name = "execute_code";
      params = { code, args: flags.args ? JSON.parse(flags.args) : {}, ...timeout !== void 0 ? { timeoutMs: timeout } : {} };
    } else {
      params = rawParams ? JSON.parse(rawParams) : {};
    }
    const result = await bridge.request(name, params, {
      onProgress: (data) => process.stderr.write(`… ${data.message}
`)
    });
    if (command === "exec") {
      const r = result;
      for (const line of r.logs) console.error(line);
      print(r.result, flags.out);
    } else print(result, flags.out);
  } finally {
    bridge.close();
  }
}
main().catch((error) => {
  console.error(error instanceof FigmaError ? `${error.message} [${error.code}]` : error instanceof Error ? error.message : String(error));
  process.exit(1);
});
