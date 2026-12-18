// figma-mcp を AI ツール（MCP クライアント）に登録する。macOS・Windows・Linux で動く。
// clone したこのフォルダを、そのまま使う形。npm install もビルドも要らない（dist/ はコミット済み）。
//
//   node scripts/install.mjs                       見つかったクライアントすべてに登録する
//   node scripts/install.mjs --client codex,gemini  指定したクライアントだけ
//   node scripts/install.mjs --dry-run             何をするかを表示するだけ
//   node scripts/install.mjs --uninstall           登録を外す
//
// 対応しているクライアント
//   claude-code     claude mcp add --scope user               スキル: ~/.claude/skills/figma
//   claude-desktop  claude_desktop_config.json に書き足す
//   codex           codex mcp add                             スキル: ~/.agents/skills/figma
//   gemini          gemini mcp add --scope user               スキル: ~/.agents/skills/figma
// ほかのクライアントには、最後に表示する設定（command と args）を自分で書く。

import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const NAME = "figma-mcp";
const NODE_MIN = 22;
const PORT = 3055;
const ROOT = fileURLToPath(new URL("..", import.meta.url)).replace(/[\\/]$/, "");
const SERVER = join(ROOT, "dist", "server.js");
const SKILL = join(ROOT, "skills", "figma");
const MANIFEST = join(ROOT, "figma-plugin", "manifest.json");
const WIN = process.platform === "win32";
const HOME = homedir();

const CLIENTS = ["claude-code", "claude-desktop", "codex", "gemini"];
const LABELS = { "claude-code": "Claude Code", "claude-desktop": "Claude Desktop", codex: "Codex CLI", gemini: "Gemini CLI" };

// --- 引数 ---

let dry = false;
let uninstall = false;
let only = null;
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const arg = argv[i];
  if (arg === "--dry-run") dry = true;
  else if (arg === "--uninstall") uninstall = true;
  else if (arg === "--client" || arg.startsWith("--client=")) {
    const value = arg.includes("=") ? arg.slice(arg.indexOf("=") + 1) : (argv[++i] ?? "");
    only = value.split(",").map((s) => s.trim()).filter(Boolean);
    const unknown = only.filter((c) => !CLIENTS.includes(c));
    if (unknown.length) fail(`知らないクライアントです: ${unknown.join(", ")}（使えるもの: ${CLIENTS.join(", ")}）`);
  } else if (arg === "--help" || arg === "-h") {
    console.log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n\n")[0].replace(/^\/\/ ?/gm, ""));
    process.exit(0);
  } else fail(`知らないオプションです: ${arg}`);
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

const major = Number(process.versions.node.split(".")[0]);
if (major < NODE_MIN) {
  fail(`Node.js が古いです（${process.version}）。${NODE_MIN} 以上にしてから流し直してください。`);
}
if (!existsSync(SERVER)) fail(`${SERVER} がありません。clone し直してください。`);

// --- コマンドの実行 ---

/** Windows の npm のコマンド（claude.cmd など）は shell を通さないと起動できないので、引数を自分でくくる */
function quoteForCmd(arg) {
  return /[\s"&|<>^()]/.test(arg) ? `"${arg.replace(/"/g, '""')}"` : arg;
}

function show(command, args) {
  return [command, ...args].map((a) => (/[\s"'$&|<>]/.test(a) ? JSON.stringify(a) : a)).join(" ");
}

function exec(command, args, { quiet = false } = {}) {
  const result = WIN
    ? spawnSync([command, ...args].map(quoteForCmd).join(" "), { shell: true, encoding: "utf8" })
    : spawnSync(command, args, { encoding: "utf8" });
  if (!quiet && result.status !== 0) {
    process.stderr.write(result.stderr || result.stdout || `${command} が失敗しました\n`);
  }
  return result.status === 0;
}

/** 書き換える操作。--dry-run なら表示だけ。quiet なら失敗しても何も言わない（無いものを消すときなど） */
function run(command, args, { quiet = false } = {}) {
  if (dry) {
    console.log(`+ ${show(command, args)}`);
    return true;
  }
  return exec(command, args, { quiet });
}

function which(command) {
  const result = WIN
    ? spawnSync("where", [command], { encoding: "utf8" })
    : spawnSync("sh", ["-c", `command -v ${command}`], { encoding: "utf8" });
  if (result.status !== 0) return null;
  return result.stdout.split(/\r?\n/).find(Boolean) ?? null;
}

// 設定に書く node は PATH で見つかるもの（mise や nvm のシムなら、node を上げても設定を直さなくてよい）。
// Claude Desktop などのアプリは PATH を引き継がないことがあるので、名前ではなくフルパスで書く。
const NODE = which("node") ?? process.execPath;

// --- クライアントごとの登録 ---

function claudeDesktopConfigPath() {
  if (WIN) return join(process.env.APPDATA ?? join(HOME, "AppData", "Roaming"), "Claude", "claude_desktop_config.json");
  if (process.platform === "darwin") return join(HOME, "Library", "Application Support", "Claude", "claude_desktop_config.json");
  return join(process.env.XDG_CONFIG_HOME ?? join(HOME, ".config"), "Claude", "claude_desktop_config.json");
}

/** PATH にあって動くか（PATH にあっても中身のないラッパーのことがあるので --version まで確かめる） */
function works(command) {
  return which(command) !== null && exec(command, ["--version"], { quiet: true });
}

function detected(client) {
  switch (client) {
    case "claude-code":
      return works("claude");
    case "claude-desktop":
      return existsSync(dirname(claudeDesktopConfigPath()));
    case "codex":
      return works("codex");
    case "gemini":
      return works("gemini");
  }
}

function editClaudeDesktop(remove) {
  const path = claudeDesktopConfigPath();
  let config = {};
  if (existsSync(path)) {
    try {
      config = JSON.parse(readFileSync(path, "utf8"));
    } catch {
      console.error(`注意: ${path} が JSON として読めないので触りません。直してから流し直してください。`);
      return false;
    }
  }
  config.mcpServers ??= {};
  if (remove) {
    if (!(NAME in config.mcpServers)) return true;
    delete config.mcpServers[NAME];
  } else {
    config.mcpServers[NAME] = { command: NODE, args: [SERVER] };
  }
  if (dry) {
    console.log(`+ ${path} の mcpServers.${NAME} を${remove ? "消す" : "書く"}`);
    return true;
  }
  mkdirSync(dirname(path), { recursive: true });
  if (existsSync(path)) copyFileSync(path, `${path}.bak`);
  writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`);
  return true;
}

function register(client) {
  switch (client) {
    case "claude-code":
      // 登録済みなら入れ直す（パスが変わっていてもよいように）
      run("claude", ["mcp", "remove", "--scope", "user", NAME], { quiet: true });
      return run("claude", ["mcp", "add", "--scope", "user", NAME, "--", NODE, SERVER]);
    case "claude-desktop":
      return editClaudeDesktop(false);
    case "codex":
      run("codex", ["mcp", "remove", NAME], { quiet: true });
      return run("codex", ["mcp", "add", NAME, "--", NODE, SERVER]);
    case "gemini":
      run("gemini", ["mcp", "remove", "--scope", "user", NAME], { quiet: true });
      return run("gemini", ["mcp", "add", "--scope", "user", NAME, NODE, SERVER]);
  }
}

function unregister(client) {
  switch (client) {
    case "claude-code":
      return run("claude", ["mcp", "remove", "--scope", "user", NAME]);
    case "claude-desktop":
      return editClaudeDesktop(true);
    case "codex":
      return run("codex", ["mcp", "remove", NAME]);
    case "gemini":
      return run("gemini", ["mcp", "remove", "--scope", "user", NAME]);
  }
}

// --- スキル（AI 向けの使い方） ---

/** Claude Code は ~/.claude/skills、Codex と Gemini CLI は ~/.agents/skills を読む */
function skillLinks(clients) {
  const links = [];
  if (clients.includes("claude-code")) links.push(join(HOME, ".claude", "skills", "figma"));
  if (clients.includes("codex") || clients.includes("gemini")) links.push(join(HOME, ".agents", "skills", "figma"));
  return links;
}

function isLink(path) {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

function linkSkill(link) {
  if (existsSync(link) && !isLink(link)) {
    console.error(`注意: ${link} がリンクではないので触りません。中身を確認して消してから流し直してください。`);
    return;
  }
  if (dry) {
    console.log(`+ ${link} → ${SKILL} にリンクする`);
    return;
  }
  mkdirSync(dirname(link), { recursive: true });
  if (isLink(link)) rmSync(link);
  // Windows のシンボリックリンクは管理者権限が要るので、要らないジャンクションにする
  symlinkSync(SKILL, link, WIN ? "junction" : "dir");
}

function unlinkSkill(link) {
  if (!isLink(link)) return;
  if (dry) console.log(`+ ${link} を消す`);
  else rmSync(link);
}

// --- 古い中継サーバー ---

async function checkPort() {
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/status`, { signal: AbortSignal.timeout(1500) });
    if ((await res.text()).includes("figma-mcp-relay")) return;
  } catch (error) {
    // 誰も待ち受けていなければよい
    if (error?.cause?.code === "ECONNREFUSED") return;
  }
  const stop = WIN
    ? `Stop-Process -Id (Get-NetTCPConnection -LocalPort ${PORT} -State Listen).OwningProcess`
    : `lsof -tiTCP:${PORT} -sTCP:LISTEN | xargs kill`;
  console.log(`\n注意: ポート ${PORT} で別の中継サーバーが動いています。`);
  console.log(`      止めてから使ってください: ${stop}`);
}

// --- 本体 ---

const targets = only ?? CLIENTS.filter(detected);

if (uninstall) {
  for (const client of targets) unregister(client);
  for (const link of skillLinks(CLIENTS)) unlinkSkill(link);
  console.log("\n外しました。Figma 側のプラグインは、Figma のメニューの「プラグイン → 開発 → 開発中のプラグインを管理」から消せます。");
  process.exit(0);
}

const done = [];
for (const client of targets) {
  console.log(`\n${LABELS[client]} に登録します`);
  if (register(client)) done.push(client);
}
for (const link of skillLinks(done)) linkSkill(link);
await checkPort();

const nodeJson = JSON.stringify(NODE);
const serverJson = JSON.stringify(SERVER);
console.log(`
${done.length ? `登録しました: ${done.map((c) => LABELS[c]).join("、")}` : "登録できるクライアントが見つかりませんでした。"}${dry ? "（--dry-run なので何も変えていません）" : ""}

ほかのクライアント（Cursor・VS Code・Windsurf など）には、MCP サーバーの設定に次を書いてください:
  "${NAME}": { "command": ${nodeJson}, "args": [${serverJson}] }

次に Figma デスクトップでプラグインを読み込みます（初回だけ）:
  Figma の左上のメニュー → プラグイン → 開発 → マニフェストからプラグインをインポート… で次のファイルを選ぶ
  （英語表示では Plugins → Development → Import plugin from manifest…）
  ${MANIFEST}

使うとき:
  1. Figma でファイルを開き、メニュー → プラグイン → 開発 → Figma MCP を開く
  2. AI ツールで「Figma で選択しているところを読んで」などと頼む（クライアントは起動し直してから）

更新: git -C ${JSON.stringify(ROOT)} pull
（Node.js の場所が変わったら、このスクリプトを流し直してください）`);
