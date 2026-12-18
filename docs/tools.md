# ツール

[← README](../README.md)

| 分類 | ツール |
|---|---|
| 接続 | `join_channel` `get_status` |
| 読む | `get_document_info` `get_selection` `read_my_design` `get_node_info` `get_nodes_info` `get_node_raw` `get_node_css` `find_nodes` `scan_text_nodes` `scan_nodes_by_types` `get_styles` `get_variables` `get_local_components` `get_instance_overrides` `get_annotations` `get_reactions` `export_node_as_image` `get_fonts` |
| 確かめる | `lint_design`（インスタンスにすべきフレーム・部品にすべき繰り返し・名前・Auto Layout・意味のない入れ子・変数に結び付いていない色・重なりなど） |
| 表示 | `set_current_page` `set_focus` `set_selections` `notify` |
| 作る | `create_frame` `create_rectangle` `create_ellipse` `create_shape` `create_text` `create_section` `create_page` `create_from_svg` `create_image` `clone_node` `group_nodes` `ungroup_node` `boolean_operation` `flatten_nodes` |
| 消す | `delete_node` `delete_multiple_nodes` |
| 見た目・配置 | `set_fill_color` `set_fills` `set_stroke_color` `set_effects` `set_corner_radius` `move_node` `resize_node` `set_parent` `rename_node` `set_image_fill` `set_node_properties` |
| テキスト | `set_text_content` `set_multiple_text_contents` `replace_text` `set_text_style` |
| Auto Layout | `set_auto_layout` `set_layout_mode` `set_padding` `set_axis_align` `set_layout_sizing` `set_item_spacing` |
| コンポーネント | `create_component` `combine_as_variants` `add_component_property` `create_component_instance` `set_instance_properties` `swap_component` `detach_instance` `reset_instance_overrides` `set_instance_overrides` |
| 変数・スタイル | `create_variable_collection` `create_variable` `set_variable_value` `bind_variable` `create_style` `apply_style` |
| 注釈・FigJam | `set_annotation` `set_multiple_annotations` `clear_annotations` `set_default_connector` `create_connections` |
| 何でも | `execute_code` `batch` |


## 作るときのふるまい

- ページ直下に `x` / `y` なしで作ったノードは、既存の内容の右に置きます（(0, 0) に重ねません）。
- `create_frame` は `fillColor` / `fills` を渡さなければ塗りなしで作ります。Auto Layout のフレームは、`width` / `height` を渡さなかった向きが中身に合わせて伸び縮みします（HUG）。
- `div` や `Frame 12` のような名前、名前なしで作ると、結果に `warnings` が付きます。`create_variable` も、値のないモードや `scopes` がないときに `warnings` を付けます。
- 既存のコンポーネントと同じ名前（`Button` に対する `Button / 保存` も含む）で `create_frame` すると、インスタンスを使うよう `warnings` が付きます。同じ名前のコンポーネントを作ったときも付きます。
- `bind_variable` で半透明の塗りを変数につなぐと、不透明度を保ちます（Figma はそのままだと 100% に戻します）。
- `lint_design` は、インスタンスにすべきフレーム（`should-be-instance`）と、同じ構造で繰り返しているフレーム（`repeated-structure`）を先に挙げます。部品にすると名前・色・Auto Layout の指摘もまとめて減るので、ここから直します。繰り返しは塗り・線・影・角丸のどれかがあるフレームだけを数え、文言と（Auto Layout なら）大きさの違いは同じ構造として扱います。
- `batch` の引数に `"$0.id"` のように書くと、前の操作の結果に置き換わります（`"$<番号>.<キー>"`。`"$2.linked.0.id"` のように深くたどれます）。

## 大きな結果

結果が 4 万文字を超えると、自動でファイル（OS の一時フォルダの `figma-mcp/out/`。macOS は `$TMPDIR`、Windows は `%TEMP%`）に書き、パス・構造の要約・先頭部分を返します。AI は `jq` などで必要な部分だけ読みます。`outputPath` を渡せば好きな場所に書けます。PNG/JPG の書き出しは 3.5MB までなら画像としてそのまま返ります（AI が見られる）。
