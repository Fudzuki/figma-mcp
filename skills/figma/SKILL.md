---
name: figma
description: Figma デスクトップで開いているファイルを figma-mcp（このプラグインの MCP ツール）で直接読み書きする。「Figma を見て」「Figma のこのフレームを実装して」「選択しているところを読んで」「Figma のテキストを書き換えて」「Figma にフレーム／コンポーネントを作って」「HTML や画面仕様を Figma に起こして」「Figma の色・余白・トークンを調べて」「デザインと実装の差分を見て」など、Figma の中身を読む・変える依頼が来たら使う。ユーザーが 8 文字前後の英小文字だけを送ってきた場合（例: `opafmfau`）は Figma プラグインのチャンネル名なので join_channel に渡す。Figma の共有 URL から読むだけなら公式の Figma MCP でもよいが、選択中のノードを読む・Figma 側を書き換える・何でも実行する場合はこちら。
---

# figma-mcp

Figma デスクトップで開いているファイルを、AI ツール（MCP クライアント）から直接読み書きする。経路は次のとおり。

```
AI ツール ─stdio─ MCP サーバー ─ws─ 中継サーバー 127.0.0.1:3055 ─ws─ Figma プラグイン「Figma MCP」─ Plugin API
            (dist/server.js)       (自動で起動・常駐)                  （ユーザーが Figma で開く）
```

ツール名の前に付く名前はクライアントと入れ方で変わる（Claude Code で `install.sh` / `install.ps1` から入れたなら `mcp__figma-mcp__<tool>`、Claude Code のプラグインとして入れたなら `mcp__plugin_figma-mcp_figma__<tool>`）。この文書ではツール名だけを書く。

## 繋ぐ

ユーザーが 8 文字前後の英小文字だけを送ってきたら（例: `opafmfau`）、それはプラグイン画面のチャンネル名。そのまま `join_channel` に渡し、繋がったら依頼の作業に進む（下の 1 からやり直さなくてよい）。それ以外は次の順で繋ぐ。

1. まず `get_document_info` を呼ぶ。開いているプラグインが 1 つなら自動で繋がる（結果の先頭に接続先が出る）。
2. 「Figma MCP プラグインがありません」と返ったら、ユーザーに Figma で **プラグイン → 開発 → Figma MCP**（英語表示では Plugins → Development → Figma MCP）を開いてもらう。初めての人は先に **マニフェストからプラグインをインポート…**（Import plugin from manifest…）でこのリポジトリの `figma-plugin/manifest.json` を読み込む（README の「セットアップ」）。
3. 「プラグインが n 個開いています」と返ったら、依頼に出てきたファイル名が一覧の 1 件とだけ一致するときに限り、そのチャンネルに `join_channel` する。それ以外（依頼にファイル名が無い、「〜 copy」のように紛らわしい）は一覧を見せてユーザーに選んでもらう。推測しない。
4. 「プラグインの版が合いません」と返ったら、ユーザーに Figma でプラグインを閉じて開き直してもらう。

## 読む（実装に使う）

| 目的 | ツール |
|---|---|
| ファイル・ページ・選択の概要 | `get_document_info` / `get_selection` |
| 選択しているところを丸ごと | `read_my_design`（`depth` で絞る） |
| 実装に必要な値（余白・間隔・角丸・影・文字・変数・コンポーネント） | `get_node_info` |
| 何も落とさない生データ（REST API と同じ形） | `get_node_raw`（`fields` / `depth` で絞る） |
| Dev Mode の CSS | `get_node_css` |
| 名前・テキスト・種類で探す | `find_nodes` |
| 見た目を確認する | `export_node_as_image`（PNG は画像として見える。`scale` で調整） |
| デザイントークン | `get_variables` / `get_styles` |
| コンポーネント | `get_local_components` / `get_instance_overrides` |

- いきなり大きなフレームを `depth` なしで読まない。実装・差分確認での読み方の順番は「実装する・差分を見る」にある。
- 結果が大きいと自動でファイルに書かれ、パスと構造の要約が返る。`jq` で必要な部分だけ読む（例: `jq '.children[] | {id,name,type,layout}' <path>`）。`jq` がなければ `node -e` で読む（Windows でも動く）。
- `get_node_info` の値は既定値を省いている（`visible: false` や `opacity` は既定と違うときだけ出る）。`fills[].variable` / `fillStyle` / `text.textStyle` / `boundVariables` に変数名・スタイル名が入る。実装ではそれをプロジェクトのトークンに対応させる。
- 文字の一部だけ太字・色違いのときは `text.segments` に範囲ごとのスタイルが入る。

## 書き換える

- 書き換えはユーザーのファイルに即座に反映される。1 回のツール呼び出しが Figma の取り消し（macOS は Cmd+Z、Windows は Ctrl+Z）1 回分になる。
- **削除・一括置換・大量の変更の前に、対象を `set_focus` / `set_selections` で見せて了承を取る。**
- `set_selections` は最初のノードのページに切り替え、そのページのものだけを選ぶ（別ページの ID は `skippedOtherPageIds` で返る）。対象が複数のページにあるときは、確認文にページ名つきの全件の一覧を書き、`set_selections` は最初のページで 1 回だけ使う。了承はその一覧に対して 1 回取る（ほかのページも見たいと言われたら、そのページで `set_selections` する）。置換と削除のように種類の違う一括操作は、種類ごとに了承を取る。
- 作る: `create_frame`（Auto Layout も同時に指定できる。画面や部品を作るときは下の「デザインを作る」に従う）/ `create_text` / `create_shape` / `create_image`（ローカルファイル・URL）/ `create_from_svg` / `create_component_instance`（`variant` / `properties` 指定可）/ `clone_node`
- 変える: `set_fills` / `set_stroke_color` / `set_effects` / `set_corner_radius` / `set_auto_layout` / `set_layout_sizing` / `set_text_style` / `set_node_properties`（任意のプロパティをまとめて）/ `set_instance_properties` / `bind_variable` / `apply_style`
- テキスト: 全体を置き換えるなら `set_text_content`、一部だけ（太字や色を保って）なら `replace_text`。`replace_text` で入れた文字は、一致した部分の最後の文字のスタイルを引き継ぐ。
- 一括の置換・削除は次の順で行う。コンテナやページに `replace_text` をまとめてかけると、外すべき箇所も巻き込む。
  1. `find_nodes` で候補を出す（全ページなら `allPages: true`）。テキストは `characters` も返る。`name` は部分一致なので、前方一致は `"/^old\\//"` のように正規表現で書く。
  2. 外すものを決める。置換なら、既に置換後の形になっている箇所（例: 「税込」→「（税込）」で、もう「（税込）」のもの）と、部分一致で意味が変わる箇所（例: 「税込価格」）。これらは外したうえで、確認文に外したものと理由を書く。ここに当てはまらず、外すか判断がつかないものだけユーザーに聞く。
  3. 残りを見せて了承を取る。
  4. 1 回で実行する。置換はノードごとの `replace_text`（`nodeId` 指定）を `batch` にまとめ、削除は `delete_multiple_nodes` で。
- 色は `"#RRGGBB"` / `"#RRGGBBAA"` / `{r,g,b,a}` のどれでもよい。
- 複数の操作は `batch` にまとめると 1 往復・取り消し 1 回で済む。前の操作の結果は `"$0.id"`（0 番目の操作で作ったノードの ID）や `"$2.linked.0.id"` のように参照できる。
- プラグインが「読み取り専用」になっていると書き換えは `READ_ONLY` で失敗する。ユーザーにプラグイン画面で外してもらう。失敗した操作は何も変えていない（`batch` は各操作の結果に `READ_ONLY` が入り、既定の `stopOnError: true` なら最初の操作で止まる）ので、外してもらったら同じ呼び出しを送り直す。

## デザインを作る

作った画面はあとでデザイナーが開いて直す。見た目が合うだけでなく、レイヤーパネルを見て何がどこにあるか分かる構造で作る。名前の付け方の対応表、コンポーネント・変数の作り方、execute_code で作るときの注意は [references/write.md](references/write.md) にある。

1. 作る前に既存のファイルを読む。ページと最上位フレームの名前の付け方（連番か、日本語か英語か）、`get_local_components`（あるものは作らずにインスタンスを使う）、`get_variables` / `get_styles`。こちらの好みではなく既存の流儀に合わせる。
2. 画面を見た目の領域（ヘッダー、サイドバー、メインなど）に分ける。HTML から起こすときも、タグの階層は写さない。
3. 足りない変数・スタイル・コンポーネントを先に作る（基礎 → 部品 → 画面の順）。
4. 最上位フレームの骨組みを作り、領域ごとに `batch` で中身を埋める。領域ごとに分けておけば、失敗しても取り消しやすい。
5. `lint_design`（対象のフレームの ID を渡す）と `export_node_as_image` で確かめて直す。先頭に出る `should-be-instance`（インスタンスにすべきフレーム）と `repeated-structure`（部品にすべき繰り返し）から直す。部品にすると名前・色・Auto Layout の指摘もまとめて減る。変数にしなかった色など、残した例外は報告に書く。

守ること:

- 名前は役割で付ける（`ヘッダー`、`保存ボタン`、`Button / Primary`）。`div` `span` `Frame 12` `aside: …` のような名前で作ると結果に `warnings` が付くので、付け直す。テキストは名前を省けば中身の文言が名前になる。
- 並び・間隔・余白のある箱は `create_frame` の `layoutMode` で Auto Layout にし、子を `x` / `y` で並べない。`x` / `y` はページ直下の最上位フレームにだけ使う（省くと既存の内容の右に置かれる）。Auto Layout のフレームは、`width` / `height` を渡さなかった向きが中身に合わせて伸び縮みする。
- 余白や配置のためだけの入れ子を作らない。グループではなくフレームを使う。
- レイヤーの並びを画面で読む順（ヘッダー → 本文 → フッター）にそろえる。
- 2 回以上出る部品はコンポーネントにする。既存のコンポーネントと同じ名前で `create_frame` すると `warnings` が付くので、`create_component_instance` で置き直す。状態違い（Default / Hover / Disabled）は別のフレームを並べず、`Size=Large, State=Hover` のような名前のコンポーネントを `combine_as_variants` でバリアントにまとめる。差し替える文言・表示の切り替え・中のアイコンは `add_component_property` でプロパティにする。
- 色・余白・角丸は `bind_variable`、文字は `apply_style`（`target: "text"`）で変数・スタイルに結び付け、16 進数をベタ書きしない。`create_frame` は `fillColor` を渡さなければ塗りなしで作る。
- 日本語は日本語のフォントで表示する。既存のテキストスタイルがあればそれを当てる。`fontFamily` を省くと、日本語を含むテキストには日本語のフォントが選ばれる。
- 親の横幅に合わせる文章は `layoutSizingHorizontal: "FILL"` にする（高さは自動で伸びる）。FILL は Auto Layout の親に入れた子にだけ指定できる。

## 何でもやる: execute_code

専用ツールがない操作（プロトタイプの遷移、プラグインデータ、条件つきの一括変更、複雑な検索など）は `execute_code` で Plugin API を直接書く。

```js
// 式ならそのまま値が返る
figma.currentPage.selection.map(n => ({ id: n.id, name: n.name }))
```

```js
// 文なら return で返す。args で値を渡せる（例: 12px 未満の文字を 12px にそろえる）
const frame = await figma.getNodeByIdAsync(args.id);
const texts = frame.findAllWithCriteria({ types: ["TEXT"] });
let changed = 0;
for (const t of texts) {
  if (t.fontSize === figma.mixed || t.fontSize >= 12) continue;
  await helpers.loadTextNodeFonts(t);      // テキストを触る前にフォントを読む
  t.fontSize = 12;
  changed++;
}
return changed;
```

- `t.characters = …` と代入すると、一部だけ太字・色違いのスタイルが消える。文字の置き換えは `execute_code` ではなく `replace_text` を使う。

- 使えるもの: `figma`、`args`、`console.log`（結果に返る）、`helpers`（`getNode` / `serialize(node, {depth})` / `nodePath` / `parseColor` / `solidPaint` / `normalizePaints` / `loadFont` / `loadTextNodeFonts` / `resolveFont` / `run(command, params)` など）。
- ノードを返すと `{id, name, type, x, y, width, height}` に縮めて返る。
- `documentAccess: dynamic-page` なので、ID で取るときは `figma.getNodeByIdAsync`、別ページの中身を探すときは先に `await page.loadAsync()`。
- 既定のタイムアウトは 120 秒（`timeoutMs` で変更）。同期の無限ループは止められないので書かない。

## 実装する・差分を見る

1. `get_node_info`（`depth: 1`）で読む。子の値（テキスト・`segments`・`mainComponent` など）はここで全部入り、孫から下は `childCount` だけになる。
2. 実装に要る子のうち `childCount` があるもの（中にさらに要素があるもの）だけを `get_nodes_info`（`nodeIds` に子の ID）で読む。`INSTANCE` は既存のコンポーネントに置き換えるので中まで読まなくてよい。1 の結果で値がそろっていれば 2 は飛ばす。結果が大きくてファイルに書かれたら `jq` で絞る。
3. `export_node_as_image` で見た目を確かめる。実装と差分確認では毎回行う。
4. 値をプロジェクトに写す。
   - 色・角丸・影・文字: `fills[].variable` / `fillStyle` / `strokeStyle` / `effectStyle` / `text.textStyle` / `boundVariables` の名前を手がかりに、tailwind.config や CSS 変数を grep して対応するトークンを探す（例: 変数 `color/bg/inverse` → `bg-inverse` / `--color-bg-inverse`）。Figma の生の値をそのまま書かない。対応するトークンが無ければフレームワーク標準のスケール、それも合わなければ任意値にして、報告に挙げる。
   - インスタンス（`INSTANCE`）: `mainComponent.name`（バリアントなら `mainComponent.set.name`）で既存のコンポーネントを探し、`componentProperties` を props に写す。そのコンポーネントの props の定義を読み、Figma のプロパティ名（`label#12:0` の `#` 以降は ID なので外す）を prop 名や children に対応させる。
   - 一部だけスタイルが違う文字: `text.segments` の各範囲（`start` / `end` / `characters` とフォント・`fills` がそろって入る）を、意味の単位で `<span>` などに分ける。
   - データごとに変わる値（商品名・価格・画像など）は props にし、Figma のダミーテキスト・ダミー画像を埋め込まない。どのデータでも同じ文言（ボタンのラベルなど）は固定でよい。
5. 差分を見るときは、実装側は対象のファイルに加えて、トークンの定義と、使っているコンポーネント（variant の定義）も読む。「項目 / Figma / 実装」の表で差分のある項目を先に並べ、一致した主な項目は短く添える。どちらに合わせるかはユーザーに聞き、Figma もコードも勝手に変えない。

`get_node_info` の主なキー: `width` / `height`、`layout`（`mode` / `padding: {top, right, bottom, left}` / `itemSpacing` / `primaryAxisAlignItems` / `counterAxisAlignItems`）、`fills`、`cornerRadius`（角ごとに違えば `cornerRadii`）、`effects`、`text`（`characters` / `fontSize` / `lineHeight` / `fontWeight` / `segments`）、`mainComponent`、`componentProperties`、`children`。

## うまくいかないとき

| 症状 | 対処 |
|---|---|
| Figma MCP プラグインがない | Figma で プラグイン → 開発 → Figma MCP を開いてもらう |
| 別の中継サーバーが動いている | 別の中継サーバーが 3055 を使っている。macOS・Linux なら `lsof -tiTCP:3055 -sTCP:LISTEN \| xargs kill`、Windows なら PowerShell で `Stop-Process -Id (Get-NetTCPConnection -LocalPort 3055 -State Listen).OwningProcess` を提案する |
| タイムアウト | プラグインが閉じた／重い処理で止まっている。`get_status` で確認し、`depth` や範囲を絞る |
| フォントがない | `get_fonts` で使えるフォントを探し、`fontFamily` を指定し直す |
| MCP ツールが見えない | ツールの一覧を `figma` で探す（Claude Code なら `ToolSearch`）。なければ CLI（`node <clone した場所>/dist/cli.js <command> '<json>'`）で同じコマンドを送れる |
