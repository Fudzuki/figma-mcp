// 本物の Figma で一通りのコマンドを試す（動作確認用）。
//
//   1. Figma デスクトップで新しい下書き（Drafts → New design file）を開く
//   2. Plugins → Development → Figma MCP を開く
//   3. npm run smoke
//
// 一時ページ「figma-mcp smoke test」を作ってその中だけで試し、最後にページごと消す（--keep で残す）。
// 結果は表で出し、1 つでも失敗すれば終了コード 1 を返す。

import { FigmaBridge, FigmaError } from "../src/server/bridge.ts";

const keep = process.argv.includes("--keep");
const channel = process.argv.find((a) => a.startsWith("--channel="))?.split("=")[1];
const bridge = new FigmaBridge({ name: "smoke" });
const PNG_2PX = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4zwAE/xkgFAAb8gP91pbyKwAAAABJRU5ErkJggg==";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const results: Array<{ name: string; ok: boolean; ms: number; detail?: string }> = [];

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function call(command: string, params: Record<string, unknown> = {}): Promise<Any> {
  return bridge.request(command, params, { timeoutMs: 60_000 });
}

async function step(name: string, fn: () => Promise<unknown>) {
  const started = Date.now();
  try {
    const detail = await fn();
    results.push({ name, ok: true, ms: Date.now() - started, detail: typeof detail === "string" ? detail : undefined });
    process.stdout.write(`✓ ${name}\n`);
  } catch (error) {
    const message = error instanceof FigmaError ? `${error.message} [${error.code}]` : error instanceof Error ? error.message : String(error);
    results.push({ name, ok: false, ms: Date.now() - started, detail: message });
    process.stdout.write(`✗ ${name}\n    ${message.split("\n").join("\n    ")}\n`);
  }
}

const ids: Record<string, string> = {};

async function main() {
  if (channel) await bridge.join(channel);
  const doc = await call("get_document_info");
  const originalPageId: string = doc.currentPage.id;
  console.log(`Figma「${doc.fileName}」（${bridge.channel}）で試します\n`);

  await step("ping / プラグインの版", async () => {
    const r = await call("ping");
    return `plugin ${r.meta.pluginVersion}, editor ${r.meta.editorType}, fileKey ${r.meta.fileKey ? "あり" : "なし"}`;
  });

  await step("create_page（一時ページ）", async () => {
    const page = await call("create_page", { name: "figma-mcp smoke test", switchTo: true });
    ids.page = page.id;
  });

  await step("create_frame + Auto Layout を読み返す", async () => {
    const frame = await call("create_frame", {
      name: "Card",
      x: 0,
      y: 0,
      width: 360,
      height: 200,
      fillColor: "#F4F6FA",
      cornerRadius: 16,
      layoutMode: "VERTICAL",
      paddingHorizontal: 24,
      paddingVertical: 20,
      itemSpacing: 12,
      layoutSizingVertical: "HUG",
    });
    ids.card = frame.id;
    const info = await call("get_node_info", { nodeId: frame.id });
    assert(info.layout?.mode === "VERTICAL", `layout.mode = ${info.layout?.mode}`);
    assert(info.layout.padding.left === 24 && info.layout.padding.top === 20, `padding = ${JSON.stringify(info.layout.padding)}`);
    assert(info.layout.itemSpacing === 12, `itemSpacing = ${info.layout.itemSpacing}`);
    assert(info.layout.sizingVertical === "HUG", `sizingVertical = ${info.layout.sizingVertical}`);
    assert(info.cornerRadius === 16, `cornerRadius = ${info.cornerRadius}`);
    assert(info.fills?.[0]?.color === "#F4F6FA", `fill = ${JSON.stringify(info.fills)}`);
  });

  await step("create_text（日本語は日本語フォント、FILL）", async () => {
    const title = await call("create_text", { text: "料金プラン", parentId: ids.card, fontSize: 24, fontWeight: 700, layoutSizingHorizontal: "FILL" });
    ids.title = title.id;
    const body = await call("create_text", { text: "Price: 1,000 yen / month", parentId: ids.card, fontSize: 14, color: "#333333" });
    ids.body = body.id;
    return `${title.fontName.family} ${title.fontName.style} / ${body.fontName.family} ${body.fontName.style}`;
  });

  await step("set_text_style（範囲）と部分スタイルの読み取り", async () => {
    await call("set_text_style", { nodeId: ids.body, start: 7, end: 12, fontWeight: 700, color: "#E53935" });
    const info = await call("get_node_info", { nodeId: ids.body });
    assert(info.text.segments?.length >= 2, `segments = ${JSON.stringify(info.text.segments)}`);
  });

  await step("replace_text（部分スタイルを保つ）", async () => {
    const r = await call("replace_text", { nodeId: ids.body, find: "1,000", replace: "2,500" });
    assert(r.replacements === 1, `replacements = ${r.replacements}`);
    const info = await call("get_node_info", { nodeId: ids.body });
    assert(info.text.characters === "Price: 2,500 yen / month", info.text.characters);
    const bold = info.text.segments?.find((s: Any) => s.characters.includes("2,500"));
    assert(bold && bold.fontWeight === 700, `置換部分のスタイル = ${JSON.stringify(bold)}`);
  });

  await step("set_text_content（フォント混在のテキスト）", async () => {
    const r = await call("set_text_content", { nodeId: ids.body, text: "月額 2,500 円" });
    assert(r.characters === "月額 2,500 円", r.characters);
  });

  await step("create_shape（ELLIPSE / STAR / LINE）", async () => {
    const e = await call("create_shape", { shape: "ELLIPSE", x: 400, y: 0, width: 80, height: 80, fillColor: "#4CAF50" });
    const s = await call("create_shape", { shape: "STAR", x: 500, y: 0, width: 80, height: 80, pointCount: 5, fillColor: "#FFC107" });
    const l = await call("create_shape", { shape: "LINE", x: 400, y: 100, length: 180, strokeColor: "#000000", strokeWeight: 2 });
    ids.ellipse = e.id;
    ids.star = s.id;
    ids.line = l.id;
  });

  await step("set_fills（グラデーション）/ set_effects / set_corner_radius（隅ごと）", async () => {
    const rect = await call("create_rectangle", { name: "Styled", x: 400, y: 140, width: 160, height: 100 });
    ids.rect = rect.id;
    await call("set_fills", { nodeId: rect.id, fills: [{ type: "GRADIENT_LINEAR", angle: 90, gradientStops: [{ color: "#2196F3" }, { color: "#9C27B0" }] }] });
    await call("set_effects", { nodeId: rect.id, effects: [{ type: "DROP_SHADOW", color: "#00000033", offset: { x: 0, y: 8 }, radius: 24 }] });
    await call("set_corner_radius", { nodeId: rect.id, topLeft: 24, topRight: 24, bottomRight: 0, bottomLeft: 0 });
    await call("set_stroke_color", { nodeId: rect.id, color: "#00000000", weight: 1 });
    const info = await call("get_node_info", { nodeId: rect.id });
    assert(info.fills[0].type === "GRADIENT_LINEAR", JSON.stringify(info.fills));
    assert(info.effects?.[0]?.radius === 24, JSON.stringify(info.effects));
    assert(info.cornerRadii?.topLeft === 24 && info.cornerRadii.bottomLeft === 0, JSON.stringify(info.cornerRadii));
    assert(info.strokes?.[0]?.opacity === 0, `透明の線 = ${JSON.stringify(info.strokes)}`);
  });

  await step("set_node_properties（任意のプロパティ）", async () => {
    const r = await call("set_node_properties", { nodeId: ids.rect, properties: { opacity: 0.8, rotation: 0, constraints: { horizontal: "STRETCH", vertical: "MIN" } } });
    assert(!r.errors, JSON.stringify(r.errors));
  });

  await step("clone / group / ungroup / boolean / flatten", async () => {
    const a = await call("create_rectangle", { x: 600, y: 140, width: 60, height: 60, fillColor: "#000" });
    const b = await call("clone_node", { nodeId: a.id, x: 630, y: 170 });
    const group = await call("group_nodes", { nodeIds: [a.id, b.id], name: "Pair" });
    const ungrouped = await call("ungroup_node", { nodeId: group.id });
    assert(ungrouped.children.length === 2, "ungroup");
    const union = await call("boolean_operation", { nodeIds: [a.id, b.id], operation: "UNION", name: "Union" });
    const flat = await call("flatten_nodes", { nodeIds: [union.id], name: "Flat" });
    ids.flat = flat.id;
  });

  await step("create_from_svg", async () => {
    const svg = '<svg width="24" height="24" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M12 2l3 7h7l-5.5 4 2 7-6.5-4.5L5.5 20l2-7L2 9h7z" fill="#FF9800"/></svg>';
    const icon = await call("create_from_svg", { svg, x: 700, y: 0, name: "Star icon", width: 48 });
    assert(icon.width === 48, `width = ${icon.width}`);
  });

  await step("create_image / set_image_fill", async () => {
    const image = await call("create_image", { image: { $base64: PNG_2PX }, x: 760, y: 0, width: 64 });
    assert(image.imageHash, "imageHash");
    await call("set_image_fill", { nodeId: ids.ellipse, image: { $base64: PNG_2PX }, scaleMode: "FILL" });
  });

  await step("コンポーネント: create_component / プロパティ / インスタンス", async () => {
    const button = await call("create_frame", { name: "Button", x: 0, y: 300, width: 120, height: 40, fillColor: "#1E88E5", cornerRadius: 8, layoutMode: "HORIZONTAL", padding: 10, primaryAxisAlignItems: "CENTER", counterAxisAlignItems: "CENTER" });
    await call("create_text", { text: "Label", parentId: button.id, color: "#FFFFFF", fontWeight: 600 });
    const component = await call("create_component", { nodeId: button.id, name: "Button" });
    ids.component = component.id;
    const texts = await call("find_nodes", { rootId: component.id, types: ["TEXT"] });
    const property = await call("add_component_property", { nodeId: component.id, name: "Label", type: "TEXT", targetNodeIds: [texts.nodes[0].id] });
    assert(property.property.startsWith("Label#") && property.defaultValue === "Label", JSON.stringify(property));
    const instance = await call("create_component_instance", { componentId: component.id, x: 0, y: 360, properties: { Label: "保存する" } });
    ids.instance = instance.id;
    const overrides = await call("get_instance_overrides", { instanceNodeId: instance.id });
    const label = Object.entries(overrides.componentProperties).find(([k]) => k.startsWith("Label"))?.[1] as Any;
    assert(label?.value === "保存する", JSON.stringify(overrides.componentProperties));
    await call("set_instance_properties", { nodeId: instance.id, properties: { Label: "送信" } });
  });

  await step("バリアント: combine_as_variants / variant 指定のインスタンス", async () => {
    const a = await call("create_component", { name: "State=Default", width: 80, height: 32, x: 200, y: 300 });
    const b = await call("create_component", { name: "State=Hover", width: 80, height: 32, x: 300, y: 300 });
    await call("set_fill_color", { nodeId: b.id, color: "#BBDEFB" });
    const set = await call("combine_as_variants", { nodeIds: [a.id, b.id], name: "Chip" });
    const variants = await call("get_node_info", { nodeId: set.id, depth: 1 });
    const [first, second] = variants.children as Any[];
    assert(first.x + first.width <= second.x || first.y + first.height <= second.y, `バリアントが重なっている: ${JSON.stringify(variants.children)}`);
    const hover = await call("create_component_instance", { componentId: set.id, variant: { State: "Hover" }, x: 200, y: 360 });
    assert(hover.mainComponentName === "State=Hover", hover.mainComponentName);
  });

  await step("変数: コレクション・変数・割り当て・モード別の値", async () => {
    // Free / Starter プランのファイルではモードは 1 つまで。そのときは Light だけで試す
    let modes = ["Light", "Dark"];
    let collection: Any;
    try {
      collection = await call("create_variable_collection", { name: "smoke tokens", modes });
    } catch (error) {
      if (!(error instanceof FigmaError && error.code === "PLAN_LIMIT")) throw error;
      modes = ["Light"];
      collection = await call("create_variable_collection", { name: "smoke tokens", modes });
    }
    ids.collection = collection.id;
    const values = modes.length > 1 ? { Light: "#1E88E5", Dark: "#90CAF9" } : { Light: "#1E88E5" };
    const variable = await call("create_variable", { collectionId: collection.id, name: "color/brand", type: "COLOR", values });
    await call("bind_variable", { nodeId: ids.card, field: "fills", variableId: variable.id });
    const spacing = await call("create_variable", { collectionId: collection.id, name: "space/md", type: "FLOAT", value: 16 });
    await call("bind_variable", { nodeId: ids.card, field: "itemSpacing", variableId: spacing.id });
    await call("set_variable_value", { variableId: "space/md", mode: modes[modes.length - 1], value: 20 });
    const info = await call("get_node_info", { nodeId: ids.card, depth: 0 });
    assert(info.fills[0].variable === "color/brand", JSON.stringify(info.fills));
    assert(info.boundVariables?.itemSpacing === "space/md", JSON.stringify(info.boundVariables));
    const vars = await call("get_variables", { collection: "smoke tokens" });
    assert(vars.collections[0].variables.length === 2, "variables");
    return modes.length > 1 ? undefined : "モードは 1 つまでのプランなので Light だけで確認";
  });

  await step("スタイル: create_style / apply_style / get_styles", async () => {
    const style = await call("create_style", { type: "PAINT", name: "smoke/brand", color: "#43A047" });
    await call("apply_style", { nodeId: ids.star, target: "fill", styleId: style.id });
    const info = await call("get_node_info", { nodeId: ids.star });
    assert(info.fillStyle === "smoke/brand", `fillStyle = ${info.fillStyle}`);
    const text = await call("create_style", { type: "TEXT", name: "smoke/heading", fontFamily: "Inter", fontWeight: 700, fontSize: 28, lineHeight: "130%" });
    ids.paintStyle = style.id;
    ids.textStyle = text.id;
  });

  await step("注釈: 追加しても既存を消さない", async () => {
    await call("set_annotation", { nodeId: ids.card, labelMarkdown: "**一つ目**" });
    await call("set_annotation", { nodeId: ids.card, labelMarkdown: "二つ目", properties: [{ type: "width" }] });
    const r = await call("get_annotations", { nodeId: ids.card });
    const count = r.annotatedNodes.find((n: Any) => n.nodeId === ids.card)?.annotations.length;
    assert(count === 2, `annotations = ${count}`);
  });

  await step("探す: find_nodes / scan_text_nodes / scan_nodes_by_types", async () => {
    const found = await call("find_nodes", { name: "Card" });
    assert(found.nodes.some((n: Any) => n.id === ids.card), "find by name");
    const byText = await call("find_nodes", { text: "/月額/" });
    assert(byText.nodes.some((n: Any) => n.id === ids.body), "find by text");
    const texts = await call("scan_text_nodes", { nodeId: ids.card });
    assert(texts.count >= 2, `texts = ${texts.count}`);
    const frames = await call("scan_nodes_by_types", { nodeId: ids.page, types: ["COMPONENT", "INSTANCE"] });
    assert(frames.count >= 3, `components+instances = ${frames.count}`);
  });

  await step("get_node_raw（fields で絞る）/ get_node_css", async () => {
    const raw = await call("get_node_raw", { nodeId: ids.card, depth: 1, fields: ["paddingLeft", "itemSpacing", "cornerRadius"] });
    assert(raw.paddingLeft === 24, `raw.paddingLeft = ${raw.paddingLeft}`);
    const css = await call("get_node_css", { nodeId: ids.card });
    assert(css.css && Object.keys(css.css).length > 0, JSON.stringify(css));
  });

  await step("export_node_as_image（PNG / SVG / PDF）", async () => {
    const png = await call("export_node_as_image", { nodeId: ids.card, scale: 2 });
    assert(png.bytes?.$base64?.length > 100, "png bytes");
    const svg = await call("export_node_as_image", { nodeId: ids.card, format: "SVG" });
    assert(String(svg.svg).includes("<svg"), "svg");
    const pdf = await call("export_node_as_image", { nodeId: ids.card, format: "PDF" });
    assert(pdf.bytes?.$base64?.length > 100, "pdf bytes");
    return `PNG ${png.byteLength} bytes`;
  });

  await step("execute_code（式・文・console・helpers.run）", async () => {
    const expr = await call("execute_code", { code: "figma.currentPage.name" });
    assert(expr.result === "figma-mcp smoke test", expr.result);
    const body = await call("execute_code", { code: "console.log('hi'); const r = await helpers.run('get_document_info', {}); return r.currentPage.childCount" });
    assert(typeof body.result === "number" && body.logs[0] === "hi", JSON.stringify(body));
  });

  await step("batch（1 往復で複数）", async () => {
    const r = await call("batch", {
      operations: [
        { command: "create_text", params: { text: "batch 1", x: 0, y: 460 } },
        { command: "create_text", params: { text: "batch 2", x: 120, y: 460 } },
        { command: "rename_node", params: { nodeId: ids.rect, name: "Styled (renamed)" } },
        { command: "create_frame", params: { name: "batch 行", x: 240, y: 460, layoutMode: "HORIZONTAL", itemSpacing: 8 } },
        { command: "create_text", params: { text: "参照で入れた子", parentId: "$3.id" } },
      ],
    });
    assert(r.ok && r.completed === 5 && r.results[4].result.parentId === r.results[3].result.id, JSON.stringify(r));
  });

  await step("lint_design（検収）", async () => {
    const r = await call("lint_design", { nodeId: ids.card });
    assert(typeof r.checked === "number" && r.checked > 0 && typeof r.summary === "object", JSON.stringify(r));
  });

  await step("set_focus / set_selections / get_selection", async () => {
    await call("set_focus", { nodeId: ids.card });
    await call("set_selections", { nodeIds: [ids.card, ids.rect] });
    const selection = await call("get_selection");
    assert(selection.selectionCount === 2, `selection = ${selection.selectionCount}`);
  });

  await step("一覧系: get_local_components / get_styles / get_fonts / get_reactions", async () => {
    const components = await call("get_local_components", { name: "Button" });
    assert(components.components.some((c: Any) => c.id === ids.component), "component listed");
    const styles = await call("get_styles");
    assert(styles.colors.some((s: Any) => s.name === "smoke/brand"), "paint style listed");
    const fonts = await call("get_fonts", { query: "Inter" });
    assert(fonts.families.length > 0, "fonts");
    await call("get_reactions", { nodeIds: [ids.card] });
  });

  await step("エラー: 存在しないノード・知らないコマンド", async () => {
    try {
      await call("get_node_info", { nodeId: "999999:1" });
      throw new Error("エラーになりませんでした");
    } catch (error) {
      assert(error instanceof FigmaError && error.code === "NOT_FOUND", String(error));
    }
    try {
      await call("make_coffee");
      throw new Error("エラーになりませんでした");
    } catch (error) {
      assert(error instanceof FigmaError && error.code === "UNKNOWN_COMMAND", String(error));
    }
  });

  await step("delete_node / delete_multiple_nodes", async () => {
    await call("delete_node", { nodeId: ids.line });
    const r = await call("delete_multiple_nodes", { nodeIds: [ids.flat, "999999:1"] });
    assert(r.nodesDeleted === 1 && r.nodesFailed === 1, JSON.stringify(r));
  });

  if (!keep) {
    await step("後片付け（一時ページ・変数・スタイルを消す）", async () => {
      await call("set_current_page", { pageId: originalPageId });
      await call("execute_code", {
        code: `const page = await figma.getNodeByIdAsync(args.page);
if (page) page.remove();
const collection = await figma.variables.getVariableCollectionByIdAsync(args.collection);
if (collection) collection.remove();
for (const id of [args.paintStyle, args.textStyle]) { const s = await figma.getStyleByIdAsync(id); if (s) s.remove(); }
return true;`,
        args: { page: ids.page, collection: ids.collection, paintStyle: ids.paintStyle, textStyle: ids.textStyle },
      });
    });
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} 成功${failed.length ? `、失敗 ${failed.length}` : ""}`);
  for (const r of results) if (r.ok && r.detail) console.log(`  ${r.name}: ${r.detail}`);
  if (failed.length) {
    console.log("\n失敗したもの:");
    for (const r of failed) console.log(`  ✗ ${r.name}\n      ${r.detail}`);
  }
  bridge.close();
  process.exit(failed.length ? 1 : 0);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  bridge.close();
  process.exit(1);
});
