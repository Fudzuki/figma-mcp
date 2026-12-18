# figma-mcp の開発メモ（エージェント向け）

Figma デスクトップのファイルを MCP から読み書きする一式。構成と使い方は README.md。CLAUDE.md はこのファイルを読み込むだけ。

## 守ること

- `dist/` と `figma-plugin/` は生成物だがコミットする（使う人がビルドせずに clone だけで動かすため）。ソースを変えたら `npm run build` して一緒にコミットする。直接編集しない。
- 変更後は `npm run check`（型チェック・テスト・ビルド・生成物の一致）を通す。
- コマンドを足すときは 4 か所: `src/plugin/commands/*.ts`（ハンドラーと登録）、読み取り専用なら `src/shared/commands.ts`、`src/server/tools.ts`（MCP ツール定義）、テスト。
- 3 者の間のメッセージを変えたら `src/shared/protocol.ts` の `PROTOCOL_VERSION` を上げる（古いプラグインには開き直しを案内する仕組みがある）。バージョンを上げるときは `APP_VERSION`・`package.json`・`.claude-plugin/plugin.json` を揃える。
- プラグインのコードは ES2017 に下げてビルドする（Figma のサンドボックス対策）。`figma-plugin/code.js` に `?.` や `??` が残っていないことをテストで確かめている。
- プラグインは `documentAccess: dynamic-page`。同期 API（`figma.getNodeById` など）は使わず、`getNodeByIdAsync` などの非同期版を使う。別ページの中身は `loadAsync()` してから。
- 読み取り系のコマンドでファイルを書き換えない。
- 外部への送信を足さない（解析・テレメトリなし）。中継サーバーのログにデザインの中身を書かない。
- 中継サーバーはループバックだけで待ち受ける。
- macOS と Windows の両方で動かす。`lsof` などのシェルのコマンドに頼らず Node の API で書く。パスは `path.join`、一時フォルダは `os.tmpdir()`。子プロセスには `windowsHide: true` を付ける。
- 特定のクライアントに寄せない。Claude Code・Claude Desktop・Codex CLI・Gemini CLI などで同じように使えるようにする。クライアントごとの登録は `scripts/install.mjs` にまとめる（`install.sh` / `install.ps1` は Node を用意して呼ぶだけ）。`install.mjs` は npm install より前に動くので、依存なしの素の JavaScript で書く。

## 実行環境

- 動かすのは Node.js 22 以上（`dist/*.js` を `node` で起動）。開発時の .ts の実行は tsx、テストは vitest、パッケージ管理は npm（package-lock.json をコミットする）。
- 中継サーバーは `node:http` + `ws`。MCP サーバー・CLI から中継サーバーへは Node 組み込みの `WebSocket` で繋ぐ。

## 確かめ方

- `npm test`（vitest）: 中継サーバー、MCP サーバーの通し（偽プラグイン）、ビルドしたプラグインを偽 Figma（tests/fake-figma.ts）で、UI をヘッドレス Chromium で。偽 Figma は本物の挙動を完全には再現しない。
- 本物の Figma での確認は `npm run smoke`（下書きファイルでプラグインを開いてから）。
- CI は Ubuntu（Node 22 / 24）と Windows（Node 22）で回す。インストーラーは `--dry-run` で確かめる。

## 書き方

- コメント・エラーメッセージ・ドキュメントは日本語。MCP ツールの description は英語（AI が読むため短く）。
- エラーは `PluginError(message, code)` / `FigmaError(message, code)` で投げ、使う人が次にどうすればよいかを書く。
