// MCP サーバー（stdio）。Claude Code などから起動され、中継サーバー経由で Figma プラグインにコマンドを送る。

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { APP_VERSION } from "../shared/protocol.ts";
import { FigmaBridge } from "./bridge.ts";
import { INSTRUCTIONS, registerTools } from "./tools.ts";

// stdout は MCP のやりとりに使うので、ログは stderr に出す
const log = (message: string) => process.stderr.write(`[figma-mcp] ${message}\n`);

const bridge = new FigmaBridge({ name: `mcp-server pid=${process.pid}`, log });
const server = new McpServer({ name: "figma-mcp", version: APP_VERSION }, { instructions: INSTRUCTIONS });
registerTools(server, bridge);

await server.connect(new StdioServerTransport());
log(`v${APP_VERSION} running on stdio`);

// 起動時に中継サーバーを用意しておく（Figma のプラグインがすぐ繋がれるように）。失敗しても最初のツール呼び出しでやり直す
bridge.ensureConnected().catch((error) => log(`relay not ready yet: ${error instanceof Error ? error.message : String(error)}`));

const shutdown = () => {
  bridge.close();
  process.exit(0);
};
process.stdin.on("close", shutdown);
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
