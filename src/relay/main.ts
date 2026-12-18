// 中継サーバーを単体で動かす入口（dist/relay.js）。MCP サーバーが別プロセスとして起動する。

import { DEFAULT_PORT } from "../shared/protocol.ts";
import { startRelay } from "./relay.ts";

const port = Number(process.env.FIGMA_MCP_PORT || DEFAULT_PORT);
const hostnames = process.env.FIGMA_RELAY_HOST ? process.env.FIGMA_RELAY_HOST.split(",") : undefined;

try {
  const handle = await startRelay({ port, hostnames, logFile: process.env.FIGMA_RELAY_LOG || null });
  const shutdown = async () => {
    await handle.stop();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
} catch (error) {
  console.error(`中継サーバーを起動できません（ポート ${port}）: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
