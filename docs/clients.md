# クライアントごとの設定

[← README](../README.md)

## インストールスクリプトが登録するもの

`scripts/install.sh`（macOS・Linux）と `scripts/install.ps1`（Windows）は、この PC で見つかったクライアントに次のように登録します。`--client codex,gemini` のように指定すると、登録先を絞れます。

| クライアント | 登録のしかた | スキル（AI 向けの使い方）のリンク先 |
|---|---|---|
| Claude Code | `claude mcp add --scope user`（どのプロジェクトからでも使える） | `~/.claude/skills/figma` |
| Claude Desktop | `claude_desktop_config.json` に書き足す（元のファイルは `.bak` に残す） | なし |
| Codex CLI | `codex mcp add` | `~/.agents/skills/figma` |
| Gemini CLI | `gemini mcp add --scope user` | `~/.agents/skills/figma` |

ほかのクライアントにはスクリプトの最後に表示される設定（`command` と `args`）を書きます。

## 手で登録する

スクリプトを使わずに登録するときの書き方です。どのクライアントでも、`node` で clone した場所の `dist/server.js` を起動するように登録します。下の例のパスは自分の clone した場所に置き換えてください。

### Claude Code

```bash
claude mcp add --scope user figma-mcp -- node ~/dev/figma-mcp/dist/server.js
```

スキルも使うなら、`skills/figma` を `~/.claude/skills/figma` にリンク（Windows ではジャンクション）します。Claude Code のプラグインとしても入れられます（[下](#claude-code-のプラグインとして入れる場合)）。

### Claude Desktop

Claude Desktop の **Settings → Developer → Edit Config** で `claude_desktop_config.json` を開き、`mcpServers` に足します。ファイルの場所は macOS が `~/Library/Application Support/Claude/`、Windows が `%APPDATA%\Claude\` です。

```json
{
  "mcpServers": {
    "figma-mcp": {
      "command": "/opt/homebrew/bin/node",
      "args": ["/Users/you/dev/figma-mcp/dist/server.js"]
    }
  }
}
```

Windows では `"command": "C:\\Program Files\\nodejs\\node.exe"`、`"args": ["C:\\Users\\you\\dev\\figma-mcp\\dist\\server.js"]` のように、`\` を重ねて書きます。アプリからは PATH が見えないことがあるので、`node` はフルパスで書きます（`which node` / `where node` で調べられます）。書いたら Claude Desktop を終了して開き直します。

### Codex CLI

```bash
codex mcp add figma-mcp -- node ~/dev/figma-mcp/dist/server.js
```

設定は `~/.codex/config.toml` に入ります。Codex はツールの応答を既定で 60 秒しか待たないので、重い処理（`execute_code` の既定は 120 秒）を使うなら、下のように `tool_timeout_sec` で延ばしてください。

```toml
[mcp_servers.figma-mcp]
command = "node"
args = ["/Users/you/dev/figma-mcp/dist/server.js"]   # Windows は 'C:\Users\you\dev\figma-mcp\dist\server.js'
tool_timeout_sec = 180
```

スキルも使うなら、`skills/figma` を `~/.agents/skills/figma` にリンクします。

### Gemini CLI

```bash
gemini mcp add --scope user figma-mcp node ~/dev/figma-mcp/dist/server.js
```

設定は `~/.gemini/settings.json` の `mcpServers` に入ります。スキルは Codex と同じく `~/.agents/skills/figma` を読みます。

### そのほかのクライアント

書く場所はクライアントのドキュメントを見てください。そのうえで、stdio の MCP サーバーとして次を登録します。

```json
"figma-mcp": {
  "command": "node",
  "args": ["/Users/you/dev/figma-mcp/dist/server.js"]
}
```

スキルを読めないクライアントでも、ツールの説明だけで使えます。うまく使ってくれないときは、`skills/figma/SKILL.md` をクライアントのルールやプロンプトに入れてください。

## Claude Code のプラグインとして入れる場合

このリポジトリは Claude Code のプラグイン兼マーケットプレイスにもなっています（MCP サーバーとスキルが一緒に入る）。

```text
/plugin marketplace add Fudzuki/figma-mcp
/plugin install figma-mcp@fudzuki
```

この方法でも、Figma に読み込ませる `manifest.json` は clone した場所のものを使ってください（プラグインのキャッシュはバージョンごとに場所が変わるため）。
