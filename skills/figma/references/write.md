# デザインを作るときの決まりごと

SKILL.md の「デザインを作る」の詳しい版。名前の付け方、画面の分け方、コンポーネント・変数の作り方、execute_code で作るときの注意をまとめる。

## 名前の付け方

- Figma が付ける名前（`Frame 201` `Group 5` `Rectangle 3`）を残さない。共有ファイルでいちばん混乱のもとになる。
- 役割を先に書き、種類や状態は区切って後ろに付ける。
- コンポーネントはスラッシュで区切る（`Button / Primary`、`Icon / Search`、`Field / Text`）。Figma はスラッシュをアセットパネルの階層に使う。
- テキストレイヤーは名前を付けず、中身の文言に任せる。同じ文言が複数あって区別したいときだけ名前を付ける。
- `Item 1` `Item 2` のような連番より、`Item / 案件名` のように中身で区別する。連番は最上位の画面や章だけにする。
- `.` や `_` で始まる名前は、公開ライブラリで非表示の扱いになることがあるので、意図がなければ使わない。
- 言語は既存のファイルに合わせる。画面名・領域名は日本語でよいが、コンポーネント名は英語のスラッシュ区切りにするとコードの props と対応させやすい。

### HTML から起こすときの対応表

タグ名はレイヤー名にしない。タグは部品の種類を表すだけで、デザイナーが知りたいのは「画面のどこか」。

| HTML / 元の名前 | Figma での名前 | 補足 |
|---|---|---|
| `header` | `ヘッダー` / `Header` | 画面上部の共通の領域 |
| `nav` | `ナビゲーション` / `Nav` | 全体用と部分用は `Nav / Global` のように分ける |
| `main` | `メイン` / `Main` | `Content` でもよい |
| `aside` | 役割で: `サイドバー` / `フィールドパレット` / `インスペクタ` | `aside: …` のような接頭辞は付けない |
| `footer` | `フッター` / `Footer` | |
| `section` | 中身の役割で: `案件サマリー` / `Hero` | `Section` のような一般名は避ける |
| `div`（配置用） | 中身の役割で: `ヘッダー行`、`フィールド一覧`、`ボタン群` | 余白のためだけならフレームを作らず、Auto Layout の余白で表す |
| `h1` `h2` | テキスト（名前は文言） | まとまりを作るなら `見出し`。`h1: 案件管理` のような接頭辞は付けない |
| `p` / `span` | テキスト（名前は文言） | ラベルと値の組なら、親を `項目 / 顧客名` のようにする |
| `a` | リンクなら `Link / 文言`、ナビの項目なら `Nav Item / 文言` | |
| `button` | `Button / Primary` のインスタンス | 文言は子のテキストで表す |
| `input` `select` `textarea` | `Field / Text`、`Field / Select`、`Field / Textarea` | ラベル込みなら親を `項目 / ラベル名` |
| `ul` `li` | 中身で: `ステージ一覧` / `ステージ項目` | `リスト` `リスト項目` は避ける |
| `table` `tr` `td` | `テーブル` / `行` / `セル` | 見出しの行は `ヘッダー行` と区別する |
| `tablist` `tab` | `Tabs` / `Tab / 一般` | コンポーネントにして、Active / Default をバリアントにする |
| `icon` | `Icon / 名前` のインスタンス | 使う部品の中に置く。`icon` を平たく並べない |
| `img` | `Image / 説明` | |
| `svg` | `Icon / …` か `Illustration / …` | |
| 絶対配置のバッジ・ツールチップ | `Badge / 通知数` など | 親の Auto Layout の中に `layoutPositioning: "ABSOLUTE"` で置く |

## 画面の分け方

作る前に、デザイナーが画面を指差して言う単位で領域を書き出す。DOM の階層は写さない。

```
フォーム /apps/:id/settings        ← 最上位フレーム（1440×900）
├─ グローバルナビ
├─ アプリヘッダー                   ← タイトル・お気に入り・設定ボタン
├─ 設定タブ                         ← Tabs（インスタンス）
└─ 編集エリア                       ← 横 3 列の Auto Layout
   ├─ フィールドパレット             ← 左: 基本 / 選択 / 高度
   ├─ フォームキャンバス             ← 中央: 実際のフォーム
   └─ インスペクタ                   ← 右: 選択中のフィールドの設定
```

各領域の中も同じ考え方で分ける（`フィールドパレット` の中は `グループ / 基本`、`グループ / 選択` …）。

### 直す前と後

```
直す前（HTML を写しただけ）           直した後
フォーム /apps/:id/settings           フォーム /apps/:id/settings
└─ div                                ├─ グローバルナビ
   └─ main                            ├─ アプリヘッダー
      ├─ aside: フィールドの…         │  ├─ アプリアイコン
      ├─ div                          │  ├─ 案件管理（テキスト）
      ├─ button: 保存                 │  └─ アクション群
      ├─ icon                         │     ├─ Icon Button / 設定
      ├─ icon                         │     └─ Button / Primary
      ├─ tablist                      ├─ 設定タブ
      ├─ h1: 案件管理                 └─ 編集エリア
      ├─ span                            ├─ フィールドパレット
      └─ header  ← 上にあるべきものが下に   ├─ フォームキャンバス
                                         └─ インスペクタ
```

直した点: 上から画面を読む順に並ぶ。余計な `div` と `main` を外して `編集エリア` にまとめた。アイコンは所属する部品の中に入り、コンポーネントのインスタンスになった。

### ページ・最上位フレーム・セクション

- ページ: 既存が `01 公開ページ`、`02 認証` のような連番＋日本語ならそろえる。新しいファイルなら `Cover` `Design` `Components` `Archive` のように、画面と部品を分ける。
- 最上位フレーム（画面）: `画面名` か `画面名 / 状態`。幅が複数なら `ホーム / Desktop`、`ホーム / Mobile`。URL を名前に使う運用が既存にあればそれに合わせる。
- セクション（`create_section`）: 画面を章ごとに束ねる。フレームやグループの中には入れられない。
- コンポーネントは画面と別のページ（`Components`）に置く。

## コンポーネント

| 状況 | どうするか |
|---|---|
| 既存のファイルに同じ部品がある | 作らずに `create_component_instance` で使う。少し違うなら `variant` / `properties` で寄せる |
| 同じ見た目を 2 回作ろうとしている | コンポーネントにする |
| 状態違い（Default / Hover / Disabled、Active / Inactive）がある | 1 つのコンポーネントセットのバリアントにまとめる |
| その画面にしか出ない一点もの | 無理に部品にしない。Auto Layout と名前の決まりは守る |
| アイコン | `Icon / 名前` のコンポーネントにし、使う側はインスタンスを置く |

作る順番:

1. 同じ名前・同じ用途のコンポーネントがないか `get_local_components` で調べる。画面を作ったあとは `lint_design` の `repeated-structure` で、部品にし忘れた繰り返しを見つけられる。
2. Auto Layout の `create_frame` で形を作る。高さや左右の余白は固定値ではなく `padding` で表す。
3. 色・余白・角丸を変数に結び付ける。
4. `create_component`（`nodeId` にそのフレーム）でコンポーネントにする。
5. バリアントにするなら、各コンポーネントの名前を `Size=Large, State=Hover` の形にして `combine_as_variants` でまとめる。重なったバリアントは格子に並べ直される（最後のプロパティが列）。
6. `add_component_property` でプロパティを足す。文言は `TEXT`、表示の切り替えは `BOOLEAN`、中のアイコンの差し替えは `INSTANCE_SWAP`。バリアントの中のレイヤーは全バリアント分を `targetNodeIds` に入れる。返る `property`（`Label#12:0` のような名前）は推測せずそのまま使う。
7. `description` に用途と使い方を書く（コンポーネントとセットにだけ付けられる）。

バリアントの決まり:

- プロパティ名と値をコードの props に対応させる（`variant="primary"` `size="md"` → `Variant=Primary, Size=Medium`）。
- 状態は真偽値より `State=Default|Hover|Disabled` のような列挙にする（あとで増やしやすい）。
- 色やテーマごとにバリアントを増やさない。テーマは変数のモードで切り替える。

## 変数とスタイル

新しく作る前に `get_variables` / `get_styles` で、同じ値・同じ用途のものがないか調べる。一度しか使わない変数は雑音になる。

```
Primitives（元の値）   color/blue/500 = #0b5cff
   ↓ 参照（{alias: "color/blue/500"}）
Tokens（意味）         color/bg/primary  （モード: Light / Dark）
```

- コレクションは用途で分ける。元の値の `Primitives` と、意味を持たせた `Tokens`（`Theme`）に分けることが多い。
- モードは `Light` / `Dark` のように意味のある名前にする（`theme1` は避ける）。`create_variable` の `values` で全モードの値を入れる（入れ忘れると `warnings` が付く）。
- 意味の側は元の値をコピーせず、`{alias: "…"}` で参照する。
- 名前は `color/bg/primary` のように階層で付け、コードのトークン名と同じ構造にする。
- `scopes` で使える場所を絞る（背景色なら `["FRAME_FILL","SHAPE_FILL"]`、文字色なら `["TEXT_FILL"]`、間隔なら `["GAP"]`）。省くとすべてのプロパティの候補に出て、選ぶ画面が荒れる。
- 用途が分かりにくい変数には `description` を書く。
- 変数がない新しいファイルでは、背景・文字・線・プライマリくらいの最小の組から作るとユーザーに伝える。ベタ書きで進めたなら報告に書く。
- テキストスタイルは `Heading / L`、`Body / M` のように階層ごとに作り、テキストには個別のフォント指定ではなくスタイルを当てる。影は `Shadow / Card` のように用途でエフェクトスタイルにする。

## execute_code で作るときの注意

専用のツールはここに挙げたことの多くを内部で済ませているが、`execute_code` で Plugin API を直接書くときは自分で守る。

- `layoutSizingHorizontal` / `Vertical` の `FILL` は Auto Layout の親に `appendChild` した後でないと設定できない。`HUG` は Auto Layout のフレームかテキストだけ。
- `resize()` は大きさの決め方を `FIXED` に戻す。`resize()` を先に呼び、`layoutSizing*` は後で設定する。
- `layoutSizing*` は `FIXED` / `HUG` / `FILL`、`primaryAxisSizingMode` / `counterAxisSizingMode` は `FIXED` / `AUTO`。混ぜるとエラーになる。
- テキストを触る前に、そのノードが使っている全フォントを読み込む（`await helpers.loadTextNodeFonts(node)`、新しいフォントは `await helpers.loadFont(await helpers.resolveFont(family, style, weight))`）。`"SemiBold"` と `"Semi Bold"` はフォントによって違うので、名前を推測せず `resolveFont` に任せる。
- 色は 0〜1（`{r: 1, g: 0, b: 0}`）。塗りの色に `a` は入れず、透明度は塗りの `opacity` に書く。`helpers.solidPaint("#RRGGBB")` を使うと楽。
- `fills` / `strokes` は読み取り専用の配列。複製して書き換え、代入し直す。
- `figma.variables.setBoundVariableForPaint(paint, "color", variable)` は新しい塗りを返す。返り値を `fills` に代入し直す。代入すると Figma が塗りの不透明度を 1 に戻すので、半透明なら `{...bound, opacity}` でもう一度代入する（同じ変数につないだままなら不透明度は保たれる）。透明度込みの変数を別に作らない。
- `addComponentProperty` は `"Label#12:0"` のような名前を返す。自分で組み立てずに返り値を使う。
- ページ直下に作ったノードは (0, 0) に置かれ、既存の内容と重なる。ページの子の右端を調べてずらす。
- ページの切り替えは `await figma.setCurrentPageAsync(page)`。すべての Promise を `await` する。
- 作ったノード・変えたノードの ID を `return` する。呼び出しをまたいで状態は残らない。
- エラーが出たら、作りかけのノードが残っていないか確かめてから直す。全体を作り直さず、壊れた部分だけ直す。
- `execute_code` は既定で 120 秒で止まる。重い処理は `timeoutMs`（CLI なら `--timeout`）で延ばすか、ページや画面ごとに分けて呼ぶ。
