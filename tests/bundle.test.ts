// ビルドした figma-plugin/code.js を偽 Figma の上で動かし、コマンドを一通り流す。

import { beforeAll, beforeEach, describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { loadPlugin, type FakeFigma, type FakeNode } from "./fake-figma.ts";

const code = readFileSync(new URL("../figma-plugin/code.js", import.meta.url), "utf8");
let figma: FakeFigma;

type Result = { ok: boolean; result?: any; error?: { message: string; code: string } };

async function run(command: string, params: Record<string, unknown> = {}): Promise<Result> {
  return (await figma.request(command, params)) as unknown as Result;
}

async function ok(command: string, params: Record<string, unknown> = {}) {
  const response = await run(command, params);
  if (!response.ok) throw new Error(`${command} failed: ${response.error?.message}`);
  return response.result;
}

beforeAll(() => {
  expect(code).not.toContain("?.");
  expect(code).not.toContain("??");
});

beforeEach(async () => {
  figma = await loadPlugin(code);
});

describe("built plugin on a fake Figma", () => {
  test("起動時に UI へファイル情報と設定を送る", () => {
    const init = figma.posted.find((m) => m.type === "init") as { meta: { fileName: string; fileKey: string; protocol: number } };
    expect(init.meta.fileName).toBe("Fake File");
    expect(init.meta.fileKey).toBe("FAKEKEY");
    expect(init.meta.protocol).toBe(3);
  });

  test("get_document_info", async () => {
    const result = await ok("get_document_info");
    expect(result.fileName).toBe("Fake File");
    expect(result.pages[0].name).toBe("Page 1");
  });

  test("フレームを作り、Auto Layout・子要素・テキストを足して読み返す", async () => {
    const frame = await ok("create_frame", {
      name: "Card",
      width: 320,
      height: 200,
      fillColor: "#F5F5F5",
      layoutMode: "VERTICAL",
      padding: 16,
      itemSpacing: 8,
      cornerRadius: 12,
      layoutSizingVertical: "HUG",
    });
    expect(frame.name).toBe("Card");
    const title = await ok("create_text", { text: "見出し", parentId: frame.id, fontSize: 20, fontWeight: 700, layoutSizingHorizontal: "FILL" });
    expect(title.fontName).toEqual({ family: "Noto Sans JP", style: "Bold" });
    const english = await ok("create_text", { text: "Hello", parentId: frame.id, fontWeight: 600 });
    expect(english.fontName).toEqual({ family: "Inter", style: "Semi Bold" });

    const info = await ok("get_node_info", { nodeId: frame.id });
    expect(info.layout).toMatchObject({ mode: "VERTICAL", padding: { top: 16, right: 16, bottom: 16, left: 16 }, itemSpacing: 8, sizingVertical: "HUG" });
    expect(info.cornerRadius).toBe(12);
    expect(info.fills[0].color).toBe("#F5F5F5");
    expect(info.children[0].text.characters).toBe("見出し");
    expect(info.children[0].layoutSizingHorizontal).toBe("FILL");

    const shallow = await ok("get_node_info", { nodeId: frame.id, depth: 0 });
    expect(shallow.children).toBeUndefined();
    expect(shallow.childCount).toBe(2);
  });

  test("書き換えたコマンドだけ取り消し単位を区切る", async () => {
    const before = figma.undoCommits;
    await ok("get_document_info");
    expect(figma.undoCommits).toBe(before);
    await ok("create_shape", { shape: "ELLIPSE", width: 10, height: 10 });
    expect(figma.undoCommits).toBe(before + 1);
  });

  test("読み取り専用モードでは書き換えを断り、読み取りは通す", async () => {
    figma.send({ type: "settings", readOnly: true });
    const denied = await run("create_rectangle", {});
    expect(denied.ok).toBe(false);
    expect(denied.error!.code).toBe("READ_ONLY");
    expect((await run("get_document_info")).ok).toBe(true);
    const batch = await ok("batch", { operations: [{ command: "get_document_info" }, { command: "delete_node", params: { nodeId: "x" } }] });
    expect(batch.results[1].error).toContain("読み取り専用");
  });

  test("知らないコマンドと存在しないノードは、コード付きのエラー", async () => {
    expect((await run("make_coffee")).error!.code).toBe("UNKNOWN_COMMAND");
    expect((await run("get_node_info", { nodeId: "9999:9" })).error!.code).toBe("NOT_FOUND");
    expect((await run("get_node_info", {})).error!.code).toBe("INVALID_PARAMS");
  });

  test("コマンドは 1 つずつ順に実行される", async () => {
    const results = await Promise.all([
      run("execute_code", { code: "await helpers.sleep(30); return 'first'" }),
      run("execute_code", { code: "'second'" }),
    ]);
    const order = figma.posted.filter((m) => m.type === "response").slice(-2).map((m) => (m.result as { result: string }).result);
    expect(order).toEqual(["first", "second"]);
    expect(results.every((r) => r.ok)).toBe(true);
  });

  test("execute_code は Plugin API と helpers を使え、ノードは要約して返す", async () => {
    const result = await ok("execute_code", {
      code: "const r = figma.createRectangle(); r.name = args.name; console.log('made', r.name); return { node: r, path: helpers.nodePath(r) }",
      args: { name: "From code" },
    });
    expect(result.result.node).toMatchObject({ name: "From code", type: "RECTANGLE" });
    expect(result.logs).toEqual(["made From code"]);
  });

  test("書き出しのバイト列は Uint8Array のまま UI に渡る（UI で base64 にする）", async () => {
    const rect = await ok("create_rectangle", { width: 50, height: 50 });
    const png = await ok("export_node_as_image", { nodeId: rect.id, scale: 2 });
    expect(png.bytes).toBeInstanceOf(Uint8Array);
    expect(png.scale).toBe(2);
    const svg = await ok("export_node_as_image", { nodeId: rect.id, format: "SVG" });
    expect(svg.svg).toContain("<svg");
  });

  test("get_node_raw は REST 形式を削って返す", async () => {
    const frame = await ok("create_frame", { name: "Raw" });
    await ok("create_rectangle", { parentId: frame.id });
    const raw = await ok("get_node_raw", { nodeId: frame.id, depth: 0, fields: ["paddingLeft"] });
    expect(raw).toEqual({ id: frame.id, name: "Raw", type: "FRAME", paddingLeft: 0, childCount: 1 });
  });

  test("find_nodes と scan_text_nodes（どちらも塗りを書き換えない）", async () => {
    const frame = await ok("create_frame", { name: "List" });
    const text = await ok("create_text", { text: "料金 1,000円", parentId: frame.id });
    const node = (await (figma.api.getNodeByIdAsync as (id: string) => Promise<FakeNode>)(text.id))!;
    const fillsBefore = JSON.stringify(node.fills);
    const found = await ok("find_nodes", { text: "1,000" });
    expect(found.nodes.map((n: { id: string }) => n.id)).toEqual([text.id]);
    const scanned = await ok("scan_text_nodes", { nodeId: frame.id });
    expect(scanned.textNodes[0].characters).toBe("料金 1,000円");
    expect(JSON.stringify(node.fills)).toBe(fillsBefore);
  });

  test("replace_text・set_text_style・set_node_properties", async () => {
    const text = await ok("create_text", { text: "Price: 100" });
    const replaced = await ok("replace_text", { nodeId: text.id, find: "100", replace: "200" });
    expect(replaced.changed[0].after).toBe("Price: 200");
    await ok("set_text_style", { nodeId: text.id, start: 0, end: 5, fontSize: 24 });
    const props = await ok("set_node_properties", { nodeId: text.id, properties: { opacity: 0.5, visible: false, nope: 1 } });
    expect(props.applied).toEqual({ opacity: 0.5, visible: false });
    expect(props.errors.nope).toBeDefined();
  });

  test("set_parent は画面上の位置を保つ", async () => {
    const a = await ok("create_frame", { x: 100, y: 100 });
    const b = await ok("create_rectangle", { x: 150, y: 130 });
    const moved = await ok("set_parent", { nodeId: b.id, parentId: a.id });
    expect(moved).toMatchObject({ parentId: a.id, x: 50, y: 30 });
    expect((await run("set_parent", { nodeId: a.id, parentId: a.id })).error!.code).toBe("INVALID_PARAMS");
  });

  test("スタイルと変数を読める", async () => {
    const styles = await ok("get_styles");
    expect(styles.colors[0]).toMatchObject({ name: "Primary", paints: [{ type: "SOLID", color: "#0066FF" }] });
    const variables = await ok("get_variables");
    expect(variables.collections[0].variables[0]).toMatchObject({ name: "color/primary", values: { Light: "#0066FF", Dark: "#6699FF" } });
  });

  test("画像は base64 でもバイト列でも貼れる", async () => {
    const rect = await ok("create_rectangle", {});
    const fill = await ok("set_image_fill", { nodeId: rect.id, image: new Uint8Array([1, 2, 3]) });
    expect(fill.imageHash).toBe("hash-3");
    const image = await ok("create_image", { imageBase64: Buffer.from([1, 2, 3, 4]).toString("base64"), width: 320 });
    expect(image).toMatchObject({ width: 320, height: 240, imageHash: "hash-4" });
  });

  test("削除と複製", async () => {
    const rect = await ok("create_rectangle", { name: "Orig" });
    const clone = await ok("clone_node", { nodeId: rect.id, x: 300 });
    expect(clone.x).toBe(300);
    const removed = await ok("delete_multiple_nodes", { nodeIds: [rect.id, clone.id, "nope"] });
    expect(removed).toMatchObject({ nodesDeleted: 2, nodesFailed: 1 });
  });
});

describe("デザイナーが直しやすい構造で作る", () => {
  const node = async (id: string) => (await (figma.api.getNodeByIdAsync as (id: string) => Promise<FakeNode>)(id))!;

  test("ページ直下で x / y がなければ、既存の内容の右に置く（x / y があればそのまま）", async () => {
    const first = await ok("create_frame", { name: "ホーム", width: 200, height: 100 });
    expect(first).toMatchObject({ x: 0, y: 0 });
    const second = await ok("create_frame", { name: "設定", width: 200, height: 100 });
    expect(second).toMatchObject({ x: 300, y: 0 });
    const fixed = await ok("create_frame", { name: "下書き", x: 0, y: 500 });
    expect(fixed).toMatchObject({ x: 0, y: 500 });
    const clone = await ok("clone_node", { nodeId: first.id });
    expect(clone).toMatchObject({ x: 600, y: 0 });
  });

  test("Auto Layout のフレームは大きさを書かなかった向きを HUG にし、塗りを付けない", async () => {
    const row = await ok("create_frame", { name: "ボタン群", layoutMode: "HORIZONTAL", itemSpacing: 8, width: 320 });
    const frame = await node(row.id);
    expect(frame.layoutSizingHorizontal).toBe("FIXED");
    expect(frame.layoutSizingVertical).toBe("HUG");
    expect(frame.fills).toEqual([]);
    const card = await ok("create_frame", { name: "カード", fillColor: "#FFFFFF" });
    expect((await node(card.id)).fills).toHaveLength(1);
  });

  test("横幅を親に合わせるテキストは高さだけ伸びるようにする", async () => {
    const column = await ok("create_frame", { name: "本文", layoutMode: "VERTICAL", width: 320 });
    const text = await ok("create_text", { text: "長い説明文", parentId: column.id, layoutSizingHorizontal: "FILL" });
    expect((await node(text.id)).textAutoResize).toBe("HEIGHT");
  });

  test("既定の名前・タグ名には warnings を添える（役割の名前なら添えない）", async () => {
    expect((await ok("create_frame", {})).warnings[0]).toContain("name がない");
    expect((await ok("create_frame", { name: "div" })).warnings[0]).toContain("タグ名");
    expect((await ok("create_rectangle", { name: "Rectangle 3" })).warnings[0]).toContain("既定の名前");
    expect((await ok("create_frame", { name: "アプリヘッダー" })).warnings).toBeUndefined();
    expect((await ok("create_text", { text: "保存" })).warnings).toBeUndefined();
    const frame = await ok("create_frame", { name: "ヘッダー" });
    expect((await ok("rename_node", { nodeId: frame.id, name: "aside: パーツ" })).warnings[0]).toContain("接頭辞");
  });

  test("batch は前の操作の結果を $<番号>.<キー> で参照できる", async () => {
    const result = await ok("batch", {
      operations: [
        { command: "create_frame", params: { name: "カード", layoutMode: "VERTICAL" } },
        { command: "create_text", params: { text: "見出し", parentId: "$0.id" } },
        { command: "create_text", params: { text: "$0.99 は参照ではない", parentId: "$0.id" } },
      ],
    });
    expect(result.ok).toBe(true);
    const card = await node(result.results[0].result.id);
    expect(card.children!.map((c) => c.characters)).toEqual(["見出し", "$0.99 は参照ではない"]);

    const bad = await ok("batch", { operations: [{ command: "create_text", params: { text: "x", parentId: "$3.id" } }] });
    expect(bad.results[0].error).toContain("まだ実行されていません");
  });

  test("combine_as_variants は重なったバリアントを格子に並べる", async () => {
    const names = ["Size=Small, State=Default", "Size=Small, State=Hover", "Size=Large, State=Default", "Size=Large, State=Hover"];
    const ids: string[] = [];
    for (const name of names) ids.push((await ok("create_component", { name, width: 80, height: 40 })).id);
    const set = await ok("combine_as_variants", { nodeIds: ids, name: "Button", description: "主要な操作" });
    expect(set.arranged).toBe(true);
    const positions = await Promise.all(ids.map(async (id) => ({ x: (await node(id)).x, y: (await node(id)).y })));
    expect(positions).toEqual([
      { x: 24, y: 24 },
      { x: 128, y: 24 },
      { x: 24, y: 88 },
      { x: 128, y: 88 },
    ]);
    expect((await node(set.id)).description).toBe("主要な操作");
    expect((await node(set.id)).width).toBe(232);
  });

  test("add_component_property はバリアントを渡されてもセットに足し、中のテキストに結び付ける", async () => {
    const component = await ok("create_component", { name: "Size=Small", width: 80, height: 40 });
    const label = await ok("create_text", { text: "保存", parentId: component.id });
    const set = await ok("combine_as_variants", { nodeIds: [component.id], name: "Button" });
    const added = await ok("add_component_property", { nodeId: component.id, name: "Label", type: "TEXT", targetNodeIds: [label.id] });
    expect(added.id).toBe(set.id);
    expect(added.defaultValue).toBe("保存");
    expect(added.property).toMatch(/^Label#/);
    expect((await node(label.id)).componentPropertyReferences).toEqual({ characters: added.property });

    const outside = await ok("create_text", { text: "外" });
    expect((await run("add_component_property", { nodeId: set.id, name: "X", type: "TEXT", targetNodeIds: [outside.id] })).error!.message).toContain("中にありません");
  });

  test("create_variable は値のないモードと scopes なしを知らせる", async () => {
    const collection = await ok("create_variable_collection", { name: "Theme", modes: ["Light", "Dark"] });
    const partial = await ok("create_variable", { collectionId: collection.id, name: "color/bg", type: "COLOR", value: "#FFFFFF" });
    expect(partial.warnings.join("\n")).toMatch(/Dark[\s\S]*scopes/);
    const full = await ok("create_variable", { collectionId: collection.id, name: "color/fg", type: "COLOR", values: { Light: "#000000", Dark: "#FFFFFF" }, scopes: ["TEXT_FILL"] });
    expect(full.warnings).toBeUndefined();
  });

  test("lint_design は命名・Auto Layout・入れ子・色・重なりを指摘し、ファイルを書き換えない", async () => {
    const screen = await ok("create_frame", { name: "div", width: 400, height: 300, fillColor: "#FFFFFF" });
    await ok("create_rectangle", { name: "Rectangle 1", parentId: screen.id, fillColor: "#FF0000" });
    const wrapper = await ok("create_frame", { name: "ラッパー", parentId: screen.id });
    await ok("create_text", { text: "本文", parentId: wrapper.id });
    await ok("create_frame", { name: "重なり", x: 10, y: 10 });

    const before = figma.undoCommits;
    const result = await ok("lint_design", {});
    expect(figma.undoCommits).toBe(before);
    expect(result.summary).toMatchObject({ name: 2, "absolute-layout": 1, "redundant-wrapper": 1, "hardcoded-color": 3, "text-style": 1, overlap: 2 });
    expect(result.issues.find((i: { rule: string }) => i.rule === "redundant-wrapper").path).toBe("div > ラッパー");

    const scoped = await ok("lint_design", { nodeId: wrapper.id, limit: 1 });
    expect(scoped).toMatchObject({ issueCount: 3, truncated: true });
    expect(scoped.issues).toHaveLength(1);
  });

  test("コンポーネントと同じ名前のフレームや、同じ名前のコンポーネントを作ると知らせる", async () => {
    expect((await ok("create_component", { name: "Button", width: 80, height: 32 })).warnings).toBeUndefined();
    expect((await ok("create_frame", { name: "Button / 保存" })).warnings[0]).toContain("create_component_instance");
    expect((await ok("create_frame", { name: "ボタン群" })).warnings).toBeUndefined();
    expect((await ok("create_component", { name: "Button" })).warnings[0]).toContain("同じ名前のコンポーネント");
  });

  test("lint_design は部品にすべき繰り返しと、インスタンスにすべきフレームを先に挙げる", async () => {
    await ok("create_component", { name: "Button", width: 80, height: 32 });
    const screen = await ok("create_frame", { name: "案件一覧", layoutMode: "VERTICAL", fillColor: "#FFFFFF" });
    for (const title of ["山田商事", "鈴木工業", "佐藤物産"]) {
      const card = await ok("create_frame", { name: `案件 / ${title}`, parentId: screen.id, layoutMode: "VERTICAL", fillColor: "#F5F5F5" });
      await ok("create_text", { text: title, parentId: card.id });
      await ok("create_text", { text: "商談中", parentId: card.id });
    }
    // 並べるためだけの箱（塗りも線もない）は、繰り返していても部品の候補にしない
    for (let i = 0; i < 2; i++) {
      const row = await ok("create_frame", { name: "ラベルと値", parentId: screen.id, layoutMode: "HORIZONTAL" });
      await ok("create_text", { text: "顧客", parentId: row.id });
      await ok("create_text", { text: "山田", parentId: row.id });
    }
    const flat = await ok("create_frame", { name: "Button / 保存", parentId: screen.id, fillColor: "#0B5CFF" });

    const result = await ok("lint_design", { nodeId: screen.id });
    expect(result.summary).toMatchObject({ "should-be-instance": 1, "repeated-structure": 1 });
    expect(result.issues[0]).toMatchObject({ rule: "should-be-instance", id: flat.id });
    expect(result.issues[1].rule).toBe("repeated-structure");
    expect(result.issues[1].message).toContain("3 個");
  });

  test("lint_design はセクションの既定の枠線を色の指摘に入れない", async () => {
    const section = await ok("create_section", { name: "01 公開ページ" });
    const fake = await node(section.id);
    fake.fills = [{ type: "SOLID", color: { r: 1, g: 1, b: 1 }, visible: true, boundVariables: { color: { type: "VARIABLE_ALIAS", id: "V:1" } } }];
    fake.strokes = [{ type: "SOLID", color: { r: 0, g: 0, b: 0 }, opacity: 0.1, visible: true }];
    expect((await ok("lint_design", { nodeId: section.id })).summary["hardcoded-color"]).toBeUndefined();
  });

  test("bind_variable は半透明の塗りの不透明度を保つ", async () => {
    const overlay = await ok("create_frame", { name: "オーバーレイ" });
    const fake = await node(overlay.id);
    fake.fills = [{ type: "SOLID", color: { r: 0, g: 0, b: 0 }, opacity: 0.16, visible: true }];
    await ok("bind_variable", { nodeId: overlay.id, field: "fills", variableId: "V:1" });
    const [paint] = fake.fills as { opacity: number; boundVariables: { color: { id: string } } }[];
    expect(paint!.opacity).toBe(0.16);
    expect(paint!.boundVariables.color.id).toBe("V:1");
  });
});

describe("create_variable_collection", () => {
  test("モードを付けて作る", async () => {
    const result = await ok("create_variable_collection", { name: "Theme", modes: ["Light", "Dark"] });
    expect(result.modes.map((m: { name: string }) => m.name)).toEqual(["Light", "Dark"]);
    expect(figma.collections).toHaveLength(1);
  });

  test("プランのモード上限に当たったら作りかけを消して PLAN_LIMIT を返す", async () => {
    figma.modeLimit = 1;
    const response = await run("create_variable_collection", { name: "Theme", modes: ["Light", "Dark"] });
    expect(response.ok).toBe(false);
    expect(response.error?.code).toBe("PLAN_LIMIT");
    expect(figma.collections).toHaveLength(0);
  });
});

describe("figma-plugin/manifest.json", () => {
  test("allowedDomains に IP アドレスを書かない（Figma が読み込みを拒否する）", () => {
    const manifest = JSON.parse(readFileSync(new URL("../figma-plugin/manifest.json", import.meta.url), "utf8"));
    const domains: string[] = manifest.networkAccess.allowedDomains;
    expect(domains).toContain("ws://localhost:3055");
    for (const domain of domains) expect(new URL(domain).hostname).not.toMatch(/^[\d.]+$|^\[/);
  });
});
