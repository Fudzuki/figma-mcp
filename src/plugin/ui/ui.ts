// プラグインの UI（iframe）。中継サーバーとの WebSocket を持ち、メインスレッド（main.ts）との間を取り次ぐ。
// 外部への送信は中継サーバー（localhost）だけ。

import { isBase64Bytes, type PluginMeta, type ProgressData } from "../../shared/protocol.ts";

interface Settings {
  port: number;
  readOnly: boolean;
}

// manifest の allowedDomains は IP アドレスを受け付けないので localhost だけ（中継サーバーは 127.0.0.1 と ::1 の両方で待ち受ける）
const HOST = "localhost";
const LOG_LIMIT = 40;

const state = {
  ws: null as WebSocket | null,
  connected: false,
  channel: randomChannel(),
  meta: null as PluginMeta | null,
  settings: { port: 3055, readOnly: false } as Settings,
  retries: 0,
  retryTimer: 0 as ReturnType<typeof setTimeout> | 0,
  manualDisconnect: false,
  inflight: new Map<string, { command: string; started: number; row: HTMLElement }>(),
};

function randomChannel() {
  const chars = "abcdefghijklmnopqrstuvwxyz";
  let out = "";
  const values = new Uint32Array(8);
  crypto.getRandomValues(values);
  for (const v of values) out += chars[v % chars.length];
  return out;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function setStatus(kind: "connected" | "connecting" | "disconnected", text: string) {
  const status = $("status");
  status.dataset.kind = kind;
  $("status-text").textContent = text;
  $<HTMLButtonElement>("btn-connect").textContent = kind === "disconnected" ? "接続" : "切断";
}

function render() {
  $("channel").textContent = state.channel;
  $("file").textContent = state.meta ? `${state.meta.fileName} / ${state.meta.pageName}` : "";
  $<HTMLInputElement>("readonly").checked = state.settings.readOnly;
  document.body.classList.toggle("readonly", state.settings.readOnly);
}

function addLog(text: string, kind: "run" | "ok" | "error" | "info"): HTMLElement {
  const list = $("log");
  const row = document.createElement("li");
  row.dataset.kind = kind;
  const time = new Date().toLocaleTimeString("ja-JP", { hour12: false });
  row.innerHTML = `<span class="time">${time}</span><span class="text"></span>`;
  (row.querySelector(".text") as HTMLElement).textContent = text;
  list.prepend(row);
  while (list.children.length > LOG_LIMIT) list.lastElementChild?.remove();
  return row;
}

// --- バイト列 <-> base64（大きな画像もここで変換する。サンドボックスより速い） ---

function bytesToBase64(bytes: Uint8Array) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
  }
  return btoa(binary);
}

function base64ToBytes(base64: string) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function encodeBytes(value: unknown): unknown {
  if (value instanceof Uint8Array) return { $base64: bytesToBase64(value) };
  if (Array.isArray(value)) return value.map(encodeBytes);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = encodeBytes(v);
    return out;
  }
  return value;
}

function decodeBytes(value: unknown): unknown {
  if (isBase64Bytes(value)) return base64ToBytes(value.$base64);
  if (Array.isArray(value)) return value.map(decodeBytes);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = decodeBytes(v);
    return out;
  }
  return value;
}

// --- WebSocket ---

function send(message: unknown) {
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify(message));
    return true;
  }
  return false;
}

function connect() {
  clearTimeout(state.retryTimer || undefined);
  state.manualDisconnect = false;
  if (!state.meta) return;
  const url = `ws://${HOST}:${state.settings.port}`;
  setStatus("connecting", `接続中… ${url}`);
  let ws: WebSocket;
  try {
    ws = new WebSocket(url);
  } catch (error) {
    scheduleReconnect();
    return;
  }
  state.ws = ws;
  ws.onopen = () => {
    ws.send(JSON.stringify({ type: "hello", role: "plugin", channel: state.channel, meta: state.meta }));
  };
  ws.onmessage = (event) => {
    if (state.ws !== ws) return;
    let message: { type: string; [key: string]: unknown };
    try {
      message = JSON.parse(String(event.data));
    } catch {
      return;
    }
    if (message.type === "welcome") {
      state.connected = true;
      state.retries = 0;
      setStatus("connected", `接続しました（中継サーバー ${message.relayVersion}）`);
      addLog(`中継サーバーに接続（チャンネル ${state.channel}）`, "info");
      return;
    }
    if (message.type === "system") {
      // 別の中継サーバーが動いている
      setStatus("disconnected", "ポート 3055 を別の中継サーバーが使っています。止めてから接続し直してください");
      ws.close();
      return;
    }
    if (message.type === "request") {
      const id = String(message.id);
      const command = String(message.command);
      const row = addLog(`▶ ${command}`, "run");
      state.inflight.set(id, { command, started: Date.now(), row });
      parent.postMessage({ pluginMessage: { type: "request", id, command, params: decodeBytes(message.params ?? {}) } }, "*");
    }
  };
  ws.onclose = () => {
    // 繋ぎ直した後に届いた古い接続の close は無視する
    if (state.ws !== ws) return;
    const wasConnected = state.connected;
    state.connected = false;
    state.ws = null;
    if (state.manualDisconnect) {
      setStatus("disconnected", "切断しました");
      return;
    }
    if (wasConnected) addLog("中継サーバーとの接続が切れました。繋ぎ直します", "error");
    scheduleReconnect();
  };
}

function scheduleReconnect() {
  const wait = Math.min(5000, 500 * Math.pow(2, Math.min(state.retries, 4)));
  state.retries++;
  setStatus(
    "connecting",
    state.retries > 3
      ? `中継サーバーが見つかりません。AI ツール（Claude Code などの MCP クライアント）で Figma のツールを使うと自動で起動します（${Math.round(wait / 1000)} 秒後に再試行）`
      : `再接続を待っています…`,
  );
  state.retryTimer = setTimeout(connect, wait);
}

function disconnect() {
  state.manualDisconnect = true;
  clearTimeout(state.retryTimer || undefined);
  const ws = state.ws;
  state.ws = null;
  state.connected = false;
  ws?.close();
  setStatus("disconnected", "切断しました");
}

// --- メインスレッドからのメッセージ ---

window.onmessage = (event: MessageEvent) => {
  const message = event.data?.pluginMessage as { type: string; [key: string]: unknown } | undefined;
  if (!message) return;
  switch (message.type) {
    case "init":
      state.meta = message.meta as PluginMeta;
      state.settings = message.settings as Settings;
      render();
      connect();
      break;
    case "meta":
      state.meta = message.meta as PluginMeta;
      render();
      send({ type: "meta", meta: state.meta });
      break;
    case "progress": {
      const data = message.data as ProgressData;
      send({ type: "progress", id: message.id, data });
      const entry = state.inflight.get(String(message.id));
      if (entry) (entry.row.querySelector(".text") as HTMLElement).textContent = `▶ ${entry.command} — ${data.message}`;
      break;
    }
    case "response": {
      const id = String(message.id);
      const ok = message.ok === true;
      const payload = ok
        ? { type: "response", id, ok, result: encodeBytes(message.result) }
        : { type: "response", id, ok, error: message.error };
      const delivered = send(payload);
      const entry = state.inflight.get(id);
      state.inflight.delete(id);
      if (entry) {
        const ms = Date.now() - entry.started;
        const error = (message.error as { message?: string } | undefined)?.message;
        entry.row.dataset.kind = ok ? "ok" : "error";
        (entry.row.querySelector(".text") as HTMLElement).textContent = ok
          ? `✓ ${entry.command}（${ms}ms）${delivered ? "" : " ※送信できませんでした"}`
          : `✗ ${entry.command}: ${error ?? "失敗"}`;
      }
      break;
    }
  }
};

// --- 画面の操作 ---

function saveSettings() {
  parent.postMessage({ pluginMessage: { type: "settings", ...state.settings } }, "*");
}

$("btn-connect").addEventListener("click", () => {
  if (state.ws) disconnect();
  else {
    state.retries = 0;
    connect();
  }
});

$("readonly").addEventListener("change", (event) => {
  state.settings.readOnly = (event.target as HTMLInputElement).checked;
  render();
  saveSettings();
  addLog(state.settings.readOnly ? "読み取り専用にしました（書き換えのコマンドは断ります）" : "書き換えを許可しました", "info");
});

function copy(text: string) {
  const area = document.createElement("textarea");
  area.value = text;
  document.body.appendChild(area);
  area.select();
  document.execCommand("copy");
  area.remove();
}

$("channel").addEventListener("click", () => {
  copy(state.channel);
  addLog(`チャンネル名 ${state.channel} をコピーしました`, "info");
});

$("btn-clear").addEventListener("click", () => {
  $("log").innerHTML = "";
});
