# 開発

[← README](../README.md)

エージェント向けの決まりごとは [AGENTS.md](../AGENTS.md) にあります。

```bash
npm install
npm run typecheck   # 型チェック（サーバー側とプラグイン側）
npm test            # テスト（中継・MCP サーバーの通し・プラグイン本体を偽 Figma で・UI をヘッドレス Chromium で）
npm run build       # dist/ と figma-plugin/ を作る
npm run check       # 上の全部 + 生成物がコミット済みと一致するか
npm run smoke       # 本物の Figma で動作確認（新しい下書きファイルでプラグインを開いてから）
```

| 場所 | 中身 |
|---|---|
| `src/shared/` | 3 者で共有するプロトコル（`protocol.ts`）と、読み取り専用コマンドの一覧（`commands.ts`） |
| `src/relay/` | 中継サーバー |
| `src/server/` | MCP サーバー（`tools.ts` にツール定義、`bridge.ts` に中継との通信） |
| `src/cli/` | CLI |
| `src/plugin/` | Figma プラグイン（`main.ts` が本体、`commands/` にコマンド、`ui/` が画面） |
| `skills/figma/` | AI 向けの使い方（スキル） |
| `scripts/` | ビルド・インストール（本体は `install.mjs`。`install.sh` / `install.ps1` は入口）・動作確認 |
| `docs/` | README から分けた説明と、スクリーンショット（`images/`） |

コマンドを足すときは、(1) `src/plugin/commands/` にハンドラーを書いて登録、(2) 読み取りだけなら `src/shared/commands.ts` に追加、(3) `src/server/tools.ts` にツールを定義、(4) テスト、(5) `npm run build` して生成物もコミット。プロトコルを変えたら `src/shared/protocol.ts` の `PROTOCOL_VERSION` を上げます。
