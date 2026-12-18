// MCP サーバー（agent）・中継サーバー（relay）・Figma プラグイン（plugin）の 3 者が話すメッセージの定義。
// 3 つとも同じリポジトリでビルドするので、ここを変えたら PROTOCOL_VERSION を上げる。

export const PROTOCOL_VERSION = 3;
export const APP_VERSION = "2.2.0";
export const DEFAULT_PORT = 3055;

/** プラグインが中継サーバーに名乗る、開いているファイルの情報 */
export interface PluginMeta {
  fileName: string;
  /** manifest の enablePrivatePluginApi が効いているときだけ入る */
  fileKey: string | null;
  pageId: string;
  pageName: string;
  editorType: string;
  user: { id: string | null; name: string } | null;
  readOnly: boolean;
  pluginVersion: string;
  protocol: number;
}

export interface SessionInfo {
  channel: string;
  meta: PluginMeta;
  connectedAt: number;
}

export interface ErrorPayload {
  message: string;
  code?: string;
}

export interface ProgressData {
  message: string;
  /** 0〜100 */
  progress?: number;
  processed?: number;
  total?: number;
}

// --- クライアント → 中継サーバー ---

export type HelloMessage =
  | { type: "hello"; role: "plugin"; channel: string; meta: PluginMeta }
  | { type: "hello"; role: "agent"; name?: string };

export interface MetaMessage {
  type: "meta";
  meta: PluginMeta;
}

export interface ListMessage {
  type: "list";
  id: string;
}

export interface RequestMessage {
  type: "request";
  id: string;
  channel: string;
  command: string;
  params: Record<string, unknown>;
}

export interface ResponseMessage {
  type: "response";
  id: string;
  ok: boolean;
  result?: unknown;
  error?: ErrorPayload;
}

export interface ProgressMessage {
  type: "progress";
  id: string;
  data: ProgressData;
}

export interface ShutdownMessage {
  type: "shutdown";
}

// --- 中継サーバー → クライアント ---

export interface WelcomeMessage {
  type: "welcome";
  role: "plugin" | "agent";
  channel?: string;
  relayVersion: string;
  protocol: number;
}

export interface SessionsMessage {
  type: "sessions";
  id: string;
  sessions: SessionInfo[];
}

export interface EventMessage {
  type: "event";
  event: "plugin_connected" | "plugin_disconnected" | "plugin_meta";
  channel: string;
  meta?: PluginMeta;
}

export type ClientMessage =
  | HelloMessage
  | MetaMessage
  | ListMessage
  | RequestMessage
  | ResponseMessage
  | ProgressMessage
  | ShutdownMessage;

export type RelayMessage = WelcomeMessage | SessionsMessage | EventMessage | ResponseMessage | ProgressMessage | RequestMessage;

/** プラグインと MCP の間でバイト列を JSON に載せるときの包み */
export interface Base64Bytes {
  $base64: string;
}

export function isBase64Bytes(value: unknown): value is Base64Bytes {
  return typeof value === "object" && value !== null && typeof (value as Base64Bytes).$base64 === "string";
}

/** エラーコード（MCP サーバーが再接続や案内の判断に使う） */
export const ErrorCodes = {
  NO_PLUGIN: "NO_PLUGIN",
  PLUGIN_DISCONNECTED: "PLUGIN_DISCONNECTED",
  UNKNOWN_COMMAND: "UNKNOWN_COMMAND",
  READ_ONLY: "READ_ONLY",
  NOT_FOUND: "NOT_FOUND",
  INVALID_PARAMS: "INVALID_PARAMS",
  PLAN_LIMIT: "PLAN_LIMIT",
  TIMEOUT: "TIMEOUT",
  INTERNAL: "INTERNAL",
} as const;
