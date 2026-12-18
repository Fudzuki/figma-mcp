// ターミナルから Figma プラグインにコマンドを送る CLI。MCP のツールが読み込まれていないセッションや、スクリプトからの利用に。
//
//   node dist/cli.js status
//   node dist/cli.js get_node_info '{"nodeId":"1:2","depth":1}'
//   node dist/cli.js export_node_as_image '{"nodeId":"1:2","scale":2}' --out frame.png
//   node dist/cli.js exec 'figma.currentPage.selection.map(n => n.name)'
//   node dist/cli.js relay stop

import { readFileSync, existsSync } from "node:fs";
import { FigmaBridge, FigmaError, describeSessions, RELAY_LOG } from "../server/bridge.ts";
import { decodeBase64, writeOutput } from "../server/output.ts";

const HELP = `figma-mcp CLI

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

function parseArgs(argv: string[]) {
  const positional: string[] = [];
  const flags: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg.startsWith("--")) {
      const [key, inline] = arg.slice(2).split("=", 2);
      flags[key!] = inline ?? argv[++i] ?? "";
    } else positional.push(arg);
  }
  return { positional, flags };
}

function print(value: unknown, out?: string) {
  if (out) {
    const bytes = findBytes(value);
    const path = writeOutput(out, bytes ?? (typeof value === "object" && value && "svg" in value ? String((value as { svg: string }).svg) : JSON.stringify(value, null, 2)));
    console.error(`wrote ${path}`);
    return;
  }
  console.log(JSON.stringify(value, null, 2));
}

/** export_node_as_image の bytes や execute_code が返したバイト列を探す */
function findBytes(value: unknown): Uint8Array | null {
  if (!value || typeof value !== "object") return null;
  const direct = decodeBase64(value);
  if (direct) return direct;
  const record = value as Record<string, unknown>;
  return decodeBase64(record.bytes) ?? decodeBase64(record.result);
}

async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const [command, rawParams] = positional;
  if (!command || command === "help" || flags.help !== undefined) {
    console.log(HELP);
    return;
  }
  const timeout = flags.timeout ? Number(flags.timeout) : undefined;
  const bridge = new FigmaBridge({
    name: "cli",
    port: flags.port ? Number(flags.port) : undefined,
    // exec はプラグイン側の上限（timeoutMs）で止まったことを受け取れるよう、少し長めに待つ
    timeoutMs: timeout !== undefined && command === "exec" ? timeout + 10_000 : timeout,
    autoStartRelay: !(command === "relay" && rawParams === "stop"),
  });
  try {
    if (command === "status" || command === "sessions" || (command === "relay" && rawParams === "status")) {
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
    let params: Record<string, unknown>;
    if (command === "exec") {
      if (!rawParams) throw new FigmaError("実行するコードかファイルを渡してください", "INVALID_PARAMS");
      const code = existsSync(rawParams) ? readFileSync(rawParams, "utf8") : rawParams;
      name = "execute_code";
      params = { code, args: flags.args ? JSON.parse(flags.args) : {}, ...(timeout !== undefined ? { timeoutMs: timeout } : {}) };
    } else {
      params = rawParams ? JSON.parse(rawParams) : {};
    }
    const result = await bridge.request(name, params, {
      onProgress: (data) => process.stderr.write(`… ${data.message}\n`),
    });
    if (command === "exec") {
      const r = result as { result: unknown; logs: string[] };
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
