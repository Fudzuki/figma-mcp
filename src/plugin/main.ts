// Figma プラグインのメインスレッド（サンドボックス）。
// UI（ui.html）が中継サーバーとの WebSocket を持ち、ここは届いたコマンドを Plugin API で実行して結果を返す。
//
// - コマンドは 1 つずつ順番に実行する（複数のエージェントが同時に書き換えても混ざらない）
// - 書き換えたコマンドごとに figma.commitUndo() を呼ぶので、Cmd+Z で 1 コマンドずつ戻せる
// - 読み取り専用モードでは、ファイルを書き換えるコマンドを断る

import { isReadOnlyCommand } from "../shared/commands.ts";
import { APP_VERSION, DEFAULT_PORT, PROTOCOL_VERSION, type PluginMeta } from "../shared/protocol.ts";
import { annotateCommands } from "./commands/annotate.ts";
import { componentCommands } from "./commands/components.ts";
import { createCommands } from "./commands/create.ts";
import { layoutCommands } from "./commands/layout.ts";
import { lintCommands } from "./commands/lint.ts";
import { modifyCommands } from "./commands/modify.ts";
import { powerCommands } from "./commands/power.ts";
import { readCommands } from "./commands/read.ts";
import { textCommands } from "./commands/text.ts";
import { tokenCommands } from "./commands/tokens.ts";
import type { CommandContext, Handler } from "./commands/types.ts";
import { PluginError, toPlain } from "./lib/util.ts";

interface Settings {
  port: number;
  readOnly: boolean;
}

const settings: Settings = { port: DEFAULT_PORT, readOnly: false };

const handlers: Record<string, Handler> = {
  ping: () => ({ pong: true, meta: meta() }),
  ...readCommands,
  ...lintCommands,
  ...createCommands,
  ...modifyCommands,
  ...textCommands,
  ...layoutCommands,
  ...componentCommands,
  ...tokenCommands,
  ...annotateCommands,
  ...powerCommands,
};

function meta(): PluginMeta {
  let user: PluginMeta["user"] = null;
  try {
    if (figma.currentUser) user = { id: figma.currentUser.id, name: figma.currentUser.name };
  } catch {
    user = null;
  }
  return {
    fileName: figma.root.name,
    fileKey: figma.fileKey ?? null,
    pageId: figma.currentPage.id,
    pageName: figma.currentPage.name,
    editorType: figma.editorType,
    user,
    readOnly: settings.readOnly,
    pluginVersion: APP_VERSION,
    protocol: PROTOCOL_VERSION,
  };
}

function postMeta() {
  figma.ui.postMessage({ type: "meta", meta: meta() });
}

async function runCommand(command: string, params: Record<string, unknown>, ctx: CommandContext): Promise<unknown> {
  const handler = handlers[command];
  if (!handler) {
    throw new PluginError(`知らないコマンドです: ${command}（プラグインが古い場合は Figma でプラグインを開き直してください）`, "UNKNOWN_COMMAND");
  }
  if (settings.readOnly && !isReadOnlyCommand(command) && command !== "batch") {
    throw new PluginError(`読み取り専用モードなので ${command} は実行できません（Figma のプラグイン画面で解除できます）`, "READ_ONLY");
  }
  return handler(params, ctx);
}

interface RequestFromUi {
  type: "request";
  id: string;
  command: string;
  params?: Record<string, unknown>;
}

async function handleRequest(message: RequestFromUi) {
  const started = Date.now();
  const ctx: CommandContext = {
    id: message.id,
    progress: (data) => figma.ui.postMessage({ type: "progress", id: message.id, data }),
    run: (command, params) => runCommand(command, params, ctx),
  };
  try {
    const result = await runCommand(message.command, message.params ?? {}, ctx);
    if (!isReadOnlyCommand(message.command)) figma.commitUndo();
    figma.ui.postMessage({ type: "response", id: message.id, ok: true, result: toPlain(result) ?? null, ms: Date.now() - started });
  } catch (error) {
    if (!isReadOnlyCommand(message.command)) figma.commitUndo();
    const code = error instanceof PluginError ? error.code : "INTERNAL";
    const text = error instanceof Error ? error.message : String(error);
    figma.ui.postMessage({ type: "response", id: message.id, ok: false, error: { message: text, code }, ms: Date.now() - started });
  }
}

let queue: Promise<void> = Promise.resolve();

figma.showUI(__html__, { width: 340, height: 500, themeColors: true, title: "Figma MCP" });

figma.ui.onmessage = (message: { type: string; [key: string]: unknown }) => {
  switch (message.type) {
    case "request":
      queue = queue.then(() => handleRequest(message as unknown as RequestFromUi));
      break;
    case "settings": {
      if (typeof message.port === "number") settings.port = message.port;
      if (typeof message.readOnly === "boolean") settings.readOnly = message.readOnly;
      figma.clientStorage.setAsync("settings", settings).catch(() => undefined);
      postMeta();
      break;
    }
    case "notify":
      figma.notify(String(message.message ?? ""), { timeout: 3000 });
      break;
    case "resize":
      if (typeof message.height === "number") figma.ui.resize(340, message.height);
      break;
  }
};

figma.on("currentpagechange", postMeta);

(async () => {
  try {
    const saved = (await figma.clientStorage.getAsync("settings")) as Partial<Settings> | undefined;
    if (saved && typeof saved.port === "number") settings.port = saved.port;
    if (saved && typeof saved.readOnly === "boolean") settings.readOnly = saved.readOnly;
  } catch {
    // 設定が読めなくても既定値で動く
  }
  figma.ui.postMessage({ type: "init", meta: meta(), settings });
})();
