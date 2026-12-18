# うまくいかないとき

[← README](../README.md)

| 症状 | 対処 |
|---|---|
| 「Figma MCP プラグインがありません」 | Figma で プラグイン → 開発 → Figma MCP を開く |
| プラグイン → 開発 に Figma MCP がない | 「[Figma にプラグインを読み込む](../README.md#2-figma-にプラグインを読み込む初回だけ)」をやる。ブラウザ版の Figma では出ません |
| 開発のメニューで Figma MCP に ⚠ が付き「Plugin missing」と出る | 読み込んだ `manifest.json` が消えています（clone した場所を動かした・消したなど）。プラグイン → 開発 → 開発中のプラグインを管理 で古いものを「…」→「削除」し、今の場所から読み込み直す |
| プラグインが「接続中…」のまま | AI ツールで Figma のツールを一度使うと中継サーバーが起動します。`node dist/cli.js relay start` でも起動できます |
| 「別の中継サーバーが使っています」 | 別の中継サーバーが 3055 番を使っています。macOS: `lsof -tiTCP:3055 -sTCP:LISTEN \| xargs kill`、Windows（PowerShell）: `Stop-Process -Id (Get-NetTCPConnection -LocalPort 3055 -State Listen).OwningProcess` |
| 「プラグインの版が合いません」 | Figma でプラグインを閉じて開き直す（`git pull` 後など） |
| `READ_ONLY` で失敗する | プラグインの画面で「読み取り専用」を外す |
| フォントがないと言われる | その端末にフォントが入っていません。`get_fonts` で探して別のフォントを指定 |
| MCP のツールが出てこない | AI ツールのセッションを始め直す（Claude Desktop は終了して開き直す）。登録されているか確かめる（`claude mcp list` / `codex mcp list` / `gemini mcp list`） |
| Claude Desktop で figma-mcp が起動しない | `command` の `node` をフルパスにする。ログは macOS が `~/Library/Logs/Claude/mcp-server-figma-mcp.log`、Windows が `%APPDATA%\Claude\logs\` |
| Codex で重い処理がタイムアウトする | `~/.codex/config.toml` の `[mcp_servers.figma-mcp]` に `tool_timeout_sec = 180` を足す |
| Windows で「スクリプトの実行が無効」と出る | `powershell -ExecutionPolicy Bypass -File …\install.ps1` のように `-ExecutionPolicy Bypass` を付けて流す |
