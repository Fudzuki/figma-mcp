// このファイルは scripts/build.ts が生成します。直接編集しないでください。
"use strict";
(() => {
  var __defProp = Object.defineProperty;
  var __defProps = Object.defineProperties;
  var __getOwnPropDescs = Object.getOwnPropertyDescriptors;
  var __getOwnPropSymbols = Object.getOwnPropertySymbols;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __propIsEnum = Object.prototype.propertyIsEnumerable;
  var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
  var __spreadValues = (a, b) => {
    for (var prop in b || (b = {}))
      if (__hasOwnProp.call(b, prop))
        __defNormalProp(a, prop, b[prop]);
    if (__getOwnPropSymbols)
      for (var prop of __getOwnPropSymbols(b)) {
        if (__propIsEnum.call(b, prop))
          __defNormalProp(a, prop, b[prop]);
      }
    return a;
  };
  var __spreadProps = (a, b) => __defProps(a, __getOwnPropDescs(b));

  // src/shared/commands.ts
  var READ_ONLY_COMMANDS = [
    "ping",
    "get_document_info",
    "get_selection",
    "read_my_design",
    "get_node_info",
    "get_nodes_info",
    "get_node_raw",
    "get_node_css",
    "find_nodes",
    "scan_text_nodes",
    "scan_nodes_by_types",
    "get_styles",
    "get_variables",
    "get_local_components",
    "get_instance_overrides",
    "get_annotations",
    "get_reactions",
    "export_node_as_image",
    "get_fonts",
    "lint_design",
    "set_focus",
    "set_selections",
    "set_current_page",
    "notify"
  ];
  var readOnly = new Set(READ_ONLY_COMMANDS);
  function isReadOnlyCommand(command) {
    return readOnly.has(command);
  }

  // src/shared/protocol.ts
  var PROTOCOL_VERSION = 3;
  var APP_VERSION = "2.2.0";
  var DEFAULT_PORT = 3055;

  // src/plugin/lib/util.ts
  var PluginError = class extends Error {
    constructor(message, code = "INTERNAL") {
      super(message);
      this.code = code;
    }
  };
  function invalid(message) {
    throw new PluginError(message, "INVALID_PARAMS");
  }
  function isMixed(value) {
    return value === figma.mixed;
  }
  function round(value, digits = 2) {
    const factor = Math.pow(10, digits);
    return Math.round(value * factor) / factor;
  }
  function requireString(params, key) {
    const value = params[key];
    if (typeof value !== "string" || value === "") invalid(`${key} を指定してください`);
    return value;
  }
  async function getNode(id) {
    if (typeof id !== "string" || id === "") invalid("nodeId を指定してください");
    const node = await figma.getNodeByIdAsync(id);
    if (!node) throw new PluginError(`ノードが見つかりません: ${id}`, "NOT_FOUND");
    if (node.type === "PAGE") await node.loadAsync();
    return node;
  }
  async function getSceneNode(id) {
    const node = await getNode(id);
    if (node.type === "DOCUMENT" || node.type === "PAGE") {
      throw new PluginError(`${node.type} ではなくレイヤーの ID を指定してください: ${node.id}`, "INVALID_PARAMS");
    }
    return node;
  }
  async function getNodes(ids) {
    if (!Array.isArray(ids) || ids.length === 0) invalid("nodeIds を 1 つ以上指定してください");
    const nodes = [];
    const missing = [];
    for (const id of ids) {
      const node = typeof id === "string" ? await figma.getNodeByIdAsync(id) : null;
      if (node && node.type !== "DOCUMENT" && node.type !== "PAGE") nodes.push(node);
      else missing.push(String(id));
    }
    return { nodes, missing };
  }
  async function getParent(parentId) {
    if (parentId === void 0 || parentId === null || parentId === "") return figma.currentPage;
    const node = await getNode(parentId);
    if (!("appendChild" in node)) {
      throw new PluginError(`このノードは子を持てません: ${node.id} (${node.type})`, "INVALID_PARAMS");
    }
    return node;
  }
  function appendTo(parent, node, index) {
    if (typeof index === "number" && Number.isFinite(index)) {
      parent.insertChild(Math.max(0, Math.min(index, parent.children.length)), node);
    } else {
      parent.appendChild(node);
    }
  }
  function pageOf(node) {
    let current = node;
    while (current && current.type !== "PAGE") current = current.parent;
    return current;
  }
  function nodePath(node) {
    const names = [];
    let current = node;
    while (current && current.type !== "PAGE" && current.type !== "DOCUMENT") {
      names.unshift(current.name);
      current = current.parent;
    }
    return names.join(" > ");
  }
  function brief(node) {
    const result = { id: node.id, name: node.name, type: node.type };
    if ("x" in node) {
      result.x = round(node.x);
      result.y = round(node.y);
      result.width = round(node.width);
      result.height = round(node.height);
    }
    return result;
  }
  function isSceneNode(value) {
    return typeof value === "object" && value !== null && typeof value.id === "string" && typeof value.type === "string" && "removed" in value;
  }
  function toPlain(value, depth2 = 0, seen = /* @__PURE__ */ new WeakSet()) {
    if (value === figma.mixed) return "MIXED";
    if (value === null || value === void 0) return value != null ? value : null;
    const type = typeof value;
    if (type === "string" || type === "boolean") return value;
    if (type === "number") return Number.isFinite(value) ? value : String(value);
    if (type === "bigint") return String(value);
    if (type === "symbol" || type === "function") return void 0;
    if (value instanceof Uint8Array) return value;
    if (depth2 > 40) return "[depth limit]";
    const object = value;
    if (seen.has(object)) return "[circular]";
    if (isSceneNode(object) || object.type === "PAGE" || object.type === "DOCUMENT") {
      try {
        return brief(object);
      } catch (e) {
        return { id: object.id, removed: true };
      }
    }
    seen.add(object);
    try {
      if (Array.isArray(object)) return object.map((item) => toPlain(item, depth2 + 1, seen));
      if (object instanceof Map) return Array.from(object.entries()).map(([k, v]) => [toPlain(k, depth2 + 1, seen), toPlain(v, depth2 + 1, seen)]);
      if (object instanceof Set) return Array.from(object.values()).map((v) => toPlain(v, depth2 + 1, seen));
      if (object instanceof Error) return { name: object.name, message: object.message };
      const result = {};
      for (const key of Object.keys(object)) {
        const plain = toPlain(object[key], depth2 + 1, seen);
        if (plain !== void 0) result[key] = plain;
      }
      return result;
    } finally {
      seen.delete(object);
    }
  }
  function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
  function yieldEvery(count, every = 200) {
    return count % every === 0 ? delay(0) : Promise.resolve();
  }

  // src/plugin/commands/annotate.ts
  function asAnnotatable(node) {
    if (!("annotations" in node)) throw new PluginError(`このノード（${node.type}）には注釈を付けられません`, "INVALID_PARAMS");
    return node;
  }
  function buildAnnotation(params) {
    const annotation = {};
    if (typeof params.labelMarkdown === "string") annotation.labelMarkdown = params.labelMarkdown;
    else if (typeof params.label === "string") annotation.label = params.label;
    if (typeof params.categoryId === "string" && params.categoryId) annotation.categoryId = params.categoryId;
    if (Array.isArray(params.properties) && params.properties.length) annotation.properties = params.properties;
    if (!annotation.labelMarkdown && !annotation.label && !annotation.properties) invalid("labelMarkdown（または properties）を指定してください");
    return annotation;
  }
  function cleanAnnotation(annotation) {
    const clean = {};
    if (annotation.labelMarkdown) clean.labelMarkdown = annotation.labelMarkdown;
    else if (annotation.label) clean.label = annotation.label;
    if (annotation.categoryId) clean.categoryId = annotation.categoryId;
    if (annotation.properties && annotation.properties.length) clean.properties = annotation.properties.map((p) => ({ type: p.type }));
    return clean;
  }
  async function setAnnotation(params) {
    const node = asAnnotatable(await getSceneNode(params.nodeId));
    const annotation = buildAnnotation(params);
    const current = node.annotations.map(cleanAnnotation);
    if (typeof params.annotationIndex === "number") {
      if (!current[params.annotationIndex]) invalid(`annotationIndex ${params.annotationIndex} の注釈はありません（${current.length} 件）`);
      current[params.annotationIndex] = annotation;
      node.annotations = current;
    } else if (params.mode === "replace") {
      node.annotations = [annotation];
    } else {
      node.annotations = [...current, annotation];
    }
    return { success: true, nodeId: node.id, name: node.name, annotations: toPlain(node.annotations) };
  }
  async function clearAnnotations(params) {
    const node = asAnnotatable(await getSceneNode(params.nodeId));
    const removed = node.annotations.length;
    node.annotations = [];
    return { success: true, nodeId: node.id, removed };
  }
  async function setMultipleAnnotations(params, ctx) {
    const list = params.annotations;
    if (!Array.isArray(list) || list.length === 0) invalid("annotations に [{ nodeId, labelMarkdown, categoryId? }] を渡してください");
    const results = [];
    let ok = 0;
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      try {
        await setAnnotation(__spreadValues({ mode: params.mode }, item));
        results.push({ success: true, nodeId: item.nodeId });
        ok++;
      } catch (error) {
        results.push({ success: false, nodeId: item.nodeId, error: error instanceof Error ? error.message : String(error) });
      }
      if ((i + 1) % 20 === 0) ctx.progress({ message: `注釈 ${i + 1}/${list.length}`, processed: i + 1, total: list.length });
    }
    return { success: ok > 0, annotationsApplied: ok, annotationsFailed: list.length - ok, totalAnnotations: list.length, results };
  }
  async function setDefaultConnector(params) {
    if (params.connectorId) {
      const node = await getNode(params.connectorId);
      if (node.type !== "CONNECTOR") invalid(`コネクタではありません: ${node.id} (${node.type})`);
      await figma.clientStorage.setAsync("defaultConnectorId", node.id);
      return { success: true, connectorId: node.id, message: `Default connector set to: ${node.id}` };
    }
    const stored = await figma.clientStorage.getAsync("defaultConnectorId");
    if (typeof stored === "string") {
      const node = await figma.getNodeByIdAsync(stored);
      if ((node == null ? void 0 : node.type) === "CONNECTOR") return { success: true, connectorId: stored, exists: true };
    }
    const found = figma.currentPage.findAllWithCriteria({ types: ["CONNECTOR"] })[0];
    if (!found) {
      throw new PluginError("このページにコネクタがありません。FigJam でコネクタを 1 本作ってから呼ぶか、connectorId を指定してください", "NOT_FOUND");
    }
    await figma.clientStorage.setAsync("defaultConnectorId", found.id);
    return { success: true, connectorId: found.id, autoSelected: true };
  }
  async function createConnections(params, ctx) {
    const connections = params.connections;
    if (!Array.isArray(connections) || connections.length === 0) invalid("connections に [{ startNodeId, endNodeId, text? }] を渡してください");
    const stored = await figma.clientStorage.getAsync("defaultConnectorId");
    const template = typeof stored === "string" ? await figma.getNodeByIdAsync(stored) : null;
    const results = [];
    for (let i = 0; i < connections.length; i++) {
      const { startNodeId, endNodeId, text } = connections[i];
      try {
        const [start, end] = await Promise.all([getSceneNode(startNodeId), getSceneNode(endNodeId)]);
        let connector;
        if ((template == null ? void 0 : template.type) === "CONNECTOR") connector = template.clone();
        else if (figma.editorType === "figjam") connector = figma.createConnector();
        else throw new PluginError("Figma デザインでは、先に set_default_connector でコネクタを指定してください", "INVALID_PARAMS");
        connector.connectorStart = { endpointNodeId: start.id, magnet: "AUTO" };
        connector.connectorEnd = { endpointNodeId: end.id, magnet: "AUTO" };
        connector.name = `Connector/${start.name}→${end.name}`;
        if (text) {
          const font = connector.text.fontName;
          await figma.loadFontAsync(font === figma.mixed ? { family: "Inter", style: "Medium" } : font);
          connector.text.characters = text;
        }
        results.push({ id: connector.id, startNodeId, endNodeId, text: text != null ? text : "" });
      } catch (error) {
        results.push({ error: error instanceof Error ? error.message : String(error), startNodeId, endNodeId });
      }
      ctx.progress({ message: `コネクタ ${i + 1}/${connections.length}`, processed: i + 1, total: connections.length });
    }
    return { success: results.some((r) => !("error" in r)), count: results.length, connections: results };
  }
  var annotateCommands = {
    set_annotation: setAnnotation,
    clear_annotations: clearAnnotations,
    set_multiple_annotations: setMultipleAnnotations,
    set_default_connector: setDefaultConnector,
    create_connections: createConnections
  };

  // src/plugin/lib/components.ts
  var CACHE_MS = 1e4;
  var cache = null;
  function normalize(name) {
    return name.split("/").map((s) => s.trim()).filter(Boolean).join(" / ");
  }
  async function loadComponentIndex() {
    var _a;
    if (cache && Date.now() - cache.at < CACHE_MS) return cache.index;
    await figma.loadAllPagesAsync();
    const index = /* @__PURE__ */ new Map();
    for (const node of figma.root.findAllWithCriteria({ types: ["COMPONENT", "COMPONENT_SET"] })) {
      if (node.type === "COMPONENT" && node.parent && node.parent.type === "COMPONENT_SET") continue;
      const key = normalize(node.name);
      if (!key) continue;
      const list = (_a = index.get(key)) != null ? _a : [];
      list.push({ id: node.id, name: node.name, type: node.type });
      index.set(key, list);
    }
    cache = { index, at: Date.now() };
    return index;
  }
  function forgetComponentIndex() {
    cache = null;
  }
  function matchComponent(name, index, options = {}) {
    var _a;
    const parts = normalize(name).split(" / ");
    for (let n = parts.length; n > 0; n--) {
      const found = ((_a = index.get(parts.slice(0, n).join(" / "))) != null ? _a : []).find((c) => c.id !== options.excludeId);
      if (found) return found;
      if (options.exact) break;
    }
    return null;
  }
  async function instanceWarnings(node, given) {
    if (typeof given !== "string" || given.trim() === "") return [];
    const found = matchComponent(node.name, await loadComponentIndex(), { excludeId: node.id });
    if (!found) return [];
    return [`"${found.name}"（${found.id}）というコンポーネントがあります。同じ部品なら作り直さずに create_component_instance で置いてください`];
  }
  async function duplicateComponentWarnings(node) {
    forgetComponentIndex();
    const found = matchComponent(node.name, await loadComponentIndex(), { exact: true, excludeId: node.id });
    if (!found) return [];
    return [`同じ名前のコンポーネント "${found.name}"（${found.id}）がすでにあります。同じ部品ならそちらを使い、別の部品なら名前で区別してください`];
  }

  // src/plugin/lib/fonts.ts
  var availableFonts = null;
  async function listFonts() {
    if (!availableFonts) availableFonts = await figma.listAvailableFontsAsync();
    return availableFonts;
  }
  var loaded = /* @__PURE__ */ new Set();
  async function loadFont(font) {
    const key = `${font.family}::${font.style}`;
    if (loaded.has(key)) return;
    try {
      await figma.loadFontAsync(font);
      loaded.add(key);
    } catch (error) {
      throw new PluginError(
        `フォント "${font.family} ${font.style}" を読み込めません。この端末に入っていない可能性があります（get_fonts で使えるフォントを確認できます）`,
        "FONT_UNAVAILABLE"
      );
    }
  }
  async function loadTextNodeFonts(node) {
    if (node.hasMissingFont) {
      const missing = node.characters.length > 0 ? node.getRangeAllFontNames(0, node.characters.length) : [];
      throw new PluginError(
        `このテキストには端末にないフォントが含まれているため書き換えられません: ${missing.map((f) => `${f.family} ${f.style}`).join(", ")}`,
        "FONT_UNAVAILABLE"
      );
    }
    const fonts = node.characters.length > 0 ? node.getRangeAllFontNames(0, node.characters.length) : node.fontName === figma.mixed ? [] : [node.fontName];
    for (const font of fonts) await loadFont(font);
  }
  async function loadTextStyleFont(styleId) {
    if (!styleId) return;
    const style = await figma.getStyleByIdAsync(styleId);
    if (style && style.type === "TEXT") await loadFont(style.fontName);
  }
  var WEIGHT_NAMES = {
    100: ["Thin", "Hairline", "W1"],
    200: ["ExtraLight", "Extra Light", "UltraLight", "Ultra Light", "W2"],
    300: ["Light", "W3"],
    400: ["Regular", "Normal", "Book", "Roman", "W4"],
    500: ["Medium", "W5"],
    600: ["SemiBold", "Semi Bold", "DemiBold", "Demi Bold", "W6"],
    700: ["Bold", "W7"],
    800: ["ExtraBold", "Extra Bold", "UltraBold", "Ultra Bold", "Heavy", "W8"],
    900: ["Black", "Heavy", "W9"]
  };
  async function resolveFont(family, style, weight, italic) {
    var _a, _b;
    if (!family) invalid("fontFamily を指定してください");
    const fonts = (await listFonts()).filter((f) => f.fontName.family.toLowerCase() === family.toLowerCase());
    if (fonts.length === 0) {
      throw new PluginError(`フォント "${family}" がこの端末にありません（get_fonts で検索できます）`, "FONT_UNAVAILABLE");
    }
    const realFamily = fonts[0].fontName.family;
    const styles = fonts.map((f) => f.fontName.style);
    if (style) {
      const exact = styles.find((s) => s.toLowerCase() === style.toLowerCase());
      if (exact) return { family: realFamily, style: exact };
      const loose = styles.find((s) => s.replace(/\s+/g, "").toLowerCase() === style.replace(/\s+/g, "").toLowerCase());
      if (loose) return { family: realFamily, style: loose };
      throw new PluginError(`"${realFamily}" にスタイル "${style}" はありません。使えるスタイル: ${styles.join(", ")}`, "FONT_UNAVAILABLE");
    }
    const target = weight ? Math.round(weight / 100) * 100 : 400;
    const candidates = (_a = WEIGHT_NAMES[target]) != null ? _a : WEIGHT_NAMES[400];
    const normalized = (s) => s.replace(/\s+/g, "").toLowerCase();
    for (const name of candidates) {
      const wantItalic = Boolean(italic);
      const found = styles.find((s) => {
        const n = normalized(s);
        const isItalic = n.includes("italic") || n.includes("oblique");
        return isItalic === wantItalic && n.replace(/italic|oblique/g, "") === normalized(name);
      });
      if (found) return { family: realFamily, style: found };
    }
    if (!weight && !italic) {
      const regular = (_b = styles.find((s) => normalized(s) === "regular")) != null ? _b : styles[0];
      return { family: realFamily, style: regular };
    }
    throw new PluginError(
      `"${realFamily}" に weight ${weight != null ? weight : 400}${italic ? " italic" : ""} に当たるスタイルが見つかりません。使えるスタイル: ${styles.join(", ")}`,
      "FONT_UNAVAILABLE"
    );
  }

  // src/plugin/lib/naming.ts
  var DEFAULT_NAME = /^(Frame|Group|Rectangle|Ellipse|Line|Vector|Polygon|Star|Component|Section|Instance|Image|Text|Shape)( \d+)?$/i;
  var TAG_NAME = /^(div|span|p|a|main|aside|section|article|ul|ol|li|img|svg|icon|container|wrapper|box|inner|outer)$/i;
  var TAG_PREFIX = /^(div|span|p|a|h[1-6]|main|aside|section|article|header|nav|footer|button|input|label|li|ul|ol|img|svg)\s*:/i;
  function nameProblem(name, type) {
    if (type === "TEXT") return null;
    const trimmed = name.trim();
    if (trimmed === "") return "名前が空です";
    if (DEFAULT_NAME.test(trimmed)) return `"${trimmed}" は Figma の既定の名前です`;
    if (TAG_NAME.test(trimmed)) return `"${trimmed}" は HTML のタグ名・汎用の名前です`;
    if (TAG_PREFIX.test(trimmed)) return `"${trimmed}" にタグの接頭辞が付いています`;
    return null;
  }
  var HINT = "役割で名前を付けてください（例: ヘッダー、保存ボタン、Button / Primary）";
  function nameWarnings(node, given) {
    if (typeof given !== "string" || given.trim() === "") {
      return node.type === "TEXT" ? [] : [`name がないので "${node.name}" になりました。${HINT}`];
    }
    const problem = nameProblem(node.name, node.type);
    return problem ? [`${problem}。${HINT}`] : [];
  }

  // src/plugin/lib/color.ts
  function clamp01(value) {
    return Math.min(1, Math.max(0, value));
  }
  function parseColor(input) {
    if (typeof input === "string") return parseColorString(input.trim());
    if (typeof input === "object" && input !== null) {
      const { r, g, b, a } = input;
      const channels = [r, g, b].map((v) => typeof v === "string" ? parseFloat(v) : v);
      if (channels.some((v) => typeof v !== "number" || Number.isNaN(v))) invalid(`色の指定が読めません: ${JSON.stringify(input)}`);
      const [rr, gg, bb] = channels;
      const scale = rr > 1 || gg > 1 || bb > 1 ? 255 : 1;
      const alphaRaw = a === void 0 || a === null ? 1 : typeof a === "string" ? parseFloat(a) : a;
      if (typeof alphaRaw !== "number" || Number.isNaN(alphaRaw)) invalid(`不透明度の指定が読めません: ${String(a)}`);
      return {
        rgb: { r: clamp01(rr / scale), g: clamp01(gg / scale), b: clamp01(bb / scale) },
        alpha: clamp01(alphaRaw > 1 ? alphaRaw / 255 : alphaRaw)
      };
    }
    return invalid(`色を指定してください（"#RRGGBB" か {r,g,b,a}）`);
  }
  function parseColorString(text) {
    const hex = text.replace(/^#/, "");
    if (/^[0-9a-f]{3,4}$/i.test(hex) || /^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(hex)) {
      const full = hex.length <= 4 ? hex.split("").map((c) => c + c).join("") : hex;
      const value = (i) => parseInt(full.slice(i, i + 2), 16) / 255;
      return { rgb: { r: value(0), g: value(2), b: value(4) }, alpha: full.length === 8 ? value(6) : 1 };
    }
    const fn = text.match(/^rgba?\(([^)]+)\)$/i);
    if (fn) {
      const parts = fn[1].split(/[\s,/]+/).filter(Boolean);
      const num5 = (part, max) => {
        if (part === void 0) return 1;
        return part.endsWith("%") ? parseFloat(part) / 100 : parseFloat(part) / max;
      };
      return {
        rgb: { r: clamp01(num5(parts[0], 255)), g: clamp01(num5(parts[1], 255)), b: clamp01(num5(parts[2], 255)) },
        alpha: clamp01(num5(parts[3], 1))
      };
    }
    return invalid(`色の指定が読めません: ${text}（"#RRGGBB" / "#RRGGBBAA" / "rgb(…)" / {r,g,b,a}）`);
  }
  function toHex(color, alpha) {
    const a = alpha != null ? alpha : "a" in color ? color.a : 1;
    const hex = (v) => Math.round(clamp01(v) * 255).toString(16).padStart(2, "0");
    const base = `#${hex(color.r)}${hex(color.g)}${hex(color.b)}`.toUpperCase();
    return a >= 1 ? base : `${base}${hex(a)}`.toUpperCase();
  }
  function solidPaint(input, opacity) {
    const { rgb, alpha } = parseColor(input);
    return { type: "SOLID", color: rgb, opacity: opacity != null ? opacity : alpha };
  }
  var IDENTITY_TRANSFORM = [
    [1, 0, 0],
    [0, 1, 0]
  ];
  function linearGradientTransform(angleDeg) {
    const rad = angleDeg * Math.PI / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    return [
      [cos, sin, 0.5 - (cos + sin) / 2],
      [-sin, cos, 0.5 - (cos - sin) / 2]
    ];
  }
  function normalizePaint(input) {
    var _a;
    if (typeof input === "string") return solidPaint(input);
    if (typeof input !== "object" || input === null) return invalid(`塗りの指定が読めません: ${JSON.stringify(input)}`);
    const paint = __spreadValues({}, input);
    const type = (_a = paint.type) != null ? _a : paint.gradientStops ? "GRADIENT_LINEAR" : paint.imageHash ? "IMAGE" : "SOLID";
    paint.type = type;
    if (type === "SOLID") {
      if (paint.color === void 0) invalid("SOLID の塗りには color が要ります");
      const { rgb, alpha } = parseColor(paint.color);
      paint.color = rgb;
      if (paint.opacity === void 0) paint.opacity = alpha;
      delete paint.boundVariables;
      return paint;
    }
    if (type.startsWith("GRADIENT_")) {
      const stops = paint.gradientStops;
      if (!Array.isArray(stops) || stops.length < 2) invalid("グラデーションには gradientStops を 2 つ以上指定してください");
      paint.gradientStops = stops.map((stop, index) => {
        const { rgb, alpha } = parseColor(stop.color);
        return {
          color: __spreadProps(__spreadValues({}, rgb), { a: alpha }),
          position: typeof stop.position === "number" ? stop.position : index / (stops.length - 1)
        };
      });
      if (!paint.gradientTransform) {
        paint.gradientTransform = typeof paint.angle === "number" ? linearGradientTransform(paint.angle) : IDENTITY_TRANSFORM;
      }
      delete paint.angle;
      delete paint.boundVariables;
      return paint;
    }
    if (type === "IMAGE") {
      if (!paint.imageHash) invalid("IMAGE の塗りには imageHash が要ります（画像は set_image_fill で貼れます）");
      if (!paint.scaleMode) paint.scaleMode = "FILL";
      return paint;
    }
    return paint;
  }
  function normalizePaints(input) {
    if (input === null || input === void 0) return [];
    return (Array.isArray(input) ? input : [input]).map(normalizePaint);
  }
  function normalizeEffect(input) {
    var _a, _b, _c, _d, _e, _f, _g;
    if (typeof input !== "object" || input === null) return invalid(`効果の指定が読めません: ${JSON.stringify(input)}`);
    const effect = __spreadValues({}, input);
    const type = (_a = effect.type) != null ? _a : "DROP_SHADOW";
    effect.type = type;
    if (effect.visible === void 0) effect.visible = true;
    if (type === "DROP_SHADOW" || type === "INNER_SHADOW") {
      const { rgb, alpha } = parseColor((_b = effect.color) != null ? _b : "#00000040");
      effect.color = __spreadProps(__spreadValues({}, rgb), { a: alpha });
      effect.offset = (_c = effect.offset) != null ? _c : { x: 0, y: 4 };
      effect.radius = (_d = effect.radius) != null ? _d : 4;
      effect.spread = (_e = effect.spread) != null ? _e : 0;
      effect.blendMode = (_f = effect.blendMode) != null ? _f : "NORMAL";
    } else if (type === "LAYER_BLUR" || type === "BACKGROUND_BLUR") {
      effect.radius = (_g = effect.radius) != null ? _g : 4;
      if (effect.blurType === void 0) effect.blurType = "NORMAL";
    }
    delete effect.boundVariables;
    return effect;
  }
  function normalizeEffects(input) {
    if (input === null || input === void 0) return [];
    return (Array.isArray(input) ? input : [input]).map(normalizeEffect);
  }
  function simplifyPaint(paint, variableName) {
    var _a, _b;
    const result = { type: paint.type };
    if (paint.visible === false) result.visible = false;
    if (paint.opacity !== void 0 && paint.opacity !== 1) result.opacity = round(paint.opacity, 3);
    if (paint.blendMode && paint.blendMode !== "NORMAL") result.blendMode = paint.blendMode;
    if (paint.type === "SOLID") {
      result.color = toHex(paint.color);
      const alias = (_a = paint.boundVariables) == null ? void 0 : _a.color;
      if (alias && variableName) result.variable = (_b = variableName(alias.id)) != null ? _b : alias.id;
    } else if (paint.type.startsWith("GRADIENT_")) {
      const gradient = paint;
      result.gradientStops = gradient.gradientStops.map((stop) => ({ color: toHex(stop.color), position: round(stop.position, 3) }));
      result.gradientTransform = gradient.gradientTransform.map((row) => row.map((v) => round(v, 4)));
    } else if (paint.type === "IMAGE") {
      const image = paint;
      result.scaleMode = image.scaleMode;
      result.imageHash = image.imageHash;
      if (image.scalingFactor !== void 0) result.scalingFactor = image.scalingFactor;
    } else if (paint.type === "VIDEO") {
      result.videoHash = paint.videoHash;
    }
    return result;
  }
  function simplifyEffect(effect) {
    const result = { type: effect.type };
    if (!effect.visible) result.visible = false;
    if (effect.type === "DROP_SHADOW" || effect.type === "INNER_SHADOW") {
      result.color = toHex(effect.color);
      result.offset = { x: round(effect.offset.x), y: round(effect.offset.y) };
      result.radius = round(effect.radius);
      if (effect.spread) result.spread = round(effect.spread);
      if (effect.blendMode !== "NORMAL") result.blendMode = effect.blendMode;
      if (effect.type === "DROP_SHADOW" && effect.showShadowBehindNode) result.showShadowBehindNode = true;
    } else if ("radius" in effect) {
      result.radius = round(effect.radius);
    }
    return result;
  }

  // src/plugin/commands/layout.ts
  function num(value) {
    return typeof value === "number" && Number.isFinite(value) ? value : void 0;
  }
  function asContainer(node) {
    if (node.type !== "FRAME" && node.type !== "COMPONENT" && node.type !== "COMPONENT_SET" && node.type !== "INSTANCE") {
      throw new PluginError(`Auto Layout は FRAME / COMPONENT / COMPONENT_SET / INSTANCE にしか設定できません（${node.type}）`, "INVALID_PARAMS");
    }
    return node;
  }
  function requireAutoLayout(node, what) {
    if (node.layoutMode === "NONE") {
      throw new PluginError(`${what} は Auto Layout のフレームにしか設定できません。先に layoutMode を HORIZONTAL か VERTICAL にしてください`, "INVALID_PARAMS");
    }
  }
  function applySizing(node, params) {
    if (!("layoutSizingHorizontal" in node)) return;
    const h = params.layoutSizingHorizontal;
    const v = params.layoutSizingVertical;
    const valid = ["FIXED", "HUG", "FILL"];
    const parentIsAuto = !!node.parent && "layoutMode" in node.parent && node.parent.layoutMode !== "NONE";
    const selfIsAuto = "layoutMode" in node && node.layoutMode !== "NONE";
    for (const [axis, value] of [["Horizontal", h], ["Vertical", v]]) {
      if (value === void 0) continue;
      if (typeof value !== "string" || !valid.includes(value)) invalid(`layoutSizing${axis} は FIXED / HUG / FILL のどれかです`);
      if (value === "FILL" && !parentIsAuto) invalid(`FILL は Auto Layout のフレームの子にしか指定できません（${node.name}）`);
      if (value === "HUG" && !selfIsAuto && node.type !== "TEXT") invalid(`HUG は Auto Layout のフレームかテキストにしか指定できません（${node.name}）`);
      if (axis === "Horizontal") node.layoutSizingHorizontal = value;
      else node.layoutSizingVertical = value;
    }
    if (node.type === "TEXT" && h === "FILL" && node.textAutoResize === "WIDTH_AND_HEIGHT") node.textAutoResize = "HEIGHT";
  }
  function applyAutoLayout(node, params) {
    var _a, _b, _c, _d, _e, _f, _g;
    if (params.layoutMode !== void 0) {
      const mode = String(params.layoutMode).toUpperCase();
      if (!["NONE", "HORIZONTAL", "VERTICAL", "GRID"].includes(mode)) invalid("layoutMode は NONE / HORIZONTAL / VERTICAL / GRID のどれかです");
      node.layoutMode = mode;
    }
    if (node.layoutMode === "NONE") return;
    const wrap = (_a = params.layoutWrap) != null ? _a : params.wrap;
    if (wrap !== void 0) {
      const value = wrap === true ? "WRAP" : wrap === false ? "NO_WRAP" : String(wrap).toUpperCase();
      if (value === "WRAP" && node.layoutMode !== "HORIZONTAL" && node.layoutMode !== "VERTICAL") invalid("折り返し（WRAP）は HORIZONTAL か VERTICAL のときだけ使えます");
      node.layoutWrap = value;
    }
    const all = num(params.padding);
    const horizontal = (_b = num(params.paddingHorizontal)) != null ? _b : all;
    const vertical = (_c = num(params.paddingVertical)) != null ? _c : all;
    const top = (_d = num(params.paddingTop)) != null ? _d : vertical;
    const right = (_e = num(params.paddingRight)) != null ? _e : horizontal;
    const bottom = (_f = num(params.paddingBottom)) != null ? _f : vertical;
    const left = (_g = num(params.paddingLeft)) != null ? _g : horizontal;
    if (top !== void 0) node.paddingTop = top;
    if (right !== void 0) node.paddingRight = right;
    if (bottom !== void 0) node.paddingBottom = bottom;
    if (left !== void 0) node.paddingLeft = left;
    if (params.itemSpacing !== void 0) {
      if (params.itemSpacing === "AUTO") node.primaryAxisAlignItems = "SPACE_BETWEEN";
      else if (num(params.itemSpacing) !== void 0) node.itemSpacing = num(params.itemSpacing);
      else invalid('itemSpacing は数値か "AUTO" です');
    }
    if (params.counterAxisSpacing !== void 0) {
      if (node.layoutWrap !== "WRAP") invalid("counterAxisSpacing は layoutWrap が WRAP のときだけ設定できます");
      node.counterAxisSpacing = params.counterAxisSpacing === "AUTO" || params.counterAxisSpacing === null ? null : num(params.counterAxisSpacing);
    }
    if (params.primaryAxisAlignItems !== void 0) {
      const value = String(params.primaryAxisAlignItems).toUpperCase();
      if (!["MIN", "MAX", "CENTER", "SPACE_BETWEEN"].includes(value)) invalid("primaryAxisAlignItems は MIN / MAX / CENTER / SPACE_BETWEEN のどれかです");
      node.primaryAxisAlignItems = value;
    }
    if (params.counterAxisAlignItems !== void 0) {
      const value = String(params.counterAxisAlignItems).toUpperCase();
      if (!["MIN", "MAX", "CENTER", "BASELINE"].includes(value)) invalid("counterAxisAlignItems は MIN / MAX / CENTER / BASELINE のどれかです");
      if (value === "BASELINE" && node.layoutMode !== "HORIZONTAL") invalid("BASELINE は HORIZONTAL のときだけ使えます");
      node.counterAxisAlignItems = value;
    }
    if (params.counterAxisAlignContent !== void 0) {
      if (node.layoutWrap !== "WRAP") invalid("counterAxisAlignContent は layoutWrap が WRAP のときだけ設定できます");
      node.counterAxisAlignContent = params.counterAxisAlignContent;
    }
    if (typeof params.itemReverseZIndex === "boolean") node.itemReverseZIndex = params.itemReverseZIndex;
    if (typeof params.strokesIncludedInLayout === "boolean") node.strokesIncludedInLayout = params.strokesIncludedInLayout;
    for (const key of ["gridRowCount", "gridColumnCount", "gridRowGap", "gridColumnGap"]) {
      if (params[key] !== void 0) node[key] = params[key];
    }
    applySizing(node, params);
  }
  function layoutSummary(node) {
    return {
      id: node.id,
      name: node.name,
      layoutMode: node.layoutMode,
      layoutWrap: node.layoutWrap,
      padding: { top: node.paddingTop, right: node.paddingRight, bottom: node.paddingBottom, left: node.paddingLeft },
      itemSpacing: node.itemSpacing,
      counterAxisSpacing: node.counterAxisSpacing,
      primaryAxisAlignItems: node.primaryAxisAlignItems,
      counterAxisAlignItems: node.counterAxisAlignItems,
      layoutSizingHorizontal: node.layoutSizingHorizontal,
      layoutSizingVertical: node.layoutSizingVertical
    };
  }
  async function setAutoLayout(params) {
    const node = asContainer(await getSceneNode(params.nodeId));
    applyAutoLayout(node, params);
    return layoutSummary(node);
  }
  async function setLayoutMode(params) {
    var _a;
    const node = asContainer(await getSceneNode(params.nodeId));
    applyAutoLayout(node, { layoutMode: (_a = params.layoutMode) != null ? _a : "NONE", layoutWrap: params.layoutMode === "HORIZONTAL" ? params.layoutWrap : void 0 });
    return layoutSummary(node);
  }
  async function setPadding(params) {
    const node = asContainer(await getSceneNode(params.nodeId));
    requireAutoLayout(node, "padding");
    applyAutoLayout(node, {
      padding: params.padding,
      paddingTop: params.paddingTop,
      paddingRight: params.paddingRight,
      paddingBottom: params.paddingBottom,
      paddingLeft: params.paddingLeft,
      paddingHorizontal: params.paddingHorizontal,
      paddingVertical: params.paddingVertical
    });
    return layoutSummary(node);
  }
  async function setAxisAlign(params) {
    const node = asContainer(await getSceneNode(params.nodeId));
    requireAutoLayout(node, "揃え");
    applyAutoLayout(node, { primaryAxisAlignItems: params.primaryAxisAlignItems, counterAxisAlignItems: params.counterAxisAlignItems });
    return layoutSummary(node);
  }
  async function setLayoutSizing(params) {
    const node = await getSceneNode(params.nodeId);
    if (node.type === "TEXT") await loadTextNodeFonts(node);
    applySizing(node, params);
    return {
      id: node.id,
      name: node.name,
      layoutSizingHorizontal: "layoutSizingHorizontal" in node ? node.layoutSizingHorizontal : void 0,
      layoutSizingVertical: "layoutSizingVertical" in node ? node.layoutSizingVertical : void 0
    };
  }
  async function setItemSpacing(params) {
    const node = asContainer(await getSceneNode(params.nodeId));
    requireAutoLayout(node, "間隔");
    if (params.itemSpacing === void 0 && params.counterAxisSpacing === void 0) invalid("itemSpacing か counterAxisSpacing を指定してください");
    applyAutoLayout(node, { itemSpacing: params.itemSpacing, counterAxisSpacing: params.counterAxisSpacing });
    return layoutSummary(node);
  }
  var layoutCommands = {
    set_auto_layout: setAutoLayout,
    set_layout_mode: setLayoutMode,
    set_padding: setPadding,
    set_axis_align: setAxisAlign,
    set_layout_sizing: setLayoutSizing,
    set_item_spacing: setItemSpacing
  };

  // src/plugin/commands/text.ts
  function num2(value) {
    return typeof value === "number" && Number.isFinite(value) ? value : void 0;
  }
  function parseLineHeight(value) {
    if (value === "AUTO" || value === "auto") return { unit: "AUTO" };
    if (typeof value === "number") return { unit: "PIXELS", value };
    if (typeof value === "string" && value.endsWith("%")) return { unit: "PERCENT", value: parseFloat(value) };
    if (typeof value === "string" && !Number.isNaN(parseFloat(value))) return { unit: "PIXELS", value: parseFloat(value) };
    if (typeof value === "object" && value !== null && "unit" in value) return value;
    return invalid(`lineHeight は数値（px）/ "150%" / "AUTO" / {value, unit} のどれかです: ${JSON.stringify(value)}`);
  }
  function parseLetterSpacing(value) {
    if (typeof value === "number") return { unit: "PIXELS", value };
    if (typeof value === "string" && value.endsWith("%")) return { unit: "PERCENT", value: parseFloat(value) };
    if (typeof value === "string" && !Number.isNaN(parseFloat(value))) return { unit: "PIXELS", value: parseFloat(value) };
    if (typeof value === "object" && value !== null && "unit" in value) return value;
    return invalid(`letterSpacing は数値（px）/ "2%" / {value, unit} のどれかです: ${JSON.stringify(value)}`);
  }
  function asText(node) {
    if (node.type !== "TEXT") throw new PluginError(`テキストノードではありません: ${node.id} (${node.type})`, "INVALID_PARAMS");
    return node;
  }
  async function applyTextProps(node, params, start, end) {
    var _a, _b;
    await loadTextNodeFonts(node);
    const length = node.characters.length;
    const ranged = start !== void 0 || end !== void 0;
    const s = Math.max(0, start != null ? start : 0);
    const e = Math.min(length, end != null ? end : length);
    if (ranged && (s >= e || length === 0)) invalid(`範囲が空です（start=${s}, end=${e}, 文字数=${length}）`);
    const whole = !ranged || s === 0 && e === length;
    if (params.fontFamily !== void 0 || params.fontStyle !== void 0 || params.fontWeight !== void 0 || params.italic !== void 0) {
      const current = whole ? node.fontName : node.getRangeFontName(s, e);
      const family = (_a = params.fontFamily) != null ? _a : isMixed(current) ? void 0 : current.family;
      if (!family) invalid("範囲内でフォントが混在しているので fontFamily も指定してください");
      const style = params.fontStyle;
      const font = await resolveFont(family, style, num2(params.fontWeight), params.italic === true);
      await loadFont(font);
      if (whole) node.fontName = font;
      else node.setRangeFontName(s, e, font);
    }
    const set = (value, all, range) => {
      if (value === void 0) return;
      if (whole) all(value);
      else range(value);
    };
    set(num2(params.fontSize), (v) => node.fontSize = v, (v) => node.setRangeFontSize(s, e, v));
    if (params.lineHeight !== void 0) {
      const lh = parseLineHeight(params.lineHeight);
      set(lh, (v) => node.lineHeight = v, (v) => node.setRangeLineHeight(s, e, v));
    }
    if (params.letterSpacing !== void 0) {
      const ls = parseLetterSpacing(params.letterSpacing);
      set(ls, (v) => node.letterSpacing = v, (v) => node.setRangeLetterSpacing(s, e, v));
    }
    const color = (_b = params.color) != null ? _b : params.fontColor;
    if (params.fills !== void 0 || color !== void 0) {
      const fills = params.fills !== void 0 ? normalizePaints(params.fills) : [solidPaint(color)];
      set(fills, (v) => node.fills = v, (v) => node.setRangeFills(s, e, v));
    }
    if (params.textCase !== void 0) set(params.textCase, (v) => node.textCase = v, (v) => node.setRangeTextCase(s, e, v));
    if (params.textDecoration !== void 0) {
      set(params.textDecoration, (v) => node.textDecoration = v, (v) => node.setRangeTextDecoration(s, e, v));
    }
    if (params.hyperlink !== void 0) {
      const link = params.hyperlink === null ? null : typeof params.hyperlink === "string" ? { type: "URL", value: params.hyperlink } : params.hyperlink;
      set(link, (v) => node.hyperlink = v, (v) => node.setRangeHyperlink(s, e, v));
    }
    if (typeof params.textStyleId === "string") {
      await loadTextStyleFont(params.textStyleId);
      if (whole) await node.setTextStyleIdAsync(params.textStyleId);
      else await node.setRangeTextStyleIdAsync(s, e, params.textStyleId);
    }
    if (params.listType !== void 0) {
      const list = { type: params.listType };
      if (whole) node.setRangeListOptions(0, length, list);
      else node.setRangeListOptions(s, e, list);
    }
    if (params.textAlignHorizontal !== void 0) node.textAlignHorizontal = params.textAlignHorizontal;
    if (params.textAlignVertical !== void 0) node.textAlignVertical = params.textAlignVertical;
    if (params.textAutoResize !== void 0) node.textAutoResize = params.textAutoResize;
    if (num2(params.paragraphSpacing) !== void 0) node.paragraphSpacing = num2(params.paragraphSpacing);
    if (num2(params.paragraphIndent) !== void 0) node.paragraphIndent = num2(params.paragraphIndent);
    if (params.textTruncation !== void 0) node.textTruncation = params.textTruncation;
    if (params.maxLines !== void 0) {
      if (node.textTruncation !== "ENDING") invalid("maxLines は textTruncation が ENDING のときだけ設定できます");
      node.maxLines = params.maxLines;
    }
    if (params.leadingTrim !== void 0) node.leadingTrim = params.leadingTrim;
  }
  async function setTextContent(params) {
    const node = asText(await getNode(params.nodeId));
    if (params.text === void 0 || params.text === null) invalid("text を指定してください");
    await loadTextNodeFonts(node);
    const before = node.characters;
    node.characters = String(params.text);
    return { id: node.id, name: node.name, previous: before, characters: node.characters, fontName: isMixed(node.fontName) ? "MIXED" : node.fontName };
  }
  async function setMultipleTextContents(params, ctx) {
    const list = params.text;
    if (!Array.isArray(list)) invalid("text に [{ nodeId, text }] の配列を渡してください");
    const results = [];
    let ok = 0;
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      try {
        const node = asText(await getNode(item.nodeId));
        await loadTextNodeFonts(node);
        const originalText = node.characters;
        node.characters = String(item.text);
        results.push({ success: true, nodeId: node.id, originalText, translatedText: node.characters });
        ok++;
      } catch (error) {
        results.push({ success: false, nodeId: item.nodeId, error: error instanceof Error ? error.message : String(error) });
      }
      if ((i + 1) % 20 === 0) ctx.progress({ message: `テキスト ${i + 1}/${list.length}`, processed: i + 1, total: list.length });
    }
    return { success: ok > 0, nodeId: params.nodeId, replacementsApplied: ok, replacementsFailed: list.length - ok, totalReplacements: list.length, results };
  }
  function expandReplacement(template, match) {
    return template.replace(/\$(\$|&|\d{1,2}|<([^>]+)>)/g, (all, token, name) => {
      var _a, _b, _c;
      if (token === "$") return "$";
      if (token === "&") return match[0];
      if (name !== void 0) return (_b = (_a = match.groups) == null ? void 0 : _a[name]) != null ? _b : "";
      const index = Number(token);
      return index < match.length ? (_c = match[index]) != null ? _c : "" : all;
    });
  }
  function findRanges(text, find, opts, replacement) {
    const ranges = [];
    if (opts.regex) {
      const re = new RegExp(find, `g${opts.caseSensitive ? "" : "i"}`);
      let m;
      while (m = re.exec(text)) {
        if (m[0] === "") {
          re.lastIndex++;
          continue;
        }
        ranges.push({ start: m.index, end: m.index + m[0].length, text: expandReplacement(replacement, m) });
        if (!opts.all) break;
      }
      return ranges;
    }
    const haystack = opts.caseSensitive ? text : text.toLowerCase();
    const needle = opts.caseSensitive ? find : find.toLowerCase();
    let from = 0;
    while (needle && from <= haystack.length) {
      const index = haystack.indexOf(needle, from);
      if (index === -1) break;
      ranges.push({ start: index, end: index + needle.length, text: replacement });
      if (!opts.all) break;
      from = index + needle.length;
    }
    return ranges;
  }
  async function replaceText(params) {
    var _a;
    const root = await getNode((_a = params.nodeId) != null ? _a : figma.currentPage.id);
    const find = params.find;
    if (typeof find !== "string" || find === "") invalid("find を指定してください");
    const replacement = params.replace === void 0 ? "" : String(params.replace);
    const opts = { regex: params.regex === true, caseSensitive: params.caseSensitive !== false, all: params.all !== false };
    const targets = root.type === "TEXT" ? [root] : "findAllWithCriteria" in root ? root.findAllWithCriteria({ types: ["TEXT"] }) : [];
    const changed = [];
    const failed = [];
    for (const node of targets) {
      const ranges = findRanges(node.characters, find, opts, replacement);
      if (!ranges.length) continue;
      try {
        await loadTextNodeFonts(node);
        const before = node.characters;
        for (const range of [...ranges].reverse()) {
          if (range.text) node.insertCharacters(range.end, range.text, "BEFORE");
          node.deleteCharacters(range.start, range.end);
        }
        changed.push({ id: node.id, name: node.name, count: ranges.length, before, after: node.characters });
      } catch (error) {
        failed.push({ id: node.id, name: node.name, error: error instanceof Error ? error.message : String(error) });
      }
    }
    return { nodesChanged: changed.length, replacements: changed.reduce((n, c) => n + c.count, 0), changed, failed };
  }
  async function setTextStyle(params) {
    const node = asText(await getSceneNode(params.nodeId));
    await applyTextProps(node, params, num2(params.start), num2(params.end));
    return {
      id: node.id,
      name: node.name,
      characters: node.characters.length > 200 ? node.characters.slice(0, 200) + "…" : node.characters,
      fontName: isMixed(node.fontName) ? "MIXED" : node.fontName,
      fontSize: isMixed(node.fontSize) ? "MIXED" : node.fontSize
    };
  }
  var textCommands = {
    set_text_content: setTextContent,
    set_multiple_text_contents: setMultipleTextContents,
    replace_text: replaceText,
    set_text_style: setTextStyle
  };

  // src/plugin/commands/create.ts
  function num3(value) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() !== "" && !Number.isNaN(Number(value))) return Number(value);
    return void 0;
  }
  function applyAppearance(node, params) {
    if (params.fills !== void 0 && "fills" in node) node.fills = normalizePaints(params.fills);
    else if (params.fillColor !== void 0 && "fills" in node) node.fills = params.fillColor === null ? [] : [solidPaint(params.fillColor)];
    if (params.strokes !== void 0 && "strokes" in node) node.strokes = normalizePaints(params.strokes);
    else if (params.strokeColor !== void 0 && "strokes" in node) node.strokes = params.strokeColor === null ? [] : [solidPaint(params.strokeColor)];
    if (num3(params.strokeWeight) !== void 0 && "strokeWeight" in node) node.strokeWeight = num3(params.strokeWeight);
    if (typeof params.strokeAlign === "string" && "strokeAlign" in node) node.strokeAlign = params.strokeAlign;
    if (Array.isArray(params.dashPattern) && "dashPattern" in node) node.dashPattern = params.dashPattern;
    if (num3(params.cornerRadius) !== void 0 && "cornerRadius" in node) node.cornerRadius = num3(params.cornerRadius);
    if (params.effects !== void 0 && "effects" in node) node.effects = normalizeEffects(params.effects);
    if (num3(params.opacity) !== void 0 && "opacity" in node) node.opacity = num3(params.opacity);
    if (num3(params.rotation) !== void 0 && "rotation" in node) node.rotation = num3(params.rotation);
    if (typeof params.visible === "boolean") node.visible = params.visible;
    if (typeof params.locked === "boolean") node.locked = params.locked;
    if (typeof params.clipsContent === "boolean" && "clipsContent" in node) node.clipsContent = params.clipsContent;
    if (typeof params.blendMode === "string" && "blendMode" in node) node.blendMode = params.blendMode;
  }
  var PAGE_GAP = 100;
  function placeBesideContent(node, page) {
    let right = -Infinity;
    let top = Infinity;
    for (const child of page.children) {
      if (child === node) continue;
      right = Math.max(right, child.x + child.width);
      top = Math.min(top, child.y);
    }
    if (right === -Infinity) return;
    node.x = right + PAGE_GAP;
    node.y = top;
  }
  async function place(node, params) {
    const parent = await getParent(params.parentId);
    appendTo(parent, node, params.index);
    if (typeof params.layoutPositioning === "string" && "layoutPositioning" in node) {
      node.layoutPositioning = params.layoutPositioning;
    }
    const x = num3(params.x);
    const y = num3(params.y);
    if (x !== void 0) node.x = x;
    if (y !== void 0) node.y = y;
    if (x === void 0 && y === void 0 && parent.type === "PAGE") placeBesideContent(node, parent);
    applySizing(node, params);
  }
  function created(node, extra = {}, warnings = []) {
    var _a;
    return __spreadValues(__spreadValues(__spreadProps(__spreadValues({}, brief(node)), { parentId: (_a = node.parent) == null ? void 0 : _a.id }), extra), warnings.length ? { warnings } : {});
  }
  async function createFrame(params) {
    var _a, _b;
    const frame = figma.createFrame();
    frame.name = typeof params.name === "string" ? params.name : "Frame";
    frame.resize((_a = num3(params.width)) != null ? _a : 100, (_b = num3(params.height)) != null ? _b : 100);
    if (params.fills === void 0 && params.fillColor === void 0) frame.fills = [];
    applyAppearance(frame, params);
    const withoutSizing = __spreadProps(__spreadValues({}, params), { layoutSizingHorizontal: void 0, layoutSizingVertical: void 0 });
    await place(frame, withoutSizing);
    const layoutMode = params.layoutMode;
    if (layoutMode && layoutMode !== "NONE") {
      applyAutoLayout(frame, withoutSizing);
      if (params.layoutSizingHorizontal === void 0) frame.layoutSizingHorizontal = num3(params.width) !== void 0 ? "FIXED" : "HUG";
      if (params.layoutSizingVertical === void 0) frame.layoutSizingVertical = num3(params.height) !== void 0 ? "FIXED" : "HUG";
    }
    applySizing(frame, params);
    const warnings = [...nameWarnings(frame, params.name), ...await instanceWarnings(frame, params.name)];
    return created(frame, { layoutMode: frame.layoutMode }, warnings);
  }
  async function createShape(params) {
    var _a, _b, _c, _d, _e, _f;
    const shape = String((_b = (_a = params.shape) != null ? _a : params.type) != null ? _b : "RECTANGLE").toUpperCase();
    let node;
    switch (shape) {
      case "RECTANGLE":
        node = figma.createRectangle();
        break;
      case "ELLIPSE":
        node = figma.createEllipse();
        if (params.arcData) node.arcData = params.arcData;
        break;
      case "POLYGON":
        node = figma.createPolygon();
        if (num3(params.pointCount)) node.pointCount = num3(params.pointCount);
        break;
      case "STAR":
        node = figma.createStar();
        if (num3(params.pointCount)) node.pointCount = num3(params.pointCount);
        if (num3(params.innerRadius) !== void 0) node.innerRadius = num3(params.innerRadius);
        break;
      case "LINE": {
        const line = figma.createLine();
        line.resize((_d = (_c = num3(params.length)) != null ? _c : num3(params.width)) != null ? _d : 100, 0);
        if (params.strokeColor === void 0 && params.strokes === void 0) line.strokes = [solidPaint("#000000")];
        node = line;
        break;
      }
      default:
        return invalid(`shape は RECTANGLE / ELLIPSE / POLYGON / STAR / LINE のどれかです: ${shape}`);
    }
    node.name = typeof params.name === "string" ? params.name : shape.charAt(0) + shape.slice(1).toLowerCase();
    if (shape !== "LINE") node.resize((_e = num3(params.width)) != null ? _e : 100, (_f = num3(params.height)) != null ? _f : 100);
    applyAppearance(node, params);
    await place(node, params);
    return created(node, {}, nameWarnings(node, params.name));
  }
  var CJK = /[぀-ヿ㐀-鿿＀-￯]/;
  var JAPANESE_FALLBACKS = ["Noto Sans JP", "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic", "Meiryo"];
  async function defaultFont(text, weight, italic, style) {
    if (CJK.test(text)) {
      for (const family of JAPANESE_FALLBACKS) {
        try {
          return await resolveFont(family, style, weight, italic);
        } catch (e) {
        }
      }
    }
    return resolveFont("Inter", style, weight, italic);
  }
  async function createText(params) {
    var _a, _b, _c, _d;
    const text = params.text === void 0 ? "Text" : String(params.text);
    const weight = num3(params.fontWeight);
    const italic = params.italic === true;
    const style = typeof params.fontStyle === "string" ? params.fontStyle : void 0;
    const font = typeof params.fontFamily === "string" && params.fontFamily ? await resolveFont(params.fontFamily, style, weight, italic) : await defaultFont(text, weight, italic, style);
    await loadFont(font);
    const node = figma.createText();
    node.fontName = font;
    node.characters = text;
    node.name = typeof params.name === "string" && params.name ? params.name : text.slice(0, 40) || "Text";
    node.fontSize = (_a = num3(params.fontSize)) != null ? _a : 14;
    const color = (_b = params.fontColor) != null ? _b : params.color;
    node.fills = params.fills !== void 0 ? normalizePaints(params.fills) : [solidPaint(color != null ? color : "#000000")];
    await applyTextProps(node, __spreadProps(__spreadValues({}, params), { fontFamily: void 0, fontStyle: void 0, fontWeight: void 0, fontSize: void 0, fills: void 0, color: void 0 }));
    if (num3(params.width) !== void 0) {
      node.resize(num3(params.width), (_c = num3(params.height)) != null ? _c : node.height);
      node.textAutoResize = (_d = params.textAutoResize) != null ? _d : num3(params.height) !== void 0 ? "NONE" : "HEIGHT";
    }
    applyAppearance(node, __spreadProps(__spreadValues({}, params), { fills: void 0, fillColor: void 0 }));
    await place(node, params);
    return created(node, { characters: node.characters, fontName: node.fontName, fontSize: node.fontSize });
  }
  async function createSection(params) {
    var _a, _b, _c;
    const section = figma.createSection();
    section.name = typeof params.name === "string" ? params.name : "Section";
    section.resizeWithoutConstraints((_a = num3(params.width)) != null ? _a : 100, (_b = num3(params.height)) != null ? _b : 100);
    if (params.fillColor !== void 0 || params.fills !== void 0) applyAppearance(section, { fills: params.fills, fillColor: params.fillColor });
    if (params.parentId) {
      const parent = await getNode(params.parentId);
      if (parent.type !== "SECTION" && parent.type !== "PAGE") invalid("セクションはページか別のセクションの中にしか置けません");
      parent.appendChild(section);
    }
    if (num3(params.x) !== void 0) section.x = num3(params.x);
    if (num3(params.y) !== void 0) section.y = num3(params.y);
    if (num3(params.x) === void 0 && num3(params.y) === void 0 && ((_c = section.parent) == null ? void 0 : _c.type) === "PAGE") placeBesideContent(section, section.parent);
    return created(section, {}, nameWarnings(section, params.name));
  }
  async function createPage(params) {
    const page = figma.createPage();
    page.name = typeof params.name === "string" ? params.name : "Page";
    if (num3(params.index) !== void 0) figma.root.insertChild(num3(params.index), page);
    if (params.switchTo) await figma.setCurrentPageAsync(page);
    return { id: page.id, name: page.name, index: figma.root.children.indexOf(page) };
  }
  async function createFromSvg(params) {
    var _a, _b;
    const svg = params.svg;
    if (typeof svg !== "string" || !svg.includes("<svg")) invalid("svg に SVG の文字列を渡してください");
    const node = figma.createNodeFromSvg(svg);
    if (typeof params.name === "string") node.name = params.name;
    if (num3(params.width) !== void 0 || num3(params.height) !== void 0) {
      const w = (_a = num3(params.width)) != null ? _a : node.width * (num3(params.height) / node.height);
      const h = (_b = num3(params.height)) != null ? _b : node.height * (num3(params.width) / node.width);
      node.resize(w, h);
    }
    await place(node, params);
    return created(node, {}, nameWarnings(node, params.name));
  }
  function toBytes(value) {
    if (value instanceof Uint8Array) return value;
    if (typeof value === "string") return figma.base64Decode(value.replace(/^data:[^,]+,/, ""));
    return invalid("画像（image / imageBase64）を渡してください");
  }
  async function makeImage(params) {
    var _a;
    const bytes = toBytes((_a = params.image) != null ? _a : params.imageBase64);
    try {
      return figma.createImage(bytes);
    } catch (error) {
      throw new PluginError(`Figma が画像を受け付けませんでした（PNG / JPG / GIF / WEBP、4096px 以内）: ${String(error)}`, "INVALID_PARAMS");
    }
  }
  async function createImage(params) {
    var _a;
    const image = await makeImage(params);
    const size = await image.getSizeAsync();
    let width = num3(params.width);
    let height = num3(params.height);
    if (width === void 0 && height === void 0) {
      width = size.width;
      height = size.height;
    } else if (width === void 0) width = height * size.width / size.height;
    else if (height === void 0) height = width * size.height / size.width;
    const rect2 = figma.createRectangle();
    rect2.name = typeof params.name === "string" ? params.name : "Image";
    rect2.resize(width, height);
    rect2.fills = [{ type: "IMAGE", imageHash: image.hash, scaleMode: (_a = params.scaleMode) != null ? _a : "FILL" }];
    applyAppearance(rect2, __spreadProps(__spreadValues({}, params), { fills: void 0, fillColor: void 0 }));
    await place(rect2, params);
    return created(rect2, { imageHash: image.hash, imageWidth: size.width, imageHeight: size.height }, nameWarnings(rect2, params.name));
  }
  async function cloneNode(params) {
    var _a, _b;
    const node = await getSceneNode(params.nodeId);
    const clone = node.clone();
    if (params.parentId) {
      appendTo(await getParent(params.parentId), clone, params.index);
    } else if (node.parent && "insertChild" in node.parent) {
      const parent = node.parent;
      parent.insertChild((_a = num3(params.index)) != null ? _a : parent.children.indexOf(node) + 1, clone);
    }
    if (num3(params.x) !== void 0) clone.x = num3(params.x);
    if (num3(params.y) !== void 0) clone.y = num3(params.y);
    if (num3(params.x) === void 0 && num3(params.y) === void 0 && ((_b = clone.parent) == null ? void 0 : _b.type) === "PAGE") placeBesideContent(clone, clone.parent);
    if (typeof params.name === "string") clone.name = params.name;
    return created(clone);
  }
  async function groupNodes(params) {
    const { nodes, missing } = await getNodes(params.nodeIds);
    if (missing.length) invalid(`見つからないノードがあります: ${missing.join(", ")}`);
    const parent = params.parentId ? await getParent(params.parentId) : nodes[0].parent;
    const group = figma.group(nodes, parent, num3(params.index));
    if (typeof params.name === "string") group.name = params.name;
    return created(group, { childCount: group.children.length }, nameWarnings(group, params.name));
  }
  async function ungroupNode(params) {
    const node = await getSceneNode(params.nodeId);
    if (!("children" in node)) invalid(`子を持つノードではありません: ${node.id} (${node.type})`);
    const children = figma.ungroup(node);
    return { ungrouped: node.id, children: children.map(brief) };
  }
  async function booleanOperation(params) {
    var _a;
    const { nodes, missing } = await getNodes(params.nodeIds);
    if (missing.length) invalid(`見つからないノードがあります: ${missing.join(", ")}`);
    const parent = nodes[0].parent;
    const op = String((_a = params.operation) != null ? _a : "UNION").toUpperCase();
    const fn = { UNION: figma.union, SUBTRACT: figma.subtract, INTERSECT: figma.intersect, EXCLUDE: figma.exclude }[op];
    if (!fn) invalid("operation は UNION / SUBTRACT / INTERSECT / EXCLUDE のどれかです");
    const result = fn.call(figma, nodes, parent);
    if (typeof params.name === "string") result.name = params.name;
    return created(result);
  }
  async function flattenNodes(params) {
    const { nodes, missing } = await getNodes(params.nodeIds);
    if (missing.length) invalid(`見つからないノードがあります: ${missing.join(", ")}`);
    const vector = figma.flatten(nodes);
    if (typeof params.name === "string") vector.name = params.name;
    return created(vector);
  }
  async function deleteNode(params) {
    const node = await getSceneNode(params.nodeId);
    const info = { id: node.id, name: node.name, type: node.type };
    try {
      node.remove();
    } catch (error) {
      throw new PluginError(`削除できません（インスタンスの中の要素は消せません）: ${String(error)}`, "INVALID_PARAMS");
    }
    return info;
  }
  async function deleteMultipleNodes(params) {
    const { nodes, missing } = await getNodes(params.nodeIds);
    const results = missing.map((id) => ({ success: false, nodeId: id, error: "not found" }));
    let deleted = 0;
    for (const node of nodes) {
      try {
        const info = { id: node.id, name: node.name, type: node.type };
        node.remove();
        deleted++;
        results.push({ success: true, nodeId: info.id, nodeInfo: info });
      } catch (error) {
        results.push({ success: false, nodeId: node.id, error: String(error) });
      }
    }
    return { success: deleted > 0, nodesDeleted: deleted, nodesFailed: results.length - deleted, results };
  }
  var createCommands = {
    create_frame: createFrame,
    create_rectangle: (p) => createShape(__spreadProps(__spreadValues({}, p), { shape: "RECTANGLE" })),
    create_ellipse: (p) => createShape(__spreadProps(__spreadValues({}, p), { shape: "ELLIPSE" })),
    create_shape: createShape,
    create_text: createText,
    create_section: createSection,
    create_page: createPage,
    create_from_svg: createFromSvg,
    create_image: createImage,
    clone_node: cloneNode,
    group_nodes: groupNodes,
    ungroup_node: ungroupNode,
    boolean_operation: booleanOperation,
    flatten_nodes: flattenNodes,
    delete_node: deleteNode,
    delete_multiple_nodes: deleteMultipleNodes
  };

  // src/plugin/lib/serialize.ts
  var NameResolver = class {
    constructor() {
      this.styles = /* @__PURE__ */ new Map();
      this.variables = /* @__PURE__ */ new Map();
      this.cachedVariable = (id) => {
        var _a;
        return (_a = this.variables.get(id)) != null ? _a : void 0;
      };
    }
    async style(id) {
      var _a;
      if (!id || isMixed(id)) return isMixed(id) ? "MIXED" : void 0;
      if (!this.styles.has(id)) {
        try {
          const style = await figma.getStyleByIdAsync(id);
          this.styles.set(id, style ? style.name : null);
        } catch (e) {
          this.styles.set(id, null);
        }
      }
      return (_a = this.styles.get(id)) != null ? _a : id;
    }
    async variable(id) {
      var _a;
      if (!this.variables.has(id)) {
        try {
          const variable = await figma.variables.getVariableByIdAsync(id);
          this.variables.set(id, variable ? variable.name : null);
        } catch (e) {
          this.variables.set(id, null);
        }
      }
      return (_a = this.variables.get(id)) != null ? _a : id;
    }
    /** simplifyPaint などの同期処理から引けるよう、先に変数名を読み込んでおく */
    async preloadPaints(paints) {
      var _a;
      for (const paint of paints) {
        if (paint.type === "SOLID" && ((_a = paint.boundVariables) == null ? void 0 : _a.color)) await this.variable(paint.boundVariables.color.id);
      }
    }
  };
  function rect(box) {
    if (!box) return void 0;
    return { x: round(box.x), y: round(box.y), width: round(box.width), height: round(box.height) };
  }
  function lineHeightValue(value) {
    if (isMixed(value)) return "MIXED";
    if (value.unit === "AUTO") return "AUTO";
    if (value.unit === "PIXELS") return round(value.value);
    return `${round(value.value)}%`;
  }
  function letterSpacingValue(value) {
    if (isMixed(value)) return "MIXED";
    if (value.unit === "PIXELS") return round(value.value, 3);
    return `${round(value.value, 3)}%`;
  }
  async function paintsValue(paints, resolver) {
    if (isMixed(paints)) return "MIXED";
    await resolver.preloadPaints(paints);
    return paints.map((p) => simplifyPaint(p, resolver.cachedVariable));
  }
  async function boundVariablesValue(node, resolver) {
    const bound = node.boundVariables;
    if (!bound) return void 0;
    const result = {};
    for (const [field, value] of Object.entries(bound)) {
      if (field === "fills" || field === "strokes" || value === void 0) continue;
      if (Array.isArray(value)) {
        const names = [];
        for (const alias of value) names.push(alias ? await resolver.variable(alias.id) : null);
        result[field] = names;
      } else if (typeof value === "object" && value !== null && "id" in value) {
        result[field] = await resolver.variable(value.id);
      } else if (typeof value === "object" && value !== null) {
        const nested = {};
        for (const [k, v] of Object.entries(value)) {
          if (v && typeof v === "object" && "id" in v) nested[k] = await resolver.variable(v.id);
        }
        result[field] = nested;
      }
    }
    return Object.keys(result).length ? result : void 0;
  }
  function isAutoLayoutParent(node) {
    return !!node && "layoutMode" in node && node.layoutMode !== "NONE";
  }
  async function textValue(node, resolver, withSegments) {
    const fontName = node.fontName;
    const text = { characters: node.characters };
    if (isMixed(fontName)) {
      text.fontFamily = "MIXED";
    } else {
      text.fontFamily = fontName.family;
      text.fontStyle = fontName.style;
    }
    text.fontWeight = isMixed(node.fontWeight) ? "MIXED" : node.fontWeight;
    text.fontSize = isMixed(node.fontSize) ? "MIXED" : round(node.fontSize);
    text.lineHeight = lineHeightValue(node.lineHeight);
    text.letterSpacing = letterSpacingValue(node.letterSpacing);
    text.textAlignHorizontal = node.textAlignHorizontal;
    text.textAlignVertical = node.textAlignVertical;
    text.textAutoResize = node.textAutoResize;
    if (node.textTruncation === "ENDING") {
      text.textTruncation = "ENDING";
      if (node.maxLines) text.maxLines = node.maxLines;
    }
    if (isMixed(node.textCase) || node.textCase !== "ORIGINAL") text.textCase = isMixed(node.textCase) ? "MIXED" : node.textCase;
    if (isMixed(node.textDecoration) || node.textDecoration !== "NONE") {
      text.textDecoration = isMixed(node.textDecoration) ? "MIXED" : node.textDecoration;
    }
    if (node.paragraphSpacing) text.paragraphSpacing = isMixed(node.paragraphSpacing) ? "MIXED" : round(node.paragraphSpacing);
    if (node.paragraphIndent) text.paragraphIndent = isMixed(node.paragraphIndent) ? "MIXED" : round(node.paragraphIndent);
    if (node.leadingTrim && node.leadingTrim !== "NONE") text.leadingTrim = node.leadingTrim;
    const textStyle = await resolver.style(node.textStyleId);
    if (textStyle) text.textStyle = textStyle;
    if (withSegments && node.characters.length > 0) {
      const segments = node.getStyledTextSegments([
        "fontName",
        "fontSize",
        "fontWeight",
        "fills",
        "lineHeight",
        "letterSpacing",
        "textDecoration",
        "textCase",
        "hyperlink",
        "textStyleId",
        "fillStyleId"
      ]);
      if (segments.length > 1) {
        const out = [];
        for (const s of segments) {
          await resolver.preloadPaints(s.fills);
          const segment = {
            start: s.start,
            end: s.end,
            characters: s.characters,
            fontFamily: s.fontName.family,
            fontStyle: s.fontName.style,
            fontWeight: s.fontWeight,
            fontSize: round(s.fontSize),
            lineHeight: lineHeightValue(s.lineHeight),
            letterSpacing: letterSpacingValue(s.letterSpacing),
            fills: s.fills.map((p) => simplifyPaint(p, resolver.cachedVariable))
          };
          if (s.textDecoration !== "NONE") segment.textDecoration = s.textDecoration;
          if (s.textCase !== "ORIGINAL") segment.textCase = s.textCase;
          if (s.hyperlink) segment.hyperlink = s.hyperlink;
          const segStyle = await resolver.style(s.textStyleId);
          if (segStyle) segment.textStyle = segStyle;
          const segFillStyle = await resolver.style(s.fillStyleId);
          if (segFillStyle) segment.fillStyle = segFillStyle;
          out.push(segment);
        }
        text.segments = out;
      }
    }
    return text;
  }
  function layoutContainerValue(node) {
    const layout = {
      mode: node.layoutMode,
      padding: {
        top: round(node.paddingTop),
        right: round(node.paddingRight),
        bottom: round(node.paddingBottom),
        left: round(node.paddingLeft)
      },
      itemSpacing: round(node.itemSpacing),
      primaryAxisAlignItems: node.primaryAxisAlignItems,
      counterAxisAlignItems: node.counterAxisAlignItems,
      sizingHorizontal: node.layoutSizingHorizontal,
      sizingVertical: node.layoutSizingVertical
    };
    if (node.layoutWrap === "WRAP") {
      layout.wrap = "WRAP";
      layout.counterAxisSpacing = node.counterAxisSpacing === null ? "AUTO" : round(node.counterAxisSpacing);
      layout.counterAxisAlignContent = node.counterAxisAlignContent;
    }
    if (node.itemReverseZIndex) layout.itemReverseZIndex = true;
    if (node.strokesIncludedInLayout) layout.strokesIncludedInLayout = true;
    if (node.layoutMode === "GRID") {
      const grid = node;
      for (const key of ["gridRowCount", "gridColumnCount", "gridRowGap", "gridColumnGap"]) {
        if (grid[key] !== void 0) layout[key] = grid[key];
      }
      for (const key of ["gridRowSizes", "gridColumnSizes"]) {
        const sizes = grid[key];
        if (Array.isArray(sizes)) layout[key] = sizes.map((s) => ({ type: s.type, value: s.value }));
      }
    }
    return layout;
  }
  function componentPropertyDefinitionsValue(defs) {
    var _a;
    const result = {};
    for (const [name, def] of Object.entries(defs)) {
      const entry = { type: def.type, defaultValue: def.defaultValue };
      if (def.variantOptions) entry.variantOptions = def.variantOptions;
      if ((_a = def.preferredValues) == null ? void 0 : _a.length) entry.preferredValues = def.preferredValues;
      result[name] = entry;
    }
    return result;
  }
  var Serializer = class {
    constructor(options = {}) {
      this.options = options;
      this.count = 0;
      this.truncated = false;
      this.resolver = new NameResolver();
    }
    async serialize(node, level = 0) {
      var _a, _b, _c;
      this.count++;
      const opts = this.options;
      const out = { id: node.id, name: node.name, type: node.type };
      if (node.type === "DOCUMENT" || node.type === "PAGE") {
        if (node.type === "PAGE") {
          await node.loadAsync();
          out.backgrounds = node.backgrounds.map((p) => simplifyPaint(p));
        }
        await this.children(node, out, level);
        return out;
      }
      const scene = node;
      if (!scene.visible) out.visible = false;
      if ("locked" in scene && scene.locked) out.locked = true;
      if ("x" in scene) {
        out.x = round(scene.x);
        out.y = round(scene.y);
        out.width = round(scene.width);
        out.height = round(scene.height);
      }
      if (level === 0 && "absoluteBoundingBox" in scene) out.absoluteBoundingBox = rect(scene.absoluteBoundingBox);
      if (level === 0 && "absoluteRenderBounds" in scene && scene.absoluteRenderBounds) {
        const render = rect(scene.absoluteRenderBounds);
        const bounds = rect(scene.absoluteBoundingBox);
        if (JSON.stringify(render) !== JSON.stringify(bounds)) out.absoluteRenderBounds = render;
      }
      if ("rotation" in scene && scene.rotation) out.rotation = round(scene.rotation);
      if ("opacity" in scene && scene.opacity !== 1) out.opacity = round(scene.opacity, 3);
      if ("blendMode" in scene && scene.blendMode !== "PASS_THROUGH" && scene.blendMode !== "NORMAL") out.blendMode = scene.blendMode;
      if ("isMask" in scene && scene.isMask) out.isMask = true;
      if ("fills" in scene) {
        const fills = await paintsValue(scene.fills, this.resolver);
        if (fills === "MIXED" || fills.length) out.fills = fills;
        const fillStyle = await this.resolver.style(scene.fillStyleId);
        if (fillStyle) out.fillStyle = fillStyle;
      }
      if ("strokes" in scene && scene.strokes.length) {
        out.strokes = await paintsValue(scene.strokes, this.resolver);
        const geometry = scene;
        if (isMixed(geometry.strokeWeight) && geometry.strokeTopWeight !== void 0) {
          out.strokeWeights = {
            top: geometry.strokeTopWeight,
            right: geometry.strokeRightWeight,
            bottom: geometry.strokeBottomWeight,
            left: geometry.strokeLeftWeight
          };
        } else {
          out.strokeWeight = isMixed(geometry.strokeWeight) ? "MIXED" : round(geometry.strokeWeight);
        }
        out.strokeAlign = geometry.strokeAlign;
        if ((_a = geometry.dashPattern) == null ? void 0 : _a.length) out.dashPattern = geometry.dashPattern;
        if ("strokeCap" in scene && scene.strokeCap !== "NONE") out.strokeCap = scene.strokeCap;
        const strokeStyle = await this.resolver.style(geometry.strokeStyleId);
        if (strokeStyle) out.strokeStyle = strokeStyle;
      }
      if ("cornerRadius" in scene) {
        const corners = scene;
        if (isMixed(corners.cornerRadius) && corners.topLeftRadius !== void 0) {
          out.cornerRadii = {
            topLeft: round(corners.topLeftRadius),
            topRight: round(corners.topRightRadius),
            bottomRight: round(corners.bottomRightRadius),
            bottomLeft: round(corners.bottomLeftRadius)
          };
        } else if (!isMixed(corners.cornerRadius) && corners.cornerRadius) {
          out.cornerRadius = round(corners.cornerRadius);
        }
        if (corners.cornerSmoothing) out.cornerSmoothing = round(corners.cornerSmoothing, 3);
      }
      if ("effects" in scene && scene.effects.length) {
        out.effects = scene.effects.map(simplifyEffect);
        const effectStyle = await this.resolver.style(scene.effectStyleId);
        if (effectStyle) out.effectStyle = effectStyle;
      }
      if ("layoutMode" in scene && scene.layoutMode !== "NONE") {
        out.layout = layoutContainerValue(scene);
      }
      if (isAutoLayoutParent(scene.parent)) {
        const child = scene;
        if (child.layoutPositioning === "ABSOLUTE") out.layoutPositioning = "ABSOLUTE";
        if ("layoutSizingHorizontal" in child && !out.layout) {
          out.layoutSizingHorizontal = child.layoutSizingHorizontal;
          out.layoutSizingVertical = child.layoutSizingVertical;
        }
        if (child.layoutGrow) out.layoutGrow = child.layoutGrow;
        if (child.layoutAlign && child.layoutAlign !== "INHERIT") out.layoutAlign = child.layoutAlign;
      }
      if ("constraints" in scene && (!isAutoLayoutParent(scene.parent) || scene.layoutPositioning === "ABSOLUTE")) {
        const c = scene.constraints;
        if (c.horizontal !== "MIN" || c.vertical !== "MIN") out.constraints = c;
      }
      if ("minWidth" in scene) {
        const sized = scene;
        if (sized.minWidth !== null) out.minWidth = sized.minWidth;
        if (sized.maxWidth !== null) out.maxWidth = sized.maxWidth;
        if (sized.minHeight !== null) out.minHeight = sized.minHeight;
        if (sized.maxHeight !== null) out.maxHeight = sized.maxHeight;
      }
      if ("clipsContent" in scene && (scene.type === "FRAME" || scene.type === "COMPONENT" || scene.type === "INSTANCE" || scene.type === "COMPONENT_SET")) {
        out.clipsContent = scene.clipsContent;
      }
      if ("layoutGrids" in scene && scene.layoutGrids.length) out.layoutGrids = scene.layoutGrids;
      if (scene.type === "TEXT") out.text = await textValue(scene, this.resolver, opts.textSegments !== false);
      const safely2 = (read) => {
        try {
          return read();
        } catch (error) {
          return { error: error instanceof Error ? error.message : String(error) };
        }
      };
      if (scene.type === "COMPONENT_SET") {
        if (scene.description) out.description = scene.description;
        out.key = scene.key;
        out.componentPropertyDefinitions = safely2(() => componentPropertyDefinitionsValue(scene.componentPropertyDefinitions));
      } else if (scene.type === "COMPONENT") {
        if (scene.description) out.description = scene.description;
        out.key = scene.key;
        if (((_b = scene.parent) == null ? void 0 : _b.type) === "COMPONENT_SET") {
          out.variantProperties = safely2(() => scene.variantProperties);
        } else {
          out.componentPropertyDefinitions = safely2(() => componentPropertyDefinitionsValue(scene.componentPropertyDefinitions));
        }
      } else if (scene.type === "INSTANCE") {
        const main = await scene.getMainComponentAsync();
        if (main) {
          const component = { id: main.id, name: main.name, key: main.key, remote: main.remote };
          if (((_c = main.parent) == null ? void 0 : _c.type) === "COMPONENT_SET") component.set = { id: main.parent.id, name: main.parent.name };
          out.mainComponent = component;
        }
        const props = safely2(() => {
          const values = {};
          for (const [name, prop] of Object.entries(scene.componentProperties)) values[name] = prop.value;
          return values;
        });
        if (Object.keys(props).length) out.componentProperties = props;
        if (scene.overrides.length) out.overriddenLayers = scene.overrides.length;
      }
      const variables = await boundVariablesValue(scene, this.resolver);
      if (variables) out.boundVariables = variables;
      if ("annotations" in scene && scene.annotations.length) {
        out.annotations = scene.annotations.map((a) => ({ label: a.labelMarkdown || a.label, categoryId: a.categoryId, properties: a.properties }));
      }
      if ("reactions" in scene && scene.reactions.length) out.reactionCount = scene.reactions.length;
      if (scene.type === "VECTOR" || scene.type === "BOOLEAN_OPERATION" || scene.type === "STAR" || scene.type === "POLYGON" || scene.type === "LINE") {
        out.vector = true;
        if (scene.type === "BOOLEAN_OPERATION") out.booleanOperation = scene.booleanOperation;
        if (scene.type === "POLYGON" || scene.type === "STAR") out.pointCount = scene.pointCount;
      }
      if ("children" in scene && Array.isArray(scene.children)) await this.children(scene, out, level);
      return out;
    }
    async children(node, out, level) {
      var _a, _b;
      const depth2 = (_a = this.options.depth) != null ? _a : -1;
      const kids = node.children.filter((child) => this.options.includeHidden !== false || child.visible);
      if (kids.length === 0) return;
      if (depth2 !== -1 && level >= depth2) {
        out.childCount = kids.length;
        return;
      }
      const max = (_b = this.options.maxNodes) != null ? _b : Infinity;
      const children = [];
      for (const child of kids) {
        if (this.count >= max) {
          this.truncated = true;
          out.childCount = kids.length;
          break;
        }
        children.push(await this.serialize(child, level + 1));
        if (this.count % 300 === 0) await new Promise((r) => setTimeout(r, 0));
      }
      out.children = children;
    }
  };
  async function serializeNode(node, options = {}) {
    const serializer = new Serializer(options);
    const result = await serializer.serialize(node);
    if (serializer.truncated) result.truncated = `maxNodes（${options.maxNodes}）で打ち切りました。depth を下げるか子ノードを個別に読んでください`;
    return result;
  }

  // src/plugin/lib/raw.ts
  var ALWAYS = /* @__PURE__ */ new Set(["id", "name", "type", "children"]);
  function pruneRaw(node, options, level = 0) {
    var _a, _b;
    if (typeof node !== "object" || node === null) return node;
    const source = node;
    const keep = options.fields ? /* @__PURE__ */ new Set([...options.fields, ...ALWAYS]) : null;
    const omit = new Set((_a = options.omit) != null ? _a : []);
    const out = {};
    for (const [key, value] of Object.entries(source)) {
      if (key === "children") continue;
      if (keep && !keep.has(key)) continue;
      if (omit.has(key)) continue;
      out[key] = value;
    }
    const children = source.children;
    if (Array.isArray(children)) {
      const depth2 = (_b = options.depth) != null ? _b : -1;
      const visible = options.includeHidden === false ? children.filter((c) => c.visible !== false) : children;
      if (depth2 !== -1 && level >= depth2) out.childCount = visible.length;
      else out.children = visible.map((child) => pruneRaw(child, options, level + 1));
    }
    return out;
  }

  // src/plugin/commands/read.ts
  function serializeOptions(params) {
    return {
      depth: typeof params.depth === "number" ? params.depth : -1,
      includeHidden: params.includeHidden !== false,
      textSegments: params.textSegments !== false,
      maxNodes: typeof params.maxNodes === "number" ? params.maxNodes : 2e4
    };
  }
  async function getDocumentInfo() {
    var _a;
    const page = figma.currentPage;
    await page.loadAsync();
    return {
      fileName: figma.root.name,
      fileKey: (_a = figma.fileKey) != null ? _a : null,
      editorType: figma.editorType,
      currentPage: { id: page.id, name: page.name, childCount: page.children.length },
      pages: figma.root.children.map((p) => ({ id: p.id, name: p.name, current: p.id === page.id })),
      children: page.children.map(brief),
      selection: page.selection.map((n) => ({ id: n.id, name: n.name, type: n.type }))
    };
  }
  async function getSelection(params) {
    const selection = figma.currentPage.selection;
    const result = {
      page: { id: figma.currentPage.id, name: figma.currentPage.name },
      selectionCount: selection.length
    };
    if (params.detail) {
      const out = [];
      for (const node of selection) out.push(await serializeNode(node, serializeOptions(params)));
      result.selection = out;
    } else {
      result.selection = selection.map((n) => __spreadProps(__spreadValues({}, brief(n)), { path: nodePath(n), visible: n.visible }));
    }
    return result;
  }
  async function readMyDesign(params) {
    const selection = figma.currentPage.selection;
    if (selection.length === 0) {
      throw new PluginError("Figma で何も選択されていません。読みたいレイヤーを選択してから呼んでください", "INVALID_PARAMS");
    }
    const out = [];
    for (const node of selection) out.push({ nodeId: node.id, document: await serializeNode(node, serializeOptions(params)) });
    return out;
  }
  async function getNodeInfo(params) {
    const node = await getNode(params.nodeId);
    return serializeNode(node, serializeOptions(params));
  }
  async function getNodesInfo(params) {
    const { nodes, missing } = await getNodes(params.nodeIds);
    const out = [];
    for (const node of nodes) out.push(await serializeNode(node, serializeOptions(params)));
    return missing.length ? { nodes: out, missing } : out;
  }
  async function getNodeRaw(params) {
    const node = await getSceneNode(params.nodeId);
    const exported = await node.exportAsync({ format: "JSON_REST_V1" });
    const document = pruneRaw(exported.document, {
      depth: typeof params.depth === "number" ? params.depth : -1,
      fields: Array.isArray(params.fields) ? params.fields : void 0,
      omit: Array.isArray(params.omit) ? params.omit : void 0,
      includeHidden: params.includeHidden !== false
    });
    if (params.includeDefinitions) {
      return { document, components: exported.components, componentSets: exported.componentSets, styles: exported.styles };
    }
    return document;
  }
  async function getNodeCss(params) {
    const root = await getSceneNode(params.nodeId);
    const maxDepth = typeof params.depth === "number" ? params.depth : 0;
    const includeHidden = params.includeHidden === true;
    const out = [];
    async function visit(node, level) {
      if (!includeHidden && !node.visible) return;
      out.push({ id: node.id, name: node.name, type: node.type, depth: level, css: await node.getCSSAsync() });
      if ((maxDepth === -1 || level < maxDepth) && "children" in node) {
        for (const child of node.children) await visit(child, level + 1);
      }
    }
    await visit(root, 0);
    return maxDepth === 0 ? out[0] : out;
  }
  function makeNameMatcher(name) {
    if (typeof name !== "string" || name === "") return null;
    const regex = name.match(/^\/(.+)\/([a-z]*)$/);
    if (regex) {
      const re = new RegExp(regex[1], regex[2]);
      return (value) => re.test(value);
    }
    const needle = name.toLowerCase();
    return (value) => value.toLowerCase().includes(needle);
  }
  function makeVisibility(root) {
    const cache2 = /* @__PURE__ */ new Map();
    const visible = (node) => {
      if (node === root || node.type === "PAGE" || node.type === "DOCUMENT") return true;
      const hit = cache2.get(node.id);
      if (hit !== void 0) return hit;
      const self = node.visible !== false && (!node.parent || visible(node.parent));
      cache2.set(node.id, self);
      return self;
    };
    return visible;
  }
  async function findNodes(params, ctx) {
    const nameMatch = makeNameMatcher(params.name);
    const textMatch = makeNameMatcher(params.text);
    const types = Array.isArray(params.types) && params.types.length ? params.types : null;
    const limit = typeof params.limit === "number" ? params.limit : 200;
    const visibleOnly = params.visibleOnly === true;
    if (!nameMatch && !textMatch && !types) invalid("name / text / types のどれかを指定してください");
    let roots;
    if (params.rootId) roots = [await getNode(params.rootId)];
    else if (params.allPages) {
      await figma.loadAllPagesAsync();
      roots = [...figma.root.children];
    } else roots = [figma.currentPage];
    const results = [];
    let scanned = 0;
    let truncated = false;
    for (const root of roots) {
      if (root.type === "PAGE") await root.loadAsync();
      const visible = makeVisibility(root);
      const searchTypes = textMatch ? ["TEXT"] : types;
      const container = root;
      if (!("findAll" in container)) continue;
      const candidates = searchTypes ? container.findAllWithCriteria({ types: searchTypes }) : container.findAll();
      for (const node of candidates) {
        scanned++;
        await yieldEvery(scanned, 500);
        if (types && !types.includes(node.type)) continue;
        if (nameMatch && !nameMatch(node.name)) continue;
        if (textMatch && !(node.type === "TEXT" && textMatch(node.characters))) continue;
        if (visibleOnly && !visible(node)) continue;
        if (results.length >= limit) {
          truncated = true;
          break;
        }
        const item = __spreadProps(__spreadValues({}, brief(node)), { path: nodePath(node) });
        if (roots.length > 1) item.page = root.name;
        if (node.type === "TEXT") item.characters = node.characters.length > 200 ? node.characters.slice(0, 200) + "…" : node.characters;
        if (!node.visible) item.visible = false;
        results.push(item);
      }
      ctx.progress({ message: `${root.name}: ${results.length} 件`, processed: scanned });
      if (truncated) break;
    }
    return { count: results.length, truncated, limit, nodes: results };
  }
  async function scanTextNodes(params, ctx) {
    var _a;
    const root = await getNode((_a = params.nodeId) != null ? _a : figma.currentPage.id);
    const visibleOnly = params.visibleOnly !== false;
    const visible = makeVisibility(root);
    const list = [];
    if (root.type === "TEXT") list.push(root);
    if ("findAllWithCriteria" in root) list.push(...root.findAllWithCriteria({ types: ["TEXT"] }));
    const textNodes = [];
    let index = 0;
    for (const node of list) {
      index++;
      await yieldEvery(index, 300);
      if (visibleOnly && !visible(node)) continue;
      const font = node.fontName;
      const box = node.absoluteBoundingBox;
      textNodes.push({
        id: node.id,
        name: node.name,
        characters: node.characters,
        fontFamily: isMixed(font) ? "MIXED" : font.family,
        fontStyle: isMixed(font) ? "MIXED" : font.style,
        fontSize: isMixed(node.fontSize) ? "MIXED" : node.fontSize,
        x: box ? round(box.x) : round(node.x),
        y: box ? round(box.y) : round(node.y),
        width: round(node.width),
        height: round(node.height),
        path: nodePath(node)
      });
      if (index % 500 === 0) ctx.progress({ message: `テキスト ${index}/${list.length}`, processed: index, total: list.length });
    }
    return { success: true, count: textNodes.length, textNodes };
  }
  async function scanNodesByTypes(params) {
    var _a;
    const root = await getNode((_a = params.nodeId) != null ? _a : figma.currentPage.id);
    const types = params.types;
    if (!Array.isArray(types) || types.length === 0) invalid('types を指定してください（例: ["COMPONENT", "FRAME"]）');
    const visibleOnly = params.visibleOnly !== false;
    const visible = makeVisibility(root);
    const found = "findAllWithCriteria" in root ? root.findAllWithCriteria({ types }) : [];
    const matchingNodes = found.filter((n) => !visibleOnly || visible(n)).map((n) => ({ id: n.id, name: n.name, type: n.type, bbox: { x: round(n.x), y: round(n.y), width: round(n.width), height: round(n.height) }, path: nodePath(n) }));
    return { success: true, count: matchingNodes.length, matchingNodes, searchedTypes: types };
  }
  async function getStyles() {
    const resolver = new NameResolver();
    const [paints, texts, effects, grids] = await Promise.all([
      figma.getLocalPaintStylesAsync(),
      figma.getLocalTextStylesAsync(),
      figma.getLocalEffectStylesAsync(),
      figma.getLocalGridStylesAsync()
    ]);
    const colors = [];
    for (const style of paints) {
      await resolver.preloadPaints(style.paints);
      colors.push({
        id: style.id,
        name: style.name,
        key: style.key,
        description: style.description || void 0,
        paints: style.paints.map((p) => simplifyPaint(p, resolver.cachedVariable))
      });
    }
    return {
      colors,
      texts: texts.map((style) => ({
        id: style.id,
        name: style.name,
        key: style.key,
        description: style.description || void 0,
        fontFamily: style.fontName.family,
        fontStyle: style.fontName.style,
        fontSize: style.fontSize,
        lineHeight: lineHeightValue(style.lineHeight),
        letterSpacing: letterSpacingValue(style.letterSpacing),
        textCase: style.textCase,
        textDecoration: style.textDecoration,
        paragraphSpacing: style.paragraphSpacing,
        paragraphIndent: style.paragraphIndent,
        leadingTrim: style.leadingTrim
      })),
      effects: effects.map((style) => ({ id: style.id, name: style.name, key: style.key, effects: style.effects.map(simplifyEffect) })),
      grids: grids.map((style) => ({ id: style.id, name: style.name, key: style.key, layoutGrids: style.layoutGrids }))
    };
  }
  function variableValue(value, names) {
    var _a;
    if (typeof value === "object" && value !== null) {
      if ("type" in value && value.type === "VARIABLE_ALIAS") return { alias: (_a = names.get(value.id)) != null ? _a : value.id, aliasId: value.id };
      if ("r" in value) return toHex(value);
    }
    return value;
  }
  async function getVariables(params) {
    var _a, _b;
    const collections = await figma.variables.getLocalVariableCollectionsAsync();
    const filter = typeof params.collection === "string" ? params.collection.toLowerCase() : null;
    const all = await figma.variables.getLocalVariablesAsync();
    const names = new Map(all.map((v) => [v.id, v.name]));
    const byId = new Map(all.map((v) => [v.id, v]));
    const out = [];
    for (const collection of collections) {
      if (filter && !collection.name.toLowerCase().includes(filter) && collection.id !== params.collection) continue;
      const modeName = new Map(collection.modes.map((m) => [m.modeId, m.name]));
      const variables = [];
      for (const id of collection.variableIds) {
        const variable = (_a = byId.get(id)) != null ? _a : await figma.variables.getVariableByIdAsync(id);
        if (!variable) continue;
        const values = {};
        for (const [modeId, value] of Object.entries(variable.valuesByMode)) {
          values[(_b = modeName.get(modeId)) != null ? _b : modeId] = variableValue(value, names);
        }
        const entry = { id: variable.id, name: variable.name, type: variable.resolvedType, values };
        if (variable.description) entry.description = variable.description;
        if (params.includeScopes) entry.scopes = variable.scopes;
        if (Object.keys(variable.codeSyntax).length) entry.codeSyntax = variable.codeSyntax;
        variables.push(entry);
      }
      out.push({
        id: collection.id,
        name: collection.name,
        modes: collection.modes.map((m) => ({ id: m.modeId, name: m.name })),
        defaultMode: modeName.get(collection.defaultModeId),
        variables
      });
    }
    const result = { collections: out };
    if (params.includeLibraries) {
      try {
        result.libraryCollections = await figma.teamLibrary.getAvailableLibraryVariableCollectionsAsync();
      } catch (error) {
        result.libraryCollections = { error: String(error) };
      }
    }
    return toPlain(result);
  }
  async function getLocalComponents(params, ctx) {
    var _a;
    ctx.progress({ message: "全ページを読み込んでいます" });
    await figma.loadAllPagesAsync();
    const nameMatch = makeNameMatcher(params.name);
    const found = figma.root.findAllWithCriteria({ types: ["COMPONENT", "COMPONENT_SET"] });
    const components = [];
    const componentSets = [];
    for (const node of found) {
      if (nameMatch && !nameMatch(node.name) && !(node.parent && nameMatch(node.parent.name))) continue;
      const page = pageOf(node);
      if (node.type === "COMPONENT_SET") {
        const set = { id: node.id, name: node.name, key: node.key, page: page == null ? void 0 : page.name, variantCount: node.children.length };
        if (node.description) set.description = node.description;
        if (params.includeProperties) set.componentPropertyDefinitions = safely(() => toPlain(node.componentPropertyDefinitions));
        componentSets.push(set);
      } else {
        const item = { id: node.id, name: node.name, key: node.key, page: page == null ? void 0 : page.name };
        if (((_a = node.parent) == null ? void 0 : _a.type) === "COMPONENT_SET") item.componentSet = node.parent.name;
        else if (params.includeProperties) item.componentPropertyDefinitions = safely(() => toPlain(node.componentPropertyDefinitions));
        if (node.description) item.description = node.description;
        components.push(item);
      }
    }
    return { count: components.length, components, componentSets };
  }
  function safely(read) {
    try {
      return read();
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }
  async function resolveInstance(params) {
    var _a;
    if (params.instanceNodeId || params.nodeId) {
      const node = await getNode((_a = params.instanceNodeId) != null ? _a : params.nodeId);
      if (node.type !== "INSTANCE") throw new PluginError(`インスタンスではありません: ${node.id} (${node.type})`, "INVALID_PARAMS");
      return node;
    }
    const instance = figma.currentPage.selection.find((n) => n.type === "INSTANCE");
    if (!instance) throw new PluginError("インスタンスを選択するか instanceNodeId を指定してください", "INVALID_PARAMS");
    return instance;
  }
  async function getInstanceOverrides(params) {
    var _a, _b;
    const instance = await resolveInstance(params);
    const main = await instance.getMainComponentAsync();
    return {
      success: true,
      sourceInstanceId: instance.id,
      name: instance.name,
      mainComponentId: (_a = main == null ? void 0 : main.id) != null ? _a : null,
      mainComponentName: (_b = main == null ? void 0 : main.name) != null ? _b : null,
      componentProperties: safely(() => toPlain(instance.componentProperties)),
      overridesCount: instance.overrides.length,
      overrides: instance.overrides.map((o) => ({ id: o.id, overriddenFields: o.overriddenFields }))
    };
  }
  async function getAnnotations(params) {
    const includeCategories = params.includeCategories !== false;
    const categories = includeCategories ? await figma.annotations.getAnnotationCategoriesAsync() : [];
    const categoryLabel = new Map(categories.map((c) => [c.id, c.label]));
    const collect = (root2) => {
      const out = [];
      const visit = (node) => {
        if ("annotations" in node && node.annotations.length) {
          out.push({
            nodeId: node.id,
            name: node.name,
            annotations: node.annotations.map((a) => __spreadProps(__spreadValues({}, toPlain(a)), {
              category: a.categoryId ? categoryLabel.get(a.categoryId) : void 0
            }))
          });
        }
        if ("children" in node) for (const child of node.children) visit(child);
      };
      visit(root2);
      return out;
    };
    const root = params.nodeId ? await getNode(params.nodeId) : figma.currentPage;
    const result = { annotatedNodes: collect(root) };
    if (includeCategories) result.categories = categories.map((c) => ({ id: c.id, label: c.label, color: c.color, isPreset: c.isPreset }));
    return result;
  }
  async function getReactions(params) {
    const { nodes, missing } = await getNodes(params.nodeIds);
    const found = [];
    const visit = (node, depth2) => {
      if ("reactions" in node && node.reactions.length) {
        found.push({ id: node.id, name: node.name, type: node.type, depth: depth2, path: nodePath(node), reactions: toPlain(node.reactions) });
      }
      if ("children" in node) for (const child of node.children) visit(child, depth2 + 1);
    };
    for (const node of nodes) visit(node, 0);
    return { nodesCount: nodes.length, nodesWithReactions: found.length, nodes: found, missing };
  }
  var MIME = { PNG: "image/png", JPG: "image/jpeg", SVG: "image/svg+xml", PDF: "application/pdf" };
  async function exportNodeAsImage(params) {
    var _a;
    const node = await getSceneNode(params.nodeId);
    const format2 = String((_a = params.format) != null ? _a : "PNG").toUpperCase();
    if (!MIME[format2]) invalid(`format は PNG / JPG / SVG / PDF のどれかです: ${format2}`);
    const base = {};
    if (params.contentsOnly !== void 0) base.contentsOnly = params.contentsOnly;
    if (params.useAbsoluteBounds !== void 0) base.useAbsoluteBounds = params.useAbsoluteBounds;
    if (format2 === "SVG") {
      const svg = await node.exportAsync(__spreadProps(__spreadValues({}, base), {
        format: "SVG_STRING",
        svgOutlineText: params.svgOutlineText !== false,
        svgIdAttribute: params.svgIdAttribute === true,
        svgSimplifyStroke: params.svgSimplifyStroke !== false
      }));
      return { nodeId: node.id, name: node.name, format: format2, mimeType: MIME.SVG, svg };
    }
    let constraint;
    if (format2 === "PDF") constraint = void 0;
    else if (typeof params.width === "number") constraint = { type: "WIDTH", value: params.width };
    else if (typeof params.height === "number") constraint = { type: "HEIGHT", value: params.height };
    else constraint = { type: "SCALE", value: typeof params.scale === "number" ? params.scale : 1 };
    const settings2 = __spreadValues(__spreadProps(__spreadValues({}, base), { format: format2 }), constraint ? { constraint } : {});
    const bytes = await node.exportAsync(settings2);
    return {
      nodeId: node.id,
      name: node.name,
      format: format2,
      mimeType: MIME[format2],
      width: round(node.width),
      height: round(node.height),
      scale: (constraint == null ? void 0 : constraint.type) === "SCALE" ? constraint.value : void 0,
      byteLength: bytes.byteLength,
      bytes
    };
  }
  async function getFonts(params) {
    var _a;
    const fonts = await listFonts();
    const query = typeof params.query === "string" ? params.query.toLowerCase() : "";
    const families = /* @__PURE__ */ new Map();
    for (const font of fonts) {
      const family = font.fontName.family;
      if (query && !family.toLowerCase().includes(query)) continue;
      const styles = (_a = families.get(family)) != null ? _a : [];
      styles.push(font.fontName.style);
      families.set(family, styles);
    }
    const limit = typeof params.limit === "number" ? params.limit : 300;
    const list = [...families.entries()].slice(0, limit).map(([family, styles]) => ({ family, styles }));
    return { totalFamilies: families.size, truncated: families.size > list.length, families: list };
  }
  async function setCurrentPage(params) {
    var _a;
    let page;
    if (params.pageId) {
      const node = await getNode(params.pageId);
      if (node.type !== "PAGE") invalid(`ページの ID ではありません: ${node.id} (${node.type})`);
      page = node;
    } else if (typeof params.pageName === "string") {
      const name = params.pageName.toLowerCase();
      page = (_a = figma.root.children.find((p) => p.name.toLowerCase() === name)) != null ? _a : figma.root.children.find((p) => p.name.toLowerCase().includes(name));
    }
    if (!page) invalid("pageId か pageName で開くページを指定してください");
    await figma.setCurrentPageAsync(page);
    return { id: page.id, name: page.name };
  }
  async function setFocus(params) {
    const node = await getSceneNode(params.nodeId);
    const page = pageOf(node);
    if (page && page !== figma.currentPage) await figma.setCurrentPageAsync(page);
    figma.currentPage.selection = [node];
    figma.viewport.scrollAndZoomIntoView([node]);
    return { success: true, id: node.id, name: node.name, page: page == null ? void 0 : page.name, message: `Focused on node "${node.name}"` };
  }
  async function setSelections(params) {
    const { nodes, missing } = await getNodes(params.nodeIds);
    if (nodes.length === 0) throw new PluginError(`ノードが見つかりません: ${missing.join(", ")}`, "NOT_FOUND");
    const page = pageOf(nodes[0]);
    if (page && page !== figma.currentPage) await figma.setCurrentPageAsync(page);
    const onPage = nodes.filter((n) => pageOf(n) === figma.currentPage);
    const otherPages = nodes.filter((n) => pageOf(n) !== figma.currentPage).map((n) => n.id);
    figma.currentPage.selection = onPage;
    figma.viewport.scrollAndZoomIntoView(onPage);
    return {
      success: true,
      count: onPage.length,
      selectedNodes: onPage.map((n) => ({ id: n.id, name: n.name })),
      notFoundIds: missing,
      skippedOtherPageIds: otherPages
    };
  }
  async function notify(params) {
    var _a;
    const message = String((_a = params.message) != null ? _a : "");
    if (!message) invalid("message を指定してください");
    figma.notify(message, { timeout: typeof params.timeout === "number" ? params.timeout : 4e3, error: params.error === true });
    return { success: true };
  }
  var readCommands = {
    get_document_info: getDocumentInfo,
    get_selection: getSelection,
    read_my_design: readMyDesign,
    get_node_info: getNodeInfo,
    get_nodes_info: getNodesInfo,
    get_node_raw: getNodeRaw,
    get_node_css: getNodeCss,
    find_nodes: findNodes,
    scan_text_nodes: scanTextNodes,
    scan_nodes_by_types: scanNodesByTypes,
    get_styles: getStyles,
    get_variables: getVariables,
    get_local_components: getLocalComponents,
    get_instance_overrides: getInstanceOverrides,
    get_annotations: getAnnotations,
    get_reactions: getReactions,
    export_node_as_image: exportNodeAsImage,
    get_fonts: getFonts,
    set_current_page: setCurrentPage,
    set_focus: setFocus,
    set_selections: setSelections,
    notify
  };

  // src/plugin/commands/components.ts
  async function resolveComponent(params) {
    if (params.componentId) {
      const node = await getNode(params.componentId);
      if (node.type === "COMPONENT") return node;
      if (node.type === "COMPONENT_SET") return node.defaultVariant;
      if (node.type === "INSTANCE") {
        const main = await node.getMainComponentAsync();
        if (main) return main;
      }
      throw new PluginError(`コンポーネントではありません: ${node.id} (${node.type})。get_local_components で ID を調べられます`, "INVALID_PARAMS");
    }
    if (typeof params.componentKey === "string" && params.componentKey) {
      try {
        return await figma.importComponentByKeyAsync(params.componentKey);
      } catch (e) {
        try {
          const set = await figma.importComponentSetByKeyAsync(params.componentKey);
          return set.defaultVariant;
        } catch (error) {
          throw new PluginError(`ライブラリからコンポーネントを読み込めません（key=${params.componentKey}）: ${String(error)}`, "NOT_FOUND");
        }
      }
    }
    return invalid("componentId（ローカル）か componentKey（公開ライブラリ）を指定してください");
  }
  function mapPropertyNames(instance, properties) {
    const keys = Object.keys(instance.componentProperties);
    const mapped = {};
    const unknown = [];
    for (const [name, value] of Object.entries(properties)) {
      const exact = keys.find((k) => k === name);
      const loose = exact != null ? exact : keys.find((k) => k.split("#")[0].toLowerCase() === name.toLowerCase());
      if (!loose) {
        unknown.push(name);
        continue;
      }
      mapped[loose] = value;
    }
    if (unknown.length) {
      invalid(`このインスタンスにないプロパティです: ${unknown.join(", ")}。使えるプロパティ: ${keys.join(", ")}`);
    }
    return mapped;
  }
  async function createComponentInstance(params) {
    var _a, _b;
    let component = await resolveComponent(params);
    const variant = params.variant;
    if (variant && ((_a = component.parent) == null ? void 0 : _a.type) === "COMPONENT_SET") {
      const match = component.parent.children.find((child) => {
        var _a2;
        const props = (_a2 = child.variantProperties) != null ? _a2 : {};
        return Object.entries(variant).every(([k, v]) => props[k] === v);
      });
      if (!match) invalid(`指定のバリアントが見つかりません: ${JSON.stringify(variant)}`);
      component = match;
    }
    const instance = component.createInstance();
    await place(instance, params);
    if (params.properties) instance.setProperties(mapPropertyNames(instance, params.properties));
    if (typeof params.name === "string") instance.name = params.name;
    return __spreadProps(__spreadValues({}, brief(instance)), { parentId: (_b = instance.parent) == null ? void 0 : _b.id, mainComponentId: component.id, mainComponentName: component.name });
  }
  async function createComponent(params) {
    if (params.nodeId) {
      const node = await getSceneNode(params.nodeId);
      const component2 = figma.createComponentFromNode(node);
      if (typeof params.name === "string") component2.name = params.name;
      if (typeof params.description === "string") component2.description = params.description;
      const warnings2 = [...nameWarnings(component2, component2.name), ...await duplicateComponentWarnings(component2)];
      return withWarnings(__spreadProps(__spreadValues({}, brief(component2)), { key: component2.key }), warnings2);
    }
    const component = figma.createComponent();
    component.name = typeof params.name === "string" ? params.name : "Component";
    component.resize(typeof params.width === "number" ? params.width : 100, typeof params.height === "number" ? params.height : 100);
    if (typeof params.description === "string") component.description = params.description;
    await place(component, params);
    const warnings = [...nameWarnings(component, params.name), ...await duplicateComponentWarnings(component)];
    return withWarnings(__spreadProps(__spreadValues({}, brief(component)), { key: component.key }), warnings);
  }
  function withWarnings(result, warnings) {
    return warnings.length ? __spreadProps(__spreadValues({}, result), { warnings }) : result;
  }
  var VARIANT_GAP = 24;
  function overlapping(nodes) {
    return nodes.some(
      (a, i) => nodes.slice(i + 1).some((b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height)
    );
  }
  function arrangeVariants(set) {
    const variants = set.children.filter((c) => c.type === "COMPONENT");
    if (set.layoutMode !== "NONE" || !overlapping(variants)) return false;
    const named = variants.every((v) => v.variantProperties && Object.keys(v.variantProperties).length > 0);
    const perRow = Math.ceil(Math.sqrt(variants.length));
    const rows = [];
    const cols = [];
    const cells = variants.map((v, i) => {
      let row = String(Math.floor(i / perRow));
      let col = String(i % perRow);
      if (named) {
        const entries = Object.entries(v.variantProperties);
        col = entries[entries.length - 1][1];
        row = entries.slice(0, -1).map(([k, value]) => `${k}=${value}`).join(", ");
      }
      if (!rows.includes(row)) rows.push(row);
      if (!cols.includes(col)) cols.push(col);
      return { v, row: rows.indexOf(row), col: cols.indexOf(col) };
    });
    const offsets = (count, size) => {
      const out = [];
      let at = VARIANT_GAP;
      for (let i = 0; i < count; i++) {
        out.push(at);
        at += size(i) + VARIANT_GAP;
      }
      return { out, total: at };
    };
    const colSize = (c) => Math.max(...cells.filter((x) => x.col === c).map((x) => x.v.width));
    const rowSize = (r) => Math.max(...cells.filter((x) => x.row === r).map((x) => x.v.height));
    const xs = offsets(cols.length, colSize);
    const ys = offsets(rows.length, rowSize);
    for (const { v, row, col } of cells) {
      v.x = xs.out[col];
      v.y = ys.out[row];
    }
    set.resizeWithoutConstraints(xs.total, ys.total);
    return true;
  }
  async function combineAsVariants(params) {
    const { nodes, missing } = await getNodes(params.nodeIds);
    if (missing.length) invalid(`見つからないノードがあります: ${missing.join(", ")}`);
    const components = nodes.filter((n) => n.type === "COMPONENT");
    if (components.length !== nodes.length) invalid("COMPONENT だけを渡してください（create_component で変換できます）");
    const parent = params.parentId ? await getParent(params.parentId) : components[0].parent;
    const set = figma.combineAsVariants(components, parent);
    if (typeof params.name === "string") set.name = params.name;
    if (typeof params.description === "string") set.description = params.description;
    const arranged = arrangeVariants(set);
    return withWarnings(
      __spreadProps(__spreadValues({}, brief(set)), { key: set.key, arranged, componentPropertyDefinitions: toPlain(set.componentPropertyDefinitions) }),
      [...nameWarnings(set, set.name), ...await duplicateComponentWarnings(set)]
    );
  }
  var PROPERTY_FIELDS = {
    TEXT: "characters",
    BOOLEAN: "visible",
    INSTANCE_SWAP: "mainComponent"
  };
  function isInside(node, ancestor) {
    for (let current = node.parent; current; current = current.parent) if (current === ancestor) return true;
    return false;
  }
  async function addComponentProperty(params) {
    var _a, _b, _c, _d;
    const node = await getSceneNode(params.nodeId);
    const owner = node.type === "COMPONENT" && ((_a = node.parent) == null ? void 0 : _a.type) === "COMPONENT_SET" ? node.parent : node;
    if (owner.type !== "COMPONENT" && owner.type !== "COMPONENT_SET") invalid(`コンポーネントかコンポーネントセットを指定してください: ${node.id} (${node.type})`);
    const name = requireString(params, "name");
    const type = String((_b = params.type) != null ? _b : "").toUpperCase();
    const field = PROPERTY_FIELDS[type];
    if (!field) invalid('type は TEXT / BOOLEAN / INSTANCE_SWAP のどれかです（VARIANT はバリアントの名前 "Size=Large" で作ります）');
    const { nodes: targets, missing } = params.targetNodeIds === void 0 ? { nodes: [], missing: [] } : await getNodes(params.targetNodeIds);
    if (missing.length) invalid(`見つからないノードがあります: ${missing.join(", ")}`);
    for (const target of targets) {
      if (!isInside(target, owner)) invalid(`${target.name}（${target.id}）は ${owner.name} の中にありません`);
      if (type === "TEXT" && target.type !== "TEXT") invalid(`TEXT のプロパティはテキストにしか結び付けられません: ${target.name}（${target.type}）`);
      if (type === "INSTANCE_SWAP" && target.type !== "INSTANCE") invalid(`INSTANCE_SWAP のプロパティはインスタンスにしか結び付けられません: ${target.name}（${target.type}）`);
    }
    const first = targets[0];
    let defaultValue;
    if (type === "TEXT") {
      defaultValue = params.defaultValue !== void 0 ? String(params.defaultValue) : (first == null ? void 0 : first.type) === "TEXT" ? first.characters : name;
    } else if (type === "BOOLEAN") {
      defaultValue = params.defaultValue !== void 0 ? params.defaultValue === true || params.defaultValue === "true" : first ? first.visible : true;
    } else {
      const main = (first == null ? void 0 : first.type) === "INSTANCE" ? await first.getMainComponentAsync() : null;
      const ref = (_c = params.defaultValue) != null ? _c : main == null ? void 0 : main.id;
      if (typeof ref !== "string" || !ref) invalid("INSTANCE_SWAP は defaultValue に既定のコンポーネントの ID を渡すか、targetNodeIds にインスタンスを渡してください");
      defaultValue = ref;
    }
    const property = owner.addComponentProperty(name, type, defaultValue);
    for (const target of targets) {
      if (target.type === "TEXT") await loadTextNodeFonts(target);
      target.componentPropertyReferences = __spreadProps(__spreadValues({}, (_d = target.componentPropertyReferences) != null ? _d : {}), { [field]: property });
    }
    return { id: owner.id, name: owner.name, property, type, defaultValue, linked: targets.map((t) => ({ id: t.id, name: t.name, field })) };
  }
  async function setInstanceProperties(params) {
    const instance = await resolveInstance(params);
    const properties = params.properties;
    if (!properties || typeof properties !== "object") invalid("properties に { プロパティ名: 値 } を渡してください");
    instance.setProperties(mapPropertyNames(instance, properties));
    return { id: instance.id, name: instance.name, componentProperties: toPlain(instance.componentProperties) };
  }
  async function swapComponent(params) {
    const instance = await resolveInstance(params);
    const component = await resolveComponent(params);
    instance.swapComponent(component);
    return { id: instance.id, name: instance.name, mainComponentId: component.id, mainComponentName: component.name };
  }
  async function detachInstance(params) {
    var _a;
    const instance = await resolveInstance(params);
    const frame = instance.detachInstance();
    return __spreadProps(__spreadValues({}, brief(frame)), { detachedFrom: (_a = params.nodeId) != null ? _a : params.instanceNodeId });
  }
  async function resetInstanceOverrides(params) {
    const instance = await resolveInstance(params);
    instance.removeOverrides();
    return { id: instance.id, name: instance.name, success: true };
  }
  async function setInstanceOverrides(params) {
    const source = await getNode(params.sourceInstanceId);
    if (source.type !== "INSTANCE") invalid("sourceInstanceId にはインスタンスを指定してください");
    if (!Array.isArray(params.targetNodeIds) || params.targetNodeIds.length === 0) invalid("targetNodeIds を 1 つ以上指定してください");
    const main = await source.getMainComponentAsync();
    if (!main) throw new PluginError("元インスタンスのメインコンポーネントが見つかりません", "NOT_FOUND");
    const results = [];
    let total = 0;
    for (const targetId of params.targetNodeIds) {
      const target = await figma.getNodeByIdAsync(targetId);
      if (!target || target.type !== "INSTANCE") {
        results.push({ success: false, instanceId: targetId, message: "インスタンスではありません" });
        continue;
      }
      try {
        const targetMain = await target.getMainComponentAsync();
        if ((targetMain == null ? void 0 : targetMain.id) !== main.id) target.swapComponent(main);
        const props = {};
        for (const [key, prop] of Object.entries(source.componentProperties)) props[key] = prop.value;
        if (Object.keys(props).length) target.setProperties(props);
        let applied = 0;
        for (const override of source.overrides) {
          if (override.id === source.id) continue;
          const targetChildId = override.id.replace(source.id, target.id);
          const [from, to] = await Promise.all([figma.getNodeByIdAsync(override.id), figma.getNodeByIdAsync(targetChildId)]);
          if (!from || !to) continue;
          for (const field of override.overriddenFields) {
            try {
              if (field === "characters" && to.type === "TEXT" && from.type === "TEXT") {
                await loadTextNodeFonts(to);
                to.characters = from.characters;
              } else if (field === "componentProperties" && to.type === "INSTANCE" && from.type === "INSTANCE") {
                const nested = {};
                for (const [key, prop] of Object.entries(from.componentProperties)) nested[key] = prop.value;
                to.setProperties(nested);
              } else if (field in to) {
                to[field] = from[field];
              } else continue;
              applied++;
            } catch (e) {
            }
          }
        }
        total += applied;
        results.push({ success: true, instanceId: target.id, instanceName: target.name, appliedCount: applied });
      } catch (error) {
        results.push({ success: false, instanceId: target.id, instanceName: target.name, message: String(error) });
      }
    }
    return { success: results.some((r) => r.success), totalCount: total, results };
  }
  var componentCommands = {
    create_component: createComponent,
    combine_as_variants: combineAsVariants,
    add_component_property: addComponentProperty,
    create_component_instance: createComponentInstance,
    set_instance_properties: setInstanceProperties,
    swap_component: swapComponent,
    detach_instance: detachInstance,
    reset_instance_overrides: resetInstanceOverrides,
    set_instance_overrides: setInstanceOverrides
  };

  // src/plugin/commands/lint.ts
  var MESSAGES = {
    name: "役割で名前を付けてください（例: ヘッダー、保存ボタン、Button / Primary）",
    group: "グループです。ロゴのように一体で拡縮する図形でなければ、フレーム（必要なら Auto Layout）にしてください",
    absoluteLayout: "子が複数あるのに Auto Layout ではありません。並び・間隔・余白は Auto Layout で表してください",
    wrapper: "子が 1 つだけで、塗り・線・影・余白のないフレームです。意味のない入れ子なら外してください",
    color: "の色が変数・スタイルに結び付いていません（bind_variable / apply_style）",
    textStyle: "テキストスタイルが当たっていません（apply_style の target: text）",
    missingFont: "端末にないフォントを使っています",
    overlap: "ページ直下でほかのノードと重なっています",
    variants: "バリアントどうしが重なっています",
    repeated: "コンポーネントにして、インスタンスで置いてください",
    instance: "インスタンスではありません。create_component_instance で置き直してください（swap_component で差し替えも可）"
  };
  var PRIORITY = ["should-be-instance", "repeated-structure"];
  var MIN_PART_SIZE = 3;
  function overlaps(a, b) {
    return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  }
  function visiblePaints(paints) {
    return Array.isArray(paints) ? paints.filter((p) => p.visible !== false) : [];
  }
  function hardcodedColor(node) {
    const unbound = (paints) => paints.some((p) => {
      var _a;
      return p.type === "SOLID" && !((_a = p.boundVariables) == null ? void 0 : _a.color);
    });
    if ("fills" in node && !(typeof node.fillStyleId === "string" && node.fillStyleId) && node.fillStyleId !== figma.mixed) {
      if (unbound(visiblePaints(node.fills))) return "塗り";
    }
    if (node.type !== "SECTION" && "strokes" in node && !("strokeStyleId" in node && node.strokeStyleId)) {
      if (unbound(visiblePaints(node.strokes))) return "線";
    }
    return null;
  }
  function isWrapper(node) {
    if (node.children.length !== 1) return false;
    if (visiblePaints(node.fills).length || visiblePaints(node.strokes).length) return false;
    if (node.effects.some((e) => e.visible !== false)) return false;
    return node.layoutMode === "NONE" || node.paddingTop + node.paddingRight + node.paddingBottom + node.paddingLeft === 0;
  }
  function paintKey(paints) {
    return visiblePaints(paints).map((p) => {
      var _a, _b;
      if (p.type !== "SOLID") return p.type;
      const bound = (_a = p.boundVariables) == null ? void 0 : _a.color;
      if (bound) return bound.id;
      const c = p.color;
      return `${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},${Math.round(((_b = p.opacity) != null ? _b : 1) * 100)}`;
    }).join(";");
  }
  function frameShape(node) {
    const radius = typeof node.cornerRadius === "number" ? node.cornerRadius : "m";
    const size = node.layoutMode === "NONE" ? `${Math.round(node.width)}x${Math.round(node.height)}` : "";
    return [
      node.layoutMode,
      node.itemSpacing,
      `${node.paddingTop},${node.paddingRight},${node.paddingBottom},${node.paddingLeft}`,
      radius,
      paintKey(node.fills),
      paintKey(node.strokes),
      node.effects.filter((e) => e.visible !== false).length,
      size
    ].join("|");
  }
  function looksLikePart(node) {
    const radius = typeof node.cornerRadius === "number" ? node.cornerRadius : 1;
    return visiblePaints(node.fills).length > 0 || visiblePaints(node.strokes).length > 0 || node.effects.some((e) => e.visible !== false) || radius > 0;
  }
  function depth(node) {
    let d = 0;
    for (let p = node.parent; p; p = p.parent) d++;
    return d;
  }
  async function lintDesign(params, ctx) {
    var _a;
    const limit = typeof params.limit === "number" ? params.limit : 100;
    let roots;
    if (params.nodeId) roots = [await getNode(params.nodeId)];
    else if (figma.currentPage.selection.length) roots = [...figma.currentPage.selection];
    else {
      await figma.currentPage.loadAsync();
      roots = [figma.currentPage];
    }
    ctx.progress({ message: "コンポーネントを集めています" });
    const components = await loadComponentIndex();
    const found = [];
    const add = (rule, node, message) => found.push({ rule, node, message });
    const shapeIds = /* @__PURE__ */ new Map();
    const intern = (shape) => {
      let id = shapeIds.get(shape);
      if (id === void 0) {
        id = shapeIds.size;
        shapeIds.set(shape, id);
      }
      return id;
    };
    const candidates = /* @__PURE__ */ new Map();
    let checked = 0;
    const visit = async (node, inComponent) => {
      var _a2;
      checked++;
      await yieldEvery(checked, 500);
      const problem = nameProblem(node.name, node.type);
      if (problem) add("name", node, `${problem}。${MESSAGES.name}`);
      if (node.type === "GROUP") add("group", node, MESSAGES.group);
      if ((node.type === "FRAME" || node.type === "COMPONENT") && node.layoutMode === "NONE" && node.children.length >= 2) {
        add("absolute-layout", node, MESSAGES.absoluteLayout);
      }
      if (node.type === "FRAME" && isWrapper(node)) add("redundant-wrapper", node, MESSAGES.wrapper);
      if (node.type === "COMPONENT_SET" && node.children.some((a, i) => node.children.slice(i + 1).some((b) => overlaps(a, b)))) {
        add("overlapping-variants", node, MESSAGES.variants);
      }
      if (node.type === "FRAME" || node.type === "GROUP") {
        const component = matchComponent(node.name, components, { exact: inComponent });
        if (component) add("should-be-instance", node, `"${component.name}"（${component.id}）というコンポーネントがあるのに${MESSAGES.instance}`);
      }
      if (node.type === "TEXT") {
        if (node.hasMissingFont) add("missing-font", node, MESSAGES.missingFont);
        if (node.textStyleId === "") add("text-style", node, MESSAGES.textStyle);
      }
      if (node.type === "INSTANCE") return { shape: intern(`INSTANCE:${node.name}`), size: 1 };
      const color = hardcodedColor(node);
      if (color) add("hardcoded-color", node, `${color}${MESSAGES.color}`);
      if (!("children" in node)) return { shape: intern(node.type), size: 1 };
      const inside = inComponent || node.type === "COMPONENT" || node.type === "COMPONENT_SET";
      const childShapes = [];
      let size = 1;
      for (const child of node.children) {
        const result = await visit(child, inside);
        childShapes.push(result.shape);
        size += result.size;
      }
      const own = node.type === "FRAME" ? frameShape(node) : "";
      const shape = intern(`${node.type}|${own}[${childShapes.join(",")}]`);
      if (node.type === "FRAME" && !inside && size >= MIN_PART_SIZE && looksLikePart(node)) {
        const list = (_a2 = candidates.get(shape)) != null ? _a2 : [];
        list.push(node);
        candidates.set(shape, list);
      }
      return { shape, size };
    };
    for (const root of roots) {
      if (root.type === "PAGE") {
        for (const child of root.children) await visit(child, false);
        const children = root.children;
        for (let i = 0; i < children.length; i++) {
          if (children.some((other, j) => j !== i && overlaps(children[i], other))) add("overlap", children[i], MESSAGES.overlap);
        }
      } else if (root.type !== "DOCUMENT") {
        const scene = root;
        let inComponent = false;
        for (let p = scene.parent; p; p = p.parent) if (p.type === "COMPONENT" || p.type === "COMPONENT_SET") inComponent = true;
        await visit(scene, inComponent);
        const page = pageOf(scene);
        if (page && scene.parent === page && page.children.some((other) => other !== scene && overlaps(scene, other))) add("overlap", scene, MESSAGES.overlap);
      }
    }
    const covered = /* @__PURE__ */ new Set();
    const coveredAbove = (node) => {
      for (let p = node.parent; p; p = p.parent) if (covered.has(p.id)) return true;
      return false;
    };
    const groups = [...candidates.values()].filter((g) => g.length >= 2).sort((a, b) => depth(a[0]) - depth(b[0]));
    for (const group of groups) {
      const members = group.filter((n) => !coveredAbove(n));
      if (members.length < 2) continue;
      for (const m of members) covered.add(m.id);
      const others = members.slice(1, 4).map((m) => `${m.name}（${m.id}）`);
      const more = members.length > 4 ? ` ほか ${members.length - 4} 個` : "";
      add("repeated-structure", members[0], `同じ構造のフレームが ${members.length} 個あります（${others.join("、")}${more}）。${MESSAGES.repeated}`);
    }
    ctx.progress({ message: `${checked} 個を確認`, processed: checked });
    const rank = (rule) => PRIORITY.includes(rule) ? PRIORITY.indexOf(rule) : PRIORITY.length;
    const ordered = found.map((f, i) => ({ f, i })).sort((a, b) => rank(a.f.rule) - rank(b.f.rule) || a.i - b.i);
    const issues = ordered.slice(0, limit).map(({ f }) => ({ rule: f.rule, id: f.node.id, name: f.node.name, path: nodePath(f.node), message: f.message }));
    const summary = {};
    for (const f of found) summary[f.rule] = ((_a = summary[f.rule]) != null ? _a : 0) + 1;
    return {
      roots: roots.map((r) => ({ id: r.id, name: r.name, type: r.type })),
      checked,
      issueCount: found.length,
      truncated: found.length > issues.length,
      summary,
      issues
    };
  }
  var lintCommands = {
    lint_design: lintDesign
  };

  // src/plugin/commands/modify.ts
  function num4(value) {
    return typeof value === "number" && Number.isFinite(value) ? value : void 0;
  }
  function colorParam(params) {
    var _a, _b, _c, _d;
    if (params.color !== void 0) return params.color;
    if (params.r !== void 0 || params.g !== void 0 || params.b !== void 0) {
      return { r: (_a = params.r) != null ? _a : 0, g: (_b = params.g) != null ? _b : 0, b: (_c = params.b) != null ? _c : 0, a: (_d = params.a) != null ? _d : 1 };
    }
    return invalid('color（"#RRGGBB" か {r,g,b,a}）を指定してください');
  }
  function requireFills(node) {
    if (!("fills" in node)) throw new PluginError(`このノードは塗りを持てません: ${node.id} (${node.type})`, "INVALID_PARAMS");
  }
  function requireStrokes(node) {
    if (!("strokes" in node)) throw new PluginError(`このノードは線を持てません: ${node.id} (${node.type})`, "INVALID_PARAMS");
  }
  function paintsOut(paints) {
    return isMixed(paints) ? "MIXED" : paints.map((p) => simplifyPaint(p));
  }
  async function setFillColor(params) {
    const node = await getSceneNode(params.nodeId);
    requireFills(node);
    node.fills = [solidPaint(colorParam(params))];
    return { id: node.id, name: node.name, fills: paintsOut(node.fills) };
  }
  async function setFills(params) {
    var _a, _b, _c;
    const node = await getSceneNode(params.nodeId);
    const target = params.target === "strokes" ? "strokes" : "fills";
    if (target === "fills") {
      requireFills(node);
      node.fills = normalizePaints((_a = params.fills) != null ? _a : params.paints);
      return { id: node.id, name: node.name, fills: paintsOut(node.fills) };
    }
    requireStrokes(node);
    node.strokes = normalizePaints((_c = (_b = params.fills) != null ? _b : params.paints) != null ? _c : params.strokes);
    return { id: node.id, name: node.name, strokes: paintsOut(node.strokes) };
  }
  async function setStrokeColor(params) {
    var _a, _b;
    const node = await getSceneNode(params.nodeId);
    requireStrokes(node);
    if (params.color === null) node.strokes = [];
    else node.strokes = [solidPaint(colorParam(params))];
    const weight = (_a = num4(params.weight)) != null ? _a : num4(params.strokeWeight);
    if (weight !== void 0) node.strokeWeight = weight;
    if (typeof params.align === "string" || typeof params.strokeAlign === "string") {
      node.strokeAlign = (_b = params.align) != null ? _b : params.strokeAlign;
    }
    if (Array.isArray(params.dashPattern)) node.dashPattern = params.dashPattern;
    const weights = params.weights;
    if (weights && "strokeTopWeight" in node) {
      const individual = node;
      if (weights.top !== void 0) individual.strokeTopWeight = weights.top;
      if (weights.right !== void 0) individual.strokeRightWeight = weights.right;
      if (weights.bottom !== void 0) individual.strokeBottomWeight = weights.bottom;
      if (weights.left !== void 0) individual.strokeLeftWeight = weights.left;
    }
    return {
      id: node.id,
      name: node.name,
      strokes: paintsOut(node.strokes),
      strokeWeight: isMixed(node.strokeWeight) ? "MIXED" : node.strokeWeight,
      strokeAlign: node.strokeAlign
    };
  }
  async function setEffects(params) {
    const node = await getSceneNode(params.nodeId);
    if (!("effects" in node)) throw new PluginError(`このノードは効果を持てません: ${node.id} (${node.type})`, "INVALID_PARAMS");
    node.effects = normalizeEffects(params.effects);
    return { id: node.id, name: node.name, effects: node.effects.map(simplifyEffect) };
  }
  async function setCornerRadius(params) {
    const node = await getSceneNode(params.nodeId);
    if (!("cornerRadius" in node)) throw new PluginError(`このノードは角丸を持てません: ${node.id} (${node.type})`, "INVALID_PARAMS");
    const corners = node;
    const radius = num4(params.radius);
    const perCorner = {
      topLeftRadius: num4(params.topLeft),
      topRightRadius: num4(params.topRight),
      bottomRightRadius: num4(params.bottomRight),
      bottomLeftRadius: num4(params.bottomLeft)
    };
    const hasPerCorner = Object.values(perCorner).some((v) => v !== void 0);
    if (Array.isArray(params.corners) && params.corners.length === 4 && radius !== void 0) {
      const flags = params.corners;
      if (flags[0]) perCorner.topLeftRadius = radius;
      if (flags[1]) perCorner.topRightRadius = radius;
      if (flags[2]) perCorner.bottomRightRadius = radius;
      if (flags[3]) perCorner.bottomLeftRadius = radius;
    } else if (radius !== void 0) {
      corners.cornerRadius = radius;
    }
    if (hasPerCorner || Array.isArray(params.corners)) {
      if (!("topLeftRadius" in corners)) invalid("このノードは隅ごとの角丸を持てません");
      for (const [key, value] of Object.entries(perCorner)) {
        if (value !== void 0) corners[key] = value;
      }
    } else if (radius === void 0) {
      invalid("radius か topLeft / topRight / bottomRight / bottomLeft を指定してください");
    }
    if (num4(params.smoothing) !== void 0) corners.cornerSmoothing = num4(params.smoothing);
    return {
      id: node.id,
      name: node.name,
      cornerRadius: isMixed(corners.cornerRadius) ? "MIXED" : corners.cornerRadius,
      topLeftRadius: corners.topLeftRadius,
      topRightRadius: corners.topRightRadius,
      bottomRightRadius: corners.bottomRightRadius,
      bottomLeftRadius: corners.bottomLeftRadius,
      cornerSmoothing: corners.cornerSmoothing
    };
  }
  async function moveNode(params) {
    const node = await getSceneNode(params.nodeId);
    const x = num4(params.x);
    const y = num4(params.y);
    if (x === void 0 && y === void 0) invalid("x か y を指定してください");
    if (x !== void 0) node.x = x;
    if (y !== void 0) node.y = y;
    return { id: node.id, name: node.name, x: round(node.x), y: round(node.y) };
  }
  async function resizeNode(params) {
    var _a, _b;
    const node = await getSceneNode(params.nodeId);
    if (!("resize" in node)) throw new PluginError(`このノードは大きさを変えられません: ${node.id} (${node.type})`, "INVALID_PARAMS");
    const width = (_a = num4(params.width)) != null ? _a : node.width;
    const height = (_b = num4(params.height)) != null ? _b : node.height;
    if (num4(params.width) === void 0 && num4(params.height) === void 0) invalid("width か height を指定してください");
    if (params.withoutConstraints === true && "resizeWithoutConstraints" in node) node.resizeWithoutConstraints(width, height);
    else node.resize(width, height);
    return { id: node.id, name: node.name, width: round(node.width), height: round(node.height) };
  }
  async function setParent(params) {
    const node = await getSceneNode(params.nodeId);
    const parent = await getParent(params.parentId);
    for (let ancestor = parent; ancestor; ancestor = ancestor.parent) {
      if (ancestor.id === node.id) invalid("自分の子孫の中には移せません");
    }
    const absolute = node.absoluteTransform;
    appendTo(parent, node, params.index);
    if (num4(params.x) !== void 0 || num4(params.y) !== void 0) {
      if (num4(params.x) !== void 0) node.x = num4(params.x);
      if (num4(params.y) !== void 0) node.y = num4(params.y);
    } else if (params.keepPosition !== false) {
      const parentTransform = "absoluteTransform" in parent ? parent.absoluteTransform : [[1, 0, 0], [0, 1, 0]];
      node.x = absolute[0][2] - parentTransform[0][2];
      node.y = absolute[1][2] - parentTransform[1][2];
    }
    return {
      id: node.id,
      name: node.name,
      parentId: parent.id,
      parentName: parent.name,
      x: round(node.x),
      y: round(node.y),
      index: parent.children.indexOf(node)
    };
  }
  async function renameNode(params) {
    const node = await getSceneNode(params.nodeId);
    if (params.name === void 0 || params.name === null) invalid("name を指定してください");
    const previousName = node.name;
    node.name = String(params.name);
    if (node.type === "COMPONENT" || node.type === "COMPONENT_SET") forgetComponentIndex();
    const warnings = nameWarnings(node, node.name);
    return __spreadValues({ id: node.id, previousName, name: node.name }, warnings.length ? { warnings } : {});
  }
  async function setImageFill(params) {
    var _a;
    const node = await getSceneNode(params.nodeId);
    requireFills(node);
    const scaleMode = String((_a = params.scaleMode) != null ? _a : "FILL").toUpperCase();
    if (!["FILL", "FIT", "CROP", "TILE"].includes(scaleMode)) invalid("scaleMode は FILL / FIT / CROP / TILE のどれかです");
    const image = await makeImage(params);
    const paint = { type: "IMAGE", imageHash: image.hash, scaleMode };
    node.fills = params.append === true && !isMixed(node.fills) ? [...node.fills, paint] : [paint];
    let size = null;
    try {
      size = await image.getSizeAsync();
    } catch (e) {
      size = null;
    }
    return { id: node.id, name: node.name, imageHash: image.hash, scaleMode, imageWidth: size == null ? void 0 : size.width, imageHeight: size == null ? void 0 : size.height };
  }
  var SPECIAL = {
    fills: (node, value) => node.fills = normalizePaints(value),
    strokes: (node, value) => node.strokes = normalizePaints(value),
    effects: (node, value) => node.effects = normalizeEffects(value),
    width: (node, value) => node.resize(Number(value), node.height),
    height: (node, value) => node.resize(node.width, Number(value))
  };
  var STYLE_SETTERS = {
    fillStyleId: "setFillStyleIdAsync",
    strokeStyleId: "setStrokeStyleIdAsync",
    effectStyleId: "setEffectStyleIdAsync",
    gridStyleId: "setGridStyleIdAsync",
    textStyleId: "setTextStyleIdAsync"
  };
  var TEXT_KEYS = /* @__PURE__ */ new Set([
    "fontFamily",
    "fontStyle",
    "fontWeight",
    "fontSize",
    "lineHeight",
    "letterSpacing",
    "textCase",
    "textDecoration",
    "textAlignHorizontal",
    "textAlignVertical",
    "textAutoResize",
    "paragraphSpacing",
    "paragraphIndent",
    "hyperlink",
    "characters"
  ]);
  async function setNodeProperties(params) {
    const ids = Array.isArray(params.nodeIds) ? params.nodeIds : [params.nodeId];
    const properties = params.properties;
    if (!properties || typeof properties !== "object") invalid("properties に { プロパティ名: 値 } を渡してください");
    const { nodes, missing } = await getNodes(ids);
    const results = [];
    for (const node of nodes) {
      const applied = [];
      const errors = {};
      const textProps = {};
      for (const [key, value] of Object.entries(properties)) {
        try {
          if (node.type === "TEXT" && TEXT_KEYS.has(key)) {
            textProps[key] = value;
            continue;
          }
          if (STYLE_SETTERS[key]) {
            const setter = node[STYLE_SETTERS[key]];
            if (typeof setter !== "function") throw new Error(`${node.type} に ${key} はありません`);
            if (key === "textStyleId" && node.type === "TEXT") {
              await loadTextNodeFonts(node);
              await loadTextStyleFont(String(value != null ? value : ""));
            }
            await setter.call(node, String(value != null ? value : ""));
          } else if (SPECIAL[key]) SPECIAL[key](node, value);
          else if (key in node) node[key] = value;
          else throw new Error(`${node.type} に ${key} はありません`);
          applied.push(key);
        } catch (error) {
          errors[key] = error instanceof Error ? error.message : String(error);
        }
      }
      if (Object.keys(textProps).length) {
        try {
          const characters = textProps.characters;
          delete textProps.characters;
          if (Object.keys(textProps).length) await applyTextProps(node, textProps);
          if (characters !== void 0) node.characters = String(characters);
          applied.push(...Object.keys(textProps), ...characters !== void 0 ? ["characters"] : []);
        } catch (error) {
          errors.text = error instanceof Error ? error.message : String(error);
        }
      }
      const current = {};
      for (const key of applied) {
        const value = node[key];
        current[key] = key === "fills" || key === "strokes" ? paintsOut(value) : toPlain(value);
      }
      results.push(__spreadValues({ id: node.id, name: node.name, applied: current }, Object.keys(errors).length ? { errors } : {}));
    }
    return ids.length === 1 && !missing.length ? results[0] : { results, missing };
  }
  var modifyCommands = {
    set_fill_color: setFillColor,
    set_fills: setFills,
    set_stroke_color: setStrokeColor,
    set_effects: setEffects,
    set_corner_radius: setCornerRadius,
    move_node: moveNode,
    resize_node: resizeNode,
    set_parent: setParent,
    rename_node: renameNode,
    set_image_fill: setImageFill,
    set_node_properties: setNodeProperties
  };

  // src/plugin/commands/power.ts
  var PARAM_NAMES = ["figma", "args", "helpers", "console"];
  function compileWith(body) {
    const AsyncFunction = Object.getPrototypeOf(async function() {
    }).constructor;
    try {
      return new AsyncFunction(...PARAM_NAMES, body);
    } catch (error) {
      if (error instanceof SyntaxError) throw error;
      const indirectEval = eval;
      return indirectEval(`(async function (${PARAM_NAMES.join(", ")}) {
${body}
})`);
    }
  }
  function compile(code) {
    try {
      return compileWith(`return (
${code.trim().replace(/;+$/, "")}
);`);
    } catch (e) {
    }
    try {
      return compileWith(code);
    } catch (error) {
      throw new PluginError(`コードを読めません（構文エラー）: ${error instanceof Error ? error.message : String(error)}`, "INVALID_PARAMS");
    }
  }
  function format(values) {
    return values.map((v) => {
      if (typeof v === "string") return v;
      try {
        return JSON.stringify(toPlain(v));
      } catch (e) {
        return String(v);
      }
    }).join(" ");
  }
  async function executeCode(params, ctx) {
    var _a, _b;
    const code = params.code;
    if (typeof code !== "string" || !code.trim()) invalid("code に実行する JavaScript を渡してください");
    const logs = [];
    const push = (level) => (...values) => {
      if (logs.length < 500) logs.push(level === "log" ? format(values) : `[${level}] ${format(values)}`);
    };
    const consoleProxy = { log: push("log"), info: push("info"), warn: push("warn"), error: push("error"), debug: push("debug") };
    const helpers = {
      getNode,
      serialize: (node, options) => serializeNode(node, options),
      brief,
      nodePath,
      parseColor,
      toHex,
      solidPaint,
      normalizePaints,
      normalizeEffects,
      loadFont,
      loadTextNodeFonts,
      resolveFont,
      listFonts,
      sleep: delay,
      progress: (message, progress) => ctx.progress({ message, progress }),
      /** ほかのコマンド（get_node_info など）を呼ぶ */
      run: (command, commandParams = {}) => ctx.run(command, commandParams)
    };
    const fn = compile(code);
    const timeoutMs = typeof params.timeoutMs === "number" ? params.timeoutMs : 12e4;
    let timer;
    const started = Date.now();
    try {
      const result = await Promise.race([
        fn(figma, (_a = params.args) != null ? _a : {}, helpers, consoleProxy),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new PluginError(`execute_code が ${timeoutMs}ms で終わりませんでした`, "TIMEOUT")), timeoutMs);
        })
      ]);
      return { result: (_b = toPlain(result)) != null ? _b : null, logs, ms: Date.now() - started };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const stack = error instanceof Error && error.stack ? `
${error.stack.split("\n").slice(0, 6).join("\n")}` : "";
      const wrapped = new PluginError(`${message}${stack}${logs.length ? `
--- console ---
${logs.join("\n")}` : ""}`, error instanceof PluginError ? error.code : "EXECUTION_ERROR");
      throw wrapped;
    } finally {
      clearTimeout(timer);
    }
  }
  var REF = /^\$(\d+)\.([A-Za-z_]\w*(?:\.\w+)*)$/;
  function resolveRefs(value, results) {
    if (typeof value === "string") {
      const match = REF.exec(value);
      if (!match) return value;
      const index = Number(match[1]);
      const source = results[index];
      if (!source) invalid(`${value}: ${index} 番目の操作はまだ実行されていません（参照できるのは前の操作の結果だけです）`);
      if (!source.ok) invalid(`${value}: ${index} 番目の操作は失敗しています`);
      let current = source.result;
      for (const key of match[2].split(".")) {
        current = current !== null && typeof current === "object" ? current[key] : void 0;
      }
      if (current === void 0) invalid(`${value}: ${index} 番目の結果に ${match[2]} がありません`);
      return current;
    }
    if (Array.isArray(value)) return value.map((item) => resolveRefs(item, results));
    if (value !== null && typeof value === "object" && !(value instanceof Uint8Array)) {
      const out = {};
      for (const [key, item] of Object.entries(value)) out[key] = resolveRefs(item, results);
      return out;
    }
    return value;
  }
  async function batch(params, ctx) {
    var _a, _b;
    const operations = (_a = params.operations) != null ? _a : params.commands;
    if (!Array.isArray(operations) || operations.length === 0) invalid("operations に [{ command, params }] を渡してください");
    const stopOnError = params.stopOnError !== false;
    const results = [];
    let failed = 0;
    for (let i = 0; i < operations.length; i++) {
      const op = operations[i];
      if (!op || typeof op.command !== "string") {
        results.push({ index: i, ok: false, error: "command がありません" });
        failed++;
        if (stopOnError) break;
        continue;
      }
      if (op.command === "batch") {
        results.push({ index: i, command: op.command, ok: false, error: "batch の入れ子はできません" });
        failed++;
        if (stopOnError) break;
        continue;
      }
      try {
        const result = await ctx.run(op.command, resolveRefs((_b = op.params) != null ? _b : {}, results));
        results.push({ index: i, command: op.command, ok: true, result });
      } catch (error) {
        failed++;
        results.push({ index: i, command: op.command, ok: false, error: error instanceof Error ? error.message : String(error) });
        if (stopOnError) break;
      }
      if ((i + 1) % 10 === 0) ctx.progress({ message: `batch ${i + 1}/${operations.length}`, processed: i + 1, total: operations.length });
    }
    return { ok: failed === 0 && results.length === operations.length, completed: results.length - failed, failed, total: operations.length, results };
  }
  var powerCommands = {
    execute_code: executeCode,
    batch
  };

  // src/plugin/commands/tokens.ts
  async function getCollection(id) {
    if (typeof id !== "string" || !id) invalid("collectionId を指定してください");
    const byId = await figma.variables.getVariableCollectionByIdAsync(id);
    if (byId) return byId;
    const all = await figma.variables.getLocalVariableCollectionsAsync();
    const byName = all.find((c) => c.name === id);
    if (!byName) throw new PluginError(`変数コレクションが見つかりません: ${id}`, "NOT_FOUND");
    return byName;
  }
  async function getVariable(ref) {
    if (typeof ref !== "string" || !ref) invalid("variableId を指定してください");
    const byId = await figma.variables.getVariableByIdAsync(ref);
    if (byId) return byId;
    const all = await figma.variables.getLocalVariablesAsync();
    const byName = all.filter((v) => v.name === ref);
    if (byName.length === 1) return byName[0];
    if (byName.length > 1) invalid(`同じ名前の変数が複数あります（${ref}）。ID で指定してください: ${byName.map((v) => v.id).join(", ")}`);
    throw new PluginError(`変数が見つかりません: ${ref}`, "NOT_FOUND");
  }
  function modeIdOf(collection, mode) {
    if (mode === void 0 || mode === null || mode === "") return collection.defaultModeId;
    const found = collection.modes.find((m) => m.modeId === mode || m.name === mode);
    if (!found) invalid(`モードが見つかりません: ${String(mode)}（${collection.modes.map((m) => m.name).join(", ")}）`);
    return found.modeId;
  }
  async function toVariableValue(type, value) {
    if (typeof value === "object" && value !== null && "alias" in value) {
      const target = await getVariable(value.alias);
      return figma.variables.createVariableAlias(target);
    }
    switch (type) {
      case "COLOR": {
        const { rgb, alpha } = parseColor(value);
        return __spreadProps(__spreadValues({}, rgb), { a: alpha });
      }
      case "FLOAT":
        if (typeof value !== "number") invalid(`FLOAT の値は数値です: ${JSON.stringify(value)}`);
        return value;
      case "BOOLEAN":
        return Boolean(value);
      default:
        return String(value);
    }
  }
  async function createVariableCollection(params) {
    if (typeof params.name !== "string" || !params.name) invalid("name を指定してください");
    const collection = figma.variables.createVariableCollection(params.name);
    const modes = Array.isArray(params.modes) ? params.modes : [];
    if (modes.length) {
      try {
        collection.renameMode(collection.defaultModeId, modes[0]);
        for (const mode of modes.slice(1)) collection.addMode(mode);
      } catch (error) {
        collection.remove();
        const message = error instanceof Error ? error.message : String(error);
        if (/Limited to \d+ modes?/i.test(message)) {
          throw new PluginError(`このファイルのプランでは、コレクションあたりのモードが ${modes.length} 個は作れません（${message}）。modes を減らすか、モードを増やせるプランのチームのファイルで試してください`, "PLAN_LIMIT");
        }
        throw error;
      }
    }
    return { id: collection.id, name: collection.name, modes: collection.modes.map((m) => ({ id: m.modeId, name: m.name })) };
  }
  async function createVariable(params) {
    var _a, _b, _c, _d;
    const collection = await getCollection((_a = params.collectionId) != null ? _a : params.collection);
    if (typeof params.name !== "string" || !params.name) invalid("name を指定してください");
    const type = String((_c = (_b = params.type) != null ? _b : params.resolvedType) != null ? _c : "").toUpperCase();
    if (!["COLOR", "FLOAT", "STRING", "BOOLEAN"].includes(type)) invalid("type は COLOR / FLOAT / STRING / BOOLEAN のどれかです");
    const variable = figma.variables.createVariable(params.name, collection, type);
    if (typeof params.description === "string") variable.description = params.description;
    if (Array.isArray(params.scopes)) variable.scopes = params.scopes;
    if (params.codeSyntax && typeof params.codeSyntax === "object") {
      for (const [platform, syntax] of Object.entries(params.codeSyntax)) {
        variable.setVariableCodeSyntax(platform, syntax);
      }
    }
    const values = (_d = params.values) != null ? _d : params.value !== void 0 ? { [collection.defaultModeId]: params.value } : {};
    for (const [mode, value] of Object.entries(values)) {
      variable.setValueForMode(modeIdOf(collection, mode), await toVariableValue(type, value));
    }
    const warnings = [];
    const empty = collection.modes.filter((m) => !(m.modeId in variable.valuesByMode));
    if (empty.length) warnings.push(`値のないモードがあります: ${empty.map((m) => m.name).join(", ")}。values で全モードの値を入れてください`);
    if (!Array.isArray(params.scopes)) {
      warnings.push('scopes がないので、すべてのプロパティの候補に出ます。用途に絞ってください（例: 背景色なら ["FRAME_FILL","SHAPE_FILL"]、余白なら ["GAP"]）');
    }
    return __spreadValues({
      id: variable.id,
      name: variable.name,
      type: variable.resolvedType,
      collectionId: collection.id,
      valuesByMode: toPlain(variable.valuesByMode)
    }, warnings.length ? { warnings } : {});
  }
  async function setVariableValue(params) {
    var _a, _b, _c;
    const variable = await getVariable((_a = params.variableId) != null ? _a : params.variable);
    const collection = await getCollection(variable.variableCollectionId);
    const modeId = modeIdOf(collection, (_b = params.mode) != null ? _b : params.modeId);
    variable.setValueForMode(modeId, await toVariableValue(variable.resolvedType, params.value));
    return { id: variable.id, name: variable.name, mode: (_c = collection.modes.find((m) => m.modeId === modeId)) == null ? void 0 : _c.name, valuesByMode: toPlain(variable.valuesByMode) };
  }
  async function bindVariable(params) {
    var _a, _b, _c, _d, _e;
    const node = await getSceneNode(params.nodeId);
    const field = params.field;
    if (typeof field !== "string" || !field) invalid("field を指定してください（例: fills / itemSpacing / cornerRadius）");
    const variable = params.variableId === null || params.variable === null ? null : await getVariable((_a = params.variableId) != null ? _a : params.variable);
    if (field === "fills" || field === "strokes") {
      if (!(field in node)) invalid(`このノードは ${field} を持てません`);
      const holder = node;
      if (holder[field] === figma.mixed) invalid("部分ごとに塗りが違うテキストには割り当てられません。set_text_style で範囲ごとに色を変えてください");
      const paints = [...holder[field]];
      const index = typeof params.paintIndex === "number" ? params.paintIndex : 0;
      if (!paints[index]) {
        if (!variable) invalid("解除する塗りがありません");
        paints[index] = { type: "SOLID", color: { r: 0, g: 0, b: 0 } };
      }
      const paint = paints[index];
      if (paint.type !== "SOLID") invalid("変数を割り当てられるのは SOLID の塗りだけです");
      paints[index] = figma.variables.setBoundVariableForPaint(paint, "color", variable);
      holder[field] = paints;
      const opacity = paint.opacity;
      if (variable && opacity !== void 0 && opacity !== 1) {
        const again = [...holder[field]];
        again[index] = __spreadProps(__spreadValues({}, again[index]), { opacity });
        holder[field] = again;
      }
      return { id: node.id, name: node.name, field, variable: (_b = variable == null ? void 0 : variable.name) != null ? _b : null };
    }
    if (field === "effects") {
      const holder = node;
      const effects = [...holder.effects];
      const index = typeof params.effectIndex === "number" ? params.effectIndex : 0;
      if (!effects[index]) invalid(`effects[${index}] がありません`);
      const effectField = (_c = params.effectField) != null ? _c : "color";
      effects[index] = figma.variables.setBoundVariableForEffect(effects[index], effectField, variable);
      holder.effects = effects;
      return { id: node.id, name: node.name, field: `effects[${index}].${effectField}`, variable: (_d = variable == null ? void 0 : variable.name) != null ? _d : null };
    }
    if (!("setBoundVariable" in node)) invalid("このノードには変数を割り当てられません");
    if (node.type === "TEXT") await loadTextNodeFonts(node);
    node.setBoundVariable(field, variable);
    return { id: node.id, name: node.name, field, variable: (_e = variable == null ? void 0 : variable.name) != null ? _e : null };
  }
  async function createStyle(params) {
    var _a, _b, _c, _d;
    const type = String((_a = params.type) != null ? _a : "PAINT").toUpperCase();
    if (typeof params.name !== "string" || !params.name) invalid("name を指定してください");
    let style;
    if (type === "PAINT" || type === "COLOR" || type === "FILL") {
      const paint = figma.createPaintStyle();
      paint.paints = params.paints !== void 0 ? normalizePaints(params.paints) : normalizePaints([(_b = params.color) != null ? _b : "#000000"]);
      style = paint;
    } else if (type === "TEXT") {
      const text = figma.createTextStyle();
      const font = await resolveFont(String((_c = params.fontFamily) != null ? _c : "Inter"), params.fontStyle, params.fontWeight);
      await loadFont(font);
      text.fontName = font;
      if (typeof params.fontSize === "number") text.fontSize = params.fontSize;
      if (params.lineHeight !== void 0) text.lineHeight = parseLineHeight(params.lineHeight);
      if (params.letterSpacing !== void 0) text.letterSpacing = parseLetterSpacing(params.letterSpacing);
      if (params.textCase !== void 0) text.textCase = params.textCase;
      if (params.textDecoration !== void 0) text.textDecoration = params.textDecoration;
      if (typeof params.paragraphSpacing === "number") text.paragraphSpacing = params.paragraphSpacing;
      style = text;
    } else if (type === "EFFECT") {
      const effect = figma.createEffectStyle();
      effect.effects = normalizeEffects(params.effects);
      style = effect;
    } else if (type === "GRID") {
      const grid = figma.createGridStyle();
      grid.layoutGrids = (_d = params.layoutGrids) != null ? _d : [];
      style = grid;
    } else {
      return invalid("type は PAINT / TEXT / EFFECT / GRID のどれかです");
    }
    style.name = params.name;
    if (typeof params.description === "string") style.description = params.description;
    return { id: style.id, name: style.name, key: style.key, type: style.type };
  }
  async function findStyle(ref, kind) {
    if (typeof ref !== "string" || !ref) invalid("styleId（または styleKey / styleName）を指定してください");
    const byId = await figma.getStyleByIdAsync(ref);
    if (byId) return byId;
    const locals = kind === "PAINT" ? await figma.getLocalPaintStylesAsync() : kind === "TEXT" ? await figma.getLocalTextStylesAsync() : kind === "EFFECT" ? await figma.getLocalEffectStylesAsync() : await figma.getLocalGridStylesAsync();
    const byName = locals.find((s) => s.name === ref || s.key === ref);
    if (byName) return byName;
    try {
      return await figma.importStyleByKeyAsync(ref);
    } catch (e) {
      throw new PluginError(`スタイルが見つかりません: ${ref}`, "NOT_FOUND");
    }
  }
  async function applyStyle(params) {
    var _a, _b, _c;
    const node = await getSceneNode(params.nodeId);
    const target = String((_a = params.target) != null ? _a : "fill").toLowerCase();
    const kind = target === "text" ? "TEXT" : target === "effect" ? "EFFECT" : target === "grid" ? "GRID" : "PAINT";
    const ref = (_c = (_b = params.styleId) != null ? _b : params.styleKey) != null ? _c : params.styleName;
    const styleId = ref === null ? "" : (await findStyle(ref, kind)).id;
    const anyNode = node;
    const setter = {
      fill: anyNode.setFillStyleIdAsync,
      stroke: anyNode.setStrokeStyleIdAsync,
      text: anyNode.setTextStyleIdAsync,
      effect: anyNode.setEffectStyleIdAsync,
      grid: anyNode.setGridStyleIdAsync
    }[target];
    if (!setter) invalid(`このノード（${node.type}）には ${target} のスタイルを当てられません`);
    if (target === "text" && node.type === "TEXT") {
      await loadTextNodeFonts(node);
      await loadTextStyleFont(styleId);
    }
    await setter.call(node, styleId);
    return { id: node.id, name: node.name, target, styleId: styleId || null };
  }
  var tokenCommands = {
    create_variable_collection: createVariableCollection,
    create_variable: createVariable,
    set_variable_value: setVariableValue,
    bind_variable: bindVariable,
    create_style: createStyle,
    apply_style: applyStyle
  };

  // src/plugin/main.ts
  var settings = { port: DEFAULT_PORT, readOnly: false };
  var handlers = __spreadValues(__spreadValues(__spreadValues(__spreadValues(__spreadValues(__spreadValues(__spreadValues(__spreadValues(__spreadValues(__spreadValues({
    ping: () => ({ pong: true, meta: meta() })
  }, readCommands), lintCommands), createCommands), modifyCommands), textCommands), layoutCommands), componentCommands), tokenCommands), annotateCommands), powerCommands);
  function meta() {
    var _a;
    let user = null;
    try {
      if (figma.currentUser) user = { id: figma.currentUser.id, name: figma.currentUser.name };
    } catch (e) {
      user = null;
    }
    return {
      fileName: figma.root.name,
      fileKey: (_a = figma.fileKey) != null ? _a : null,
      pageId: figma.currentPage.id,
      pageName: figma.currentPage.name,
      editorType: figma.editorType,
      user,
      readOnly: settings.readOnly,
      pluginVersion: APP_VERSION,
      protocol: PROTOCOL_VERSION
    };
  }
  function postMeta() {
    figma.ui.postMessage({ type: "meta", meta: meta() });
  }
  async function runCommand(command, params, ctx) {
    const handler = handlers[command];
    if (!handler) {
      throw new PluginError(`知らないコマンドです: ${command}（プラグインが古い場合は Figma でプラグインを開き直してください）`, "UNKNOWN_COMMAND");
    }
    if (settings.readOnly && !isReadOnlyCommand(command) && command !== "batch") {
      throw new PluginError(`読み取り専用モードなので ${command} は実行できません（Figma のプラグイン画面で解除できます）`, "READ_ONLY");
    }
    return handler(params, ctx);
  }
  async function handleRequest(message) {
    var _a, _b;
    const started = Date.now();
    const ctx = {
      id: message.id,
      progress: (data) => figma.ui.postMessage({ type: "progress", id: message.id, data }),
      run: (command, params) => runCommand(command, params, ctx)
    };
    try {
      const result = await runCommand(message.command, (_a = message.params) != null ? _a : {}, ctx);
      if (!isReadOnlyCommand(message.command)) figma.commitUndo();
      figma.ui.postMessage({ type: "response", id: message.id, ok: true, result: (_b = toPlain(result)) != null ? _b : null, ms: Date.now() - started });
    } catch (error) {
      if (!isReadOnlyCommand(message.command)) figma.commitUndo();
      const code = error instanceof PluginError ? error.code : "INTERNAL";
      const text = error instanceof Error ? error.message : String(error);
      figma.ui.postMessage({ type: "response", id: message.id, ok: false, error: { message: text, code }, ms: Date.now() - started });
    }
  }
  var queue = Promise.resolve();
  figma.showUI(__html__, { width: 340, height: 500, themeColors: true, title: "Figma MCP" });
  figma.ui.onmessage = (message) => {
    var _a;
    switch (message.type) {
      case "request":
        queue = queue.then(() => handleRequest(message));
        break;
      case "settings": {
        if (typeof message.port === "number") settings.port = message.port;
        if (typeof message.readOnly === "boolean") settings.readOnly = message.readOnly;
        figma.clientStorage.setAsync("settings", settings).catch(() => void 0);
        postMeta();
        break;
      }
      case "notify":
        figma.notify(String((_a = message.message) != null ? _a : ""), { timeout: 3e3 });
        break;
      case "resize":
        if (typeof message.height === "number") figma.ui.resize(340, message.height);
        break;
    }
  };
  figma.on("currentpagechange", postMeta);
  (async () => {
    try {
      const saved = await figma.clientStorage.getAsync("settings");
      if (saved && typeof saved.port === "number") settings.port = saved.port;
      if (saved && typeof saved.readOnly === "boolean") settings.readOnly = saved.readOnly;
    } catch (e) {
    }
    figma.ui.postMessage({ type: "init", meta: meta(), settings });
  })();
})();
