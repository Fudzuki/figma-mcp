# figma-mcp

Figma デスクトップで開いているファイルを、AI ツールから MCP で直接読み書きするためのツールです。macOS と Windows で動きます。

```
AI ツール ──stdio── MCP サーバー ──ws── 中継サーバー ──ws── Figma プラグイン「Figma MCP」── 開いているファイル
（MCP クライアント）   dist/server.js      127.0.0.1:3055        figma-plugin/
```

使える AI ツールの例: Claude Code・Claude Desktop・Codex CLI・Gemini CLI。ローカルの MCP サーバー（stdio）を登録できるクライアントなら、Cursor や VS Code などでも使えます。

## セットアップ

必要なもの: macOS か Windows、Figma デスクトップアプリ（ブラウザ版では開発中のプラグインを読み込めません）、上のどれかの AI ツール、Node.js 22 以上（なければスクリプトが Homebrew か winget で入れます）、Git。

### 1. clone してインストールスクリプトを流す

```bash
# macOS
git clone https://github.com/Fudzuki/figma-mcp.git ~/dev/figma-mcp
bash ~/dev/figma-mcp/scripts/install.sh
```

```powershell
# Windows（PowerShell）
git clone https://github.com/Fudzuki/figma-mcp.git $HOME\dev\figma-mcp
powershell -ExecutionPolicy Bypass -File $HOME\dev\figma-mcp\scripts\install.ps1
```

スクリプトはこの PC で見つかった AI ツールに MCP サーバー `figma-mcp` を登録し、最後に Figma に読み込ませる `manifest.json` の場所を表示します（`--dry-run` で中身だけ表示、`--uninstall` で外す）。登録したら AI ツールを起動し直してください。登録先の一覧や手で登録する方法は [クライアントごとの設定](docs/clients.md) にあります。

clone した場所は動かさないでください。動かしたらスクリプトを流し直し、Figma にも読み込み直します。

### 2. Figma にプラグインを読み込む（初回だけ）

Figma デスクトップでファイルを開き、左上の Figma ロゴのメニューから **プラグイン → 開発 → マニフェストからプラグインをインポート…** を選びます（英語表示では Plugins → Development → Import plugin from manifest…）。

![左上の Figma ロゴのメニューから、プラグイン → 開発 → マニフェストからプラグインをインポート… を選ぶ](docs/images/import-menu.png)

clone した場所の `figma-plugin` フォルダにある `manifest.json` を選んで「開く」を押します。macOS では `Cmd+Shift+G` でパスを貼って移動できます。

![figma-mcp/figma-plugin フォルダの manifest.json を選んで「開く」を押す（macOS の画面）](docs/images/import-dialog.png)

### 3. プラグインを開いて、繋がったか確かめる

同じメニューの **プラグイン → 開発 → Figma MCP** でプラグインを開きます。

![プラグイン → 開発 → Figma MCP でプラグインを開く](docs/images/run-plugin.png)

プラグインの画面に「接続しました」とチャンネル名が出れば準備できています。最初だけは、AI ツールで Figma のツールを一度使うまで「接続中…」のままです。

![接続したプラグインの画面。チャンネル名と、実行したコマンドが出ている](docs/images/plugin-connected.png)

AI ツールで「Figma で開いているファイルの名前を教えて」と頼み、ファイル名が返ってくれば完了です。

### 更新

```bash
git -C $HOME/dev/figma-mcp pull   # macOS でも Windows の PowerShell でも同じ
```

ビルド済みのファイルもコミットしてあるので、ビルドは要りません。Figma のプラグインを開き直し、AI ツールのセッションを始め直してください。

## 使い方

Figma で作業したいファイルを開いてプラグインを開き、AI ツールで頼みます。開いているプラグインが 1 つなら自動で繋がります。複数のファイルで開いているときは、どれに繋ぐか聞かれるので、プラグインの画面のチャンネル名（クリックでコピー）を伝えてください。

- 「Figma で選択しているフレームを読んで、このプロジェクトのコンポーネントで実装して」
- 「このカードの余白・角丸・影の値を教えて」「変数（デザイントークン）を一覧にして」
- 「Figma のこの画面と、localhost:3000 の実装を見比べて差分を挙げて」
- 「選択中のテキストの『税込』を全部『（税込）』に置き換えて。太字はそのままで」

プラグインの画面で「読み取り専用」をオンにすると、ファイルを書き換えるコマンドを全部断ります。AI のツール呼び出し 1 回が Figma の取り消し（macOS は Cmd+Z、Windows は Ctrl+Z）1 回分です。

## ほかのドキュメント

- [クライアントごとの設定](docs/clients.md): Claude Code・Claude Desktop・Codex CLI・Gemini CLI・そのほかのクライアント
- [ツール](docs/tools.md): 使える MCP ツールの一覧と、大きな結果の扱い
- [うまくいかないとき](docs/troubleshooting.md)
- [開発](docs/development.md)

## ライセンスと連絡

MIT ライセンスです。誰でも使えて、改変・再配布も自由です（[LICENSE](LICENSE)）。

このリポジトリは公開して置いておくだけで、Issue と Pull Request は受け付けていません。手を入れたいときは fork してください。
