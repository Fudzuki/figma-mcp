// MCP ツールの定義。ほとんどのツールは同名のプラグインのコマンドにそのまま引数を渡す。

import { readFileSync } from "node:fs";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { isReadOnlyCommand } from "../shared/commands.ts";
import { APP_VERSION } from "../shared/protocol.ts";
import { describeSessions, FigmaBridge, FigmaError, noPluginHint, RELAY_LOG } from "./bridge.ts";
import {
  autoPath,
  decodeBase64,
  errorResult,
  jsonResult,
  MAX_INLINE_CHARS,
  MAX_INLINE_IMAGE_BYTES,
  resolveOutputPath,
  text,
  writeOutput,
} from "./output.ts";

type Args = Record<string, unknown>;
type Shape = Record<string, z.ZodType>;

interface ToolSpec {
  name: string;
  description: string;
  shape: Shape;
  /** プラグインのコマンド名（既定はツール名） */
  command?: string;
  destructive?: boolean;
  timeoutMs?: number;
  /** 引数をプラグインに渡す形に変える（ファイルの読み込みなど） */
  prepare?: (args: Args) => Promise<Args> | Args;
  /** 結果の返し方を変える */
  format?: (result: unknown, args: Args, note?: string) => CallToolResult;
}

// --- 共通の引数 ---

const nodeId = z.string().describe('Node ID such as "123:456" (instance sublayers look like "I12:3;45:6")');
const nodeIds = z.array(z.string()).min(1).describe("Node IDs");
const color = z
  .union([z.string(), z.object({ r: z.number(), g: z.number(), b: z.number(), a: z.number().optional() })])
  .describe('Color: "#RRGGBB", "#RRGGBBAA", "rgb()/rgba()" or {r,g,b,a} (0-1, or 0-255)');
const paints = z
  .array(z.any())
  .describe(
    'Paints. Each item: "#RRGGBB" | {type:"SOLID",color,opacity?} | {type:"GRADIENT_LINEAR"|"GRADIENT_RADIAL"|"GRADIENT_ANGULAR"|"GRADIENT_DIAMOND",gradientStops:[{color,position}],angle?} | {type:"IMAGE",imageHash,scaleMode}. [] clears.',
  );
const effects = z
  .array(z.any())
  .describe('Effects: [{type:"DROP_SHADOW"|"INNER_SHADOW",color:"#00000040",offset:{x,y},radius,spread?} | {type:"LAYER_BLUR"|"BACKGROUND_BLUR",radius}]');
const outputPath = z.string().optional().describe("Write the full JSON result to this file and return only a summary (useful for big trees)");
const depth = z.number().int().optional().describe("How deep to walk children. -1 = unlimited (default), 0 = this node only");
const parentId = z.string().optional().describe("Parent node ID (default: current page)");
const index = z.number().int().optional().describe("Insert position among the parent's children (0 = bottom)");
const sizing = z.enum(["FIXED", "HUG", "FILL"]);
const layoutChild = {
  layoutSizingHorizontal: sizing.optional().describe("FILL needs an auto-layout parent; HUG needs auto-layout or text"),
  layoutSizingVertical: sizing.optional(),
  layoutPositioning: z.enum(["AUTO", "ABSOLUTE"]).optional().describe("ABSOLUTE = ignore parent auto layout"),
};
const appearance = {
  fillColor: color.nullable().optional().describe("Solid fill. null = no fill"),
  fills: paints.optional(),
  strokeColor: color.nullable().optional(),
  strokes: paints.optional(),
  strokeWeight: z.number().optional(),
  strokeAlign: z.enum(["INSIDE", "OUTSIDE", "CENTER"]).optional(),
  cornerRadius: z.number().optional(),
  opacity: z.number().min(0).max(1).optional(),
  effects: effects.optional(),
  rotation: z.number().optional(),
  visible: z.boolean().optional(),
};
const position = {
  x: z.number().optional().describe("X relative to the parent. On a page without x/y, the node goes to the right of existing content"),
  y: z.number().optional().describe("Y relative to the parent"),
  parentId,
  index,
};
const autoLayout = {
  layoutMode: z.enum(["NONE", "HORIZONTAL", "VERTICAL", "GRID"]).optional(),
  layoutWrap: z.enum(["NO_WRAP", "WRAP"]).optional(),
  padding: z.number().optional().describe("All four sides"),
  paddingHorizontal: z.number().optional(),
  paddingVertical: z.number().optional(),
  paddingTop: z.number().optional(),
  paddingRight: z.number().optional(),
  paddingBottom: z.number().optional(),
  paddingLeft: z.number().optional(),
  itemSpacing: z.union([z.number(), z.literal("AUTO")]).optional().describe('Gap between children. "AUTO" = space between'),
  counterAxisSpacing: z.union([z.number(), z.literal("AUTO")]).nullable().optional().describe("Gap between wrapped rows (WRAP only)"),
  primaryAxisAlignItems: z.enum(["MIN", "MAX", "CENTER", "SPACE_BETWEEN"]).optional(),
  counterAxisAlignItems: z.enum(["MIN", "MAX", "CENTER", "BASELINE"]).optional(),
  strokesIncludedInLayout: z.boolean().optional(),
  itemReverseZIndex: z.boolean().optional(),
};
const textStyle = {
  fontFamily: z.string().optional(),
  fontStyle: z.string().optional().describe('Exact style name such as "Bold" or "SemiBold"'),
  fontWeight: z.number().optional().describe("100-900; resolved to a style that exists in the family"),
  italic: z.boolean().optional(),
  fontSize: z.number().optional(),
  color: color.optional().describe("Text color"),
  fills: paints.optional(),
  lineHeight: z.union([z.number(), z.string(), z.object({ value: z.number(), unit: z.string() })]).optional().describe('px number, "150%" or "AUTO"'),
  letterSpacing: z.union([z.number(), z.string(), z.object({ value: z.number(), unit: z.string() })]).optional().describe('px number or "2%"'),
  textAlignHorizontal: z.enum(["LEFT", "CENTER", "RIGHT", "JUSTIFIED"]).optional(),
  textAlignVertical: z.enum(["TOP", "CENTER", "BOTTOM"]).optional(),
  textAutoResize: z.enum(["NONE", "WIDTH_AND_HEIGHT", "HEIGHT", "TRUNCATE"]).optional(),
  textCase: z.enum(["ORIGINAL", "UPPER", "LOWER", "TITLE", "SMALL_CAPS", "SMALL_CAPS_FORCED"]).optional(),
  textDecoration: z.enum(["NONE", "UNDERLINE", "STRIKETHROUGH"]).optional(),
  paragraphSpacing: z.number().optional(),
  paragraphIndent: z.number().optional(),
  hyperlink: z.union([z.string(), z.null()]).optional().describe("URL, or null to remove"),
  textStyleId: z.string().optional(),
  listType: z.enum(["ORDERED", "UNORDERED", "NONE"]).optional(),
};
const imageSource = {
  imagePath: z.string().optional().describe("Local image file (PNG/JPG/GIF/WEBP, max 4096px)"),
  imageUrl: z.string().optional().describe("Image URL to download"),
  imageBase64: z.string().optional().describe("Base64 (data URI allowed)"),
};

// --- 引数の前処理 ---

async function loadImage(args: Args): Promise<Args> {
  const { imagePath, imageUrl, imageBase64, ...rest } = args;
  let bytes: Uint8Array;
  if (typeof imagePath === "string") bytes = readFileSync(resolveOutputPath(imagePath));
  else if (typeof imageUrl === "string") {
    const response = await fetch(imageUrl);
    if (!response.ok) throw new FigmaError(`画像をダウンロードできません（${response.status}）: ${imageUrl}`, "INVALID_PARAMS");
    bytes = new Uint8Array(await response.arrayBuffer());
  } else if (typeof imageBase64 === "string") bytes = Buffer.from(imageBase64.replace(/^data:[^,]+,/, ""), "base64");
  else throw new FigmaError("imagePath / imageUrl / imageBase64 のどれかを指定してください", "INVALID_PARAMS");
  return { ...rest, image: { $base64: Buffer.from(bytes).toString("base64") } };
}

// --- 結果の返し方 ---

function formatExport(result: unknown, args: Args, note?: string): CallToolResult {
  const r = result as { format: string; mimeType: string; name: string; nodeId: string; bytes?: unknown; svg?: string; width?: number; height?: number; scale?: number };
  const prefix = note ? `${note}\n` : "";
  if (r.svg !== undefined) {
    if (args.outputPath || r.svg.length > MAX_INLINE_CHARS) {
      const path = writeOutput((args.outputPath as string) ?? autoPath("export", "svg"), r.svg);
      return text(`${prefix}SVG を書き出しました: ${path}（${r.svg.length.toLocaleString()} 文字）`);
    }
    return text(prefix + r.svg);
  }
  const bytes = decodeBase64(r.bytes);
  if (!bytes) return errorResult("書き出した画像を受け取れませんでした");
  const ext = r.format === "JPG" ? "jpg" : r.format.toLowerCase();
  const info = `${r.name}（${r.nodeId}）${r.width}×${r.height}${r.scale ? ` @${r.scale}x` : ""} ${r.format} ${bytes.byteLength.toLocaleString()} bytes`;
  if (args.outputPath || r.format === "PDF" || bytes.byteLength > MAX_INLINE_IMAGE_BYTES) {
    const path = writeOutput((args.outputPath as string) ?? autoPath("export", ext), bytes);
    const reason = args.outputPath || r.format === "PDF" ? "" : "（大きいので画像としては返していません。scale を下げると直接見られます）";
    return text(`${prefix}書き出しました: ${path}\n${info}${reason}`);
  }
  return {
    content: [
      { type: "image", data: Buffer.from(bytes).toString("base64"), mimeType: r.mimeType },
      { type: "text", text: prefix + info },
    ],
  };
}

function formatExecute(result: unknown, args: Args, note?: string): CallToolResult {
  const r = result as { result: unknown; logs: string[]; ms: number };
  const bytes = decodeBase64(r.result);
  if (bytes) {
    const path = writeOutput((args.outputPath as string) ?? autoPath("execute", "bin"), bytes);
    return text(`${note ? `${note}\n` : ""}バイト列を返したのでファイルに書きました: ${path}（${bytes.byteLength} bytes）${r.logs.length ? `\n--- console ---\n${r.logs.join("\n")}` : ""}`);
  }
  return jsonResult("execute_code", r, { outputPath: args.outputPath as string | undefined, note });
}

// --- ツール一覧 ---

const TOOLS: ToolSpec[] = [
  // 読み取り
  {
    name: "get_document_info",
    description: "File name, all pages, the current page's top-level nodes and the current selection. Start here.",
    shape: {},
  },
  {
    name: "get_selection",
    description: "What the user has selected in Figma. detail=true returns full node info (same format as get_node_info).",
    shape: { detail: z.boolean().optional(), depth, outputPath },
  },
  {
    name: "read_my_design",
    description: "Full design info of the current selection (same format as get_node_info).",
    shape: { depth, includeHidden: z.boolean().optional(), maxNodes: z.number().int().optional(), outputPath },
  },
  {
    name: "get_node_info",
    description:
      "Implementation-oriented info of a node and its subtree: size/position, fills (hex, with style/variable names), strokes, per-corner radii, effects, auto layout (padding, gap, alignment, sizing), constraints, text (font, size, line height, letter spacing, mixed-style segments), component properties and bound variables. Default values are omitted. Big results are written to a file automatically.",
    shape: {
      nodeId,
      depth,
      includeHidden: z.boolean().optional().describe("Include hidden layers (default true)"),
      textSegments: z.boolean().optional().describe("Include per-range text styles (default true)"),
      maxNodes: z.number().int().optional().describe("Stop after this many nodes (default 20000)"),
      outputPath,
    },
  },
  {
    name: "get_nodes_info",
    description: "get_node_info for several nodes at once.",
    shape: { nodeIds, depth, includeHidden: z.boolean().optional(), textSegments: z.boolean().optional(), maxNodes: z.number().int().optional(), outputPath },
  },
  {
    name: "get_node_raw",
    description:
      "The node exactly as Figma's REST API (JSON_REST_V1) describes it, nothing dropped. Use fields/omit/depth to keep it small; big results go to a file.",
    shape: {
      nodeId,
      depth,
      fields: z.array(z.string()).optional().describe("Keep only these keys on every node (id/name/type/children always kept)"),
      omit: z.array(z.string()).optional().describe("Drop these keys on every node"),
      includeHidden: z.boolean().optional(),
      includeDefinitions: z.boolean().optional().describe("Also return the components / componentSets / styles maps"),
      outputPath,
    },
  },
  {
    name: "get_node_css",
    description: "CSS that Figma's Dev Mode generates for a node (and optionally its descendants).",
    shape: { nodeId, depth: z.number().int().optional().describe("0 = this node only (default), -1 = all descendants"), includeHidden: z.boolean().optional(), outputPath },
  },
  {
    name: "find_nodes",
    description: 'Search layers by name (substring, or "/regex/flags"), by text content, and/or by type. Returns id, name, type, bbox and path.',
    shape: {
      name: z.string().optional(),
      text: z.string().optional().describe("Match TEXT nodes whose characters contain this (or /regex/)"),
      types: z.array(z.string()).optional().describe('e.g. ["FRAME","INSTANCE","TEXT","COMPONENT"]'),
      rootId: z.string().optional().describe("Search under this node (default: current page)"),
      allPages: z.boolean().optional(),
      visibleOnly: z.boolean().optional(),
      limit: z.number().int().optional().describe("Default 200"),
    },
  },
  {
    name: "scan_text_nodes",
    description: "All text layers under a node with their text, font and path (read only; does not touch the design).",
    shape: { nodeId: z.string().optional().describe("Default: current page"), visibleOnly: z.boolean().optional().describe("Default true"), outputPath },
  },
  {
    name: "scan_nodes_by_types",
    description: "All nodes of the given types under a node.",
    shape: { nodeId: z.string().optional(), types: z.array(z.string()).min(1), visibleOnly: z.boolean().optional() },
  },
  { name: "get_styles", description: "Local paint, text, effect and grid styles with their values.", shape: { outputPath } },
  {
    name: "get_variables",
    description: "Local variable collections, modes and every variable's value per mode (colors as hex, aliases by name). Design tokens live here.",
    shape: {
      collection: z.string().optional().describe("Filter by collection name or ID"),
      includeScopes: z.boolean().optional(),
      includeLibraries: z.boolean().optional().describe("Also list variable collections available from team libraries"),
      outputPath,
    },
  },
  {
    name: "get_local_components",
    description: "Components and component sets in this file (all pages).",
    shape: { name: z.string().optional().describe("Filter by name (substring or /regex/)"), includeProperties: z.boolean().optional(), outputPath },
  },
  {
    name: "get_instance_overrides",
    description: "Component properties and overridden fields of an instance (selected one if omitted).",
    shape: { instanceNodeId: z.string().optional() },
  },
  {
    name: "get_annotations",
    description: "Dev Mode annotations under a node (or the current page) and the annotation categories.",
    shape: { nodeId: z.string().optional(), includeCategories: z.boolean().optional() },
  },
  { name: "get_reactions", description: "Prototype reactions (interactions) on the nodes and their descendants.", shape: { nodeIds } },
  {
    name: "export_node_as_image",
    description:
      "Render a node. PNG/JPG come back as an image you can see (or a file if large / outputPath given), SVG as text, PDF as a file.",
    shape: {
      nodeId,
      format: z.enum(["PNG", "JPG", "SVG", "PDF"]).optional(),
      scale: z.number().positive().optional().describe("Default 1"),
      width: z.number().positive().optional().describe("Export at this width instead of scale"),
      height: z.number().positive().optional(),
      contentsOnly: z.boolean().optional(),
      useAbsoluteBounds: z.boolean().optional(),
      svgOutlineText: z.boolean().optional().describe("SVG: convert text to paths (default true)"),
      svgIdAttribute: z.boolean().optional(),
      outputPath: z.string().optional().describe("Save to this file"),
    },
    timeoutMs: 300_000,
    format: formatExport,
  },
  { name: "get_fonts", description: "Fonts available on this machine (filter by family name).", shape: { query: z.string().optional(), limit: z.number().int().optional() } },
  {
    name: "lint_design",
    description:
      "Check what you built before reporting done. Listed first: frames named like an existing component but not instances (should-be-instance) and repeated identical frame structures that should become a component (repeated-structure). Then default/HTML-tag layer names, groups, frames with several children but no auto layout, redundant single-child wrappers, colors not bound to variables/styles, text without a text style, missing fonts, overlapping top-level nodes or variants. Read-only.",
    shape: {
      nodeId: z.string().optional().describe("Root to check (default: selection, else the current page)"),
      limit: z.number().int().optional().describe("Max issues listed (default 100; summary counts all)"),
      outputPath,
    },
  },
  {
    name: "set_current_page",
    description: "Switch the page shown in Figma.",
    shape: { pageId: z.string().optional(), pageName: z.string().optional() },
  },
  { name: "set_focus", description: "Select a node and scroll to it (switches page if needed).", shape: { nodeId } },
  { name: "set_selections", description: "Select several nodes and scroll to them.", shape: { nodeIds } },
  {
    name: "notify",
    description: "Show a toast message in Figma.",
    shape: { message: z.string(), timeout: z.number().optional(), error: z.boolean().optional() },
  },

  // 作成
  {
    name: "create_frame",
    description:
      "Create a frame, optionally with auto layout (axes without width/height hug their content). No fill unless fillColor/fills is given. Name it by role, not HTML tags (results carry warnings for names like div / Frame 1). Returns the new node ID.",
    shape: {
      name: z.string().optional(),
      width: z.number().optional(),
      height: z.number().optional(),
      ...position,
      ...appearance,
      clipsContent: z.boolean().optional(),
      ...autoLayout,
      ...layoutChild,
    },
  },
  {
    name: "create_rectangle",
    description: "Create a rectangle.",
    shape: { name: z.string().optional(), width: z.number().optional(), height: z.number().optional(), ...position, ...appearance, ...layoutChild },
  },
  {
    name: "create_ellipse",
    description: "Create an ellipse.",
    shape: { name: z.string().optional(), width: z.number().optional(), height: z.number().optional(), ...position, ...appearance, ...layoutChild },
  },
  {
    name: "create_shape",
    description: "Create RECTANGLE / ELLIPSE / POLYGON / STAR / LINE.",
    shape: {
      shape: z.enum(["RECTANGLE", "ELLIPSE", "POLYGON", "STAR", "LINE"]),
      name: z.string().optional(),
      width: z.number().optional(),
      height: z.number().optional(),
      length: z.number().optional().describe("LINE length"),
      pointCount: z.number().int().optional(),
      innerRadius: z.number().optional().describe("STAR inner radius ratio 0-1"),
      ...position,
      ...appearance,
      ...layoutChild,
    },
  },
  {
    name: "create_text",
    description:
      "Create a text layer. Without fontFamily, Japanese text uses an installed Japanese font (Noto Sans JP / Hiragino) and other text uses Inter. Set width to make it wrap.",
    shape: {
      text: z.string(),
      name: z.string().optional(),
      ...position,
      width: z.number().optional().describe("Fixed width (text wraps, height auto)"),
      fontColor: color.optional(),
      ...textStyle,
      opacity: z.number().optional(),
      ...layoutChild,
    },
  },
  {
    name: "create_section",
    description: "Create a section on the page (or inside another section).",
    shape: { name: z.string().optional(), x: z.number().optional(), y: z.number().optional(), width: z.number().optional(), height: z.number().optional(), parentId, fillColor: color.optional() },
  },
  { name: "create_page", description: "Add a page.", shape: { name: z.string().optional(), index, switchTo: z.boolean().optional() } },
  {
    name: "create_from_svg",
    description: "Create vector layers from SVG markup or an SVG file (icons, illustrations).",
    shape: { svg: z.string().optional(), svgPath: z.string().optional().describe("Local .svg file"), name: z.string().optional(), width: z.number().optional(), height: z.number().optional(), ...position, ...layoutChild },
    prepare: (args) => {
      const { svgPath, ...rest } = args;
      return typeof svgPath === "string" ? { ...rest, svg: readFileSync(resolveOutputPath(svgPath), "utf8") } : rest;
    },
  },
  {
    name: "create_image",
    description: "Place an image (local file, URL or base64) as a rectangle with an image fill, sized to the image unless width/height given.",
    shape: { ...imageSource, name: z.string().optional(), width: z.number().optional(), height: z.number().optional(), scaleMode: z.enum(["FILL", "FIT", "CROP", "TILE"]).optional(), ...position, cornerRadius: z.number().optional(), ...layoutChild },
    prepare: loadImage,
  },
  {
    name: "clone_node",
    description: "Duplicate a node (placed right above the original unless parentId given).",
    shape: { nodeId, x: z.number().optional(), y: z.number().optional(), parentId, index, name: z.string().optional() },
  },
  { name: "group_nodes", description: "Group nodes.", shape: { nodeIds, name: z.string().optional(), parentId, index } },
  { name: "ungroup_node", description: "Ungroup a group (children move to its parent).", shape: { nodeId } },
  {
    name: "boolean_operation",
    description: "Union / subtract / intersect / exclude shapes.",
    shape: { nodeIds, operation: z.enum(["UNION", "SUBTRACT", "INTERSECT", "EXCLUDE"]), name: z.string().optional() },
  },
  { name: "flatten_nodes", description: "Flatten nodes into one vector.", shape: { nodeIds, name: z.string().optional() } },
  { name: "delete_node", description: "Delete a node. Show it to the user and get consent first.", shape: { nodeId }, destructive: true },
  { name: "delete_multiple_nodes", description: "Delete several nodes. Show them to the user and get consent first.", shape: { nodeIds }, destructive: true },

  // 変更
  {
    name: "set_fill_color",
    description: "Replace fills with one solid color. Alpha 0 is allowed.",
    shape: { nodeId, color: color.optional(), r: z.number().optional(), g: z.number().optional(), b: z.number().optional(), a: z.number().optional() },
  },
  {
    name: "set_fills",
    description: "Replace fills (or strokes with target=strokes) with any paints: solid, gradients, images.",
    shape: { nodeId, fills: paints, target: z.enum(["fills", "strokes"]).optional() },
  },
  {
    name: "set_stroke_color",
    description: "Set a solid stroke (color null removes strokes), weight, alignment, dashes, or per-side weights.",
    shape: {
      nodeId,
      color: color.nullable().optional(),
      r: z.number().optional(),
      g: z.number().optional(),
      b: z.number().optional(),
      a: z.number().optional(),
      weight: z.number().optional(),
      align: z.enum(["INSIDE", "OUTSIDE", "CENTER"]).optional(),
      dashPattern: z.array(z.number()).optional(),
      weights: z.object({ top: z.number().optional(), right: z.number().optional(), bottom: z.number().optional(), left: z.number().optional() }).optional(),
    },
  },
  { name: "set_effects", description: "Replace effects (shadows, blurs). [] clears.", shape: { nodeId, effects } },
  {
    name: "set_corner_radius",
    description: "Uniform radius or individual corners.",
    shape: {
      nodeId,
      radius: z.number().optional(),
      topLeft: z.number().optional(),
      topRight: z.number().optional(),
      bottomRight: z.number().optional(),
      bottomLeft: z.number().optional(),
      corners: z.array(z.boolean()).length(4).optional().describe("Legacy: which corners get radius [TL,TR,BR,BL]"),
      smoothing: z.number().min(0).max(1).optional().describe("iOS-style corner smoothing"),
    },
  },
  { name: "move_node", description: "Set x / y (relative to parent).", shape: { nodeId, x: z.number().optional(), y: z.number().optional() } },
  {
    name: "resize_node",
    description: "Set width / height.",
    shape: { nodeId, width: z.number().positive().optional(), height: z.number().positive().optional(), withoutConstraints: z.boolean().optional().describe("Don't resize children by their constraints") },
  },
  {
    name: "set_parent",
    description: "Move a node into another parent (keeps its on-screen position unless x/y given). Also reorders with index.",
    shape: { nodeId, parentId: z.string(), index, x: z.number().optional(), y: z.number().optional(), keepPosition: z.boolean().optional() },
  },
  { name: "rename_node", description: "Rename a layer.", shape: { nodeId, name: z.string() } },
  {
    name: "set_image_fill",
    description: "Fill a node with an image (local file, URL or base64).",
    shape: { nodeId, ...imageSource, scaleMode: z.enum(["FILL", "FIT", "CROP", "TILE"]).optional(), append: z.boolean().optional().describe("Add on top of existing fills") },
    prepare: loadImage,
  },
  {
    name: "set_node_properties",
    description:
      'Set any Plugin API properties at once, e.g. {"opacity":0.5,"visible":false,"constraints":{"horizontal":"STRETCH","vertical":"MIN"},"layoutGrow":1,"minWidth":120,"clipsContent":true}. fills/strokes/effects accept the simple formats; text props (fontSize, lineHeight, characters…) load fonts automatically.',
    shape: { nodeId: z.string().optional(), nodeIds: z.array(z.string()).optional(), properties: z.record(z.string(), z.any()) },
  },

  // テキスト
  {
    name: "set_text_content",
    description: "Replace all text of a text layer. Works with mixed fonts (all fonts are loaded first). The whole text takes the first character's style; use replace_text to keep partial styles.",
    shape: { nodeId, text: z.string() },
  },
  {
    name: "set_multiple_text_contents",
    description: "Replace text of many text layers in one call.",
    shape: { nodeId: z.string().optional(), text: z.array(z.object({ nodeId: z.string(), text: z.string() })).min(1) },
    timeoutMs: 300_000,
  },
  {
    name: "replace_text",
    description: "Find and replace inside text layers while keeping each part's style (bold, color, links…). Works on a text node or every text under a container.",
    shape: {
      nodeId: z.string().optional().describe("Text node or container (default: current page)"),
      find: z.string(),
      replace: z.string(),
      all: z.boolean().optional().describe("Replace every occurrence (default true)"),
      caseSensitive: z.boolean().optional(),
      regex: z.boolean().optional().describe("Treat find as a regular expression ($1 etc. allowed in replace)"),
    },
  },
  {
    name: "set_text_style",
    description: "Change text style for the whole layer, or for characters [start, end) only.",
    shape: { nodeId, start: z.number().int().optional(), end: z.number().int().optional(), ...textStyle, textTruncation: z.enum(["DISABLED", "ENDING"]).optional(), maxLines: z.number().int().nullable().optional() },
  },

  // Auto Layout
  {
    name: "set_auto_layout",
    description: "Configure auto layout in one call: direction, wrap, padding, gap, alignment and the frame's own sizing (HUG/FIXED/FILL).",
    shape: { nodeId, ...autoLayout, layoutSizingHorizontal: sizing.optional(), layoutSizingVertical: sizing.optional() },
  },
  {
    name: "set_layout_mode",
    description: "Turn auto layout on/off and set direction.",
    shape: { nodeId, layoutMode: z.enum(["NONE", "HORIZONTAL", "VERTICAL", "GRID"]), layoutWrap: z.enum(["NO_WRAP", "WRAP"]).optional() },
  },
  {
    name: "set_padding",
    description: "Auto layout padding.",
    shape: {
      nodeId,
      padding: z.number().optional(),
      paddingHorizontal: z.number().optional(),
      paddingVertical: z.number().optional(),
      paddingTop: z.number().optional(),
      paddingRight: z.number().optional(),
      paddingBottom: z.number().optional(),
      paddingLeft: z.number().optional(),
    },
  },
  {
    name: "set_axis_align",
    description: "Auto layout alignment.",
    shape: { nodeId, primaryAxisAlignItems: autoLayout.primaryAxisAlignItems, counterAxisAlignItems: autoLayout.counterAxisAlignItems },
  },
  {
    name: "set_layout_sizing",
    description: "Hug / fixed / fill for any layer (children of auto layout included).",
    shape: { nodeId, layoutSizingHorizontal: sizing.optional(), layoutSizingVertical: sizing.optional() },
  },
  { name: "set_item_spacing", description: "Auto layout gap.", shape: { nodeId, itemSpacing: autoLayout.itemSpacing, counterAxisSpacing: autoLayout.counterAxisSpacing } },

  // コンポーネント
  {
    name: "create_component",
    description: "Turn an existing node into a component (nodeId), or create an empty component.",
    shape: { nodeId: z.string().optional(), name: z.string().optional(), description: z.string().optional(), width: z.number().optional(), height: z.number().optional(), ...position },
  },
  {
    name: "combine_as_variants",
    description:
      'Combine components named like "Size=Large, State=Hover" into a component set. Overlapping variants are laid out in a grid (last property = columns).',
    shape: { nodeIds, name: z.string().optional(), description: z.string().optional(), parentId },
  },
  {
    name: "add_component_property",
    description:
      "Add a TEXT / BOOLEAN / INSTANCE_SWAP property to a component or component set (a variant redirects to its set) and link layers inside it: TEXT → text content, BOOLEAN → visibility, INSTANCE_SWAP → nested instance. Returns the real property key (\"Label#12:0\"); use it as is.",
    shape: {
      nodeId: z.string().describe("Component, component set, or a variant"),
      name: z.string().describe('Property name, e.g. "Label" or "Show icon"'),
      type: z.enum(["TEXT", "BOOLEAN", "INSTANCE_SWAP"]),
      defaultValue: z.union([z.string(), z.boolean()]).optional().describe("Defaults to the first linked layer's current text / visibility / main component ID"),
      targetNodeIds: z.array(z.string()).optional().describe("Layers inside the component to link (e.g. the label text in every variant)"),
    },
  },
  {
    name: "create_component_instance",
    description: "Place an instance of a local component (componentId; a component set ID uses its default variant) or a library component (componentKey). Pick a variant with variant and set properties at once.",
    shape: {
      componentId: z.string().optional(),
      componentKey: z.string().optional(),
      variant: z.record(z.string(), z.string()).optional().describe('e.g. {"Size":"Large","State":"Hover"}'),
      properties: z.record(z.string(), z.union([z.string(), z.boolean()])).optional().describe('Component properties; names without the "#id" suffix are fine'),
      name: z.string().optional(),
      ...position,
      ...layoutChild,
    },
  },
  {
    name: "set_instance_properties",
    description: 'Set component properties / variant of an instance, e.g. {"Label":"Save","Size":"Large","Show icon":false}.',
    shape: { nodeId, properties: z.record(z.string(), z.union([z.string(), z.boolean()])) },
  },
  { name: "swap_component", description: "Swap an instance to another component.", shape: { nodeId, componentId: z.string().optional(), componentKey: z.string().optional() } },
  { name: "detach_instance", description: "Detach an instance into a plain frame.", shape: { nodeId } },
  { name: "reset_instance_overrides", description: "Remove all overrides from an instance.", shape: { nodeId } },
  {
    name: "set_instance_overrides",
    description: "Copy overrides (texts, colors, properties…) from one instance to other instances.",
    shape: { sourceInstanceId: z.string(), targetNodeIds: nodeIds },
  },

  // 変数・スタイル
  {
    name: "create_variable_collection",
    description: "Create a variable collection with modes (e.g. [\"Light\",\"Dark\"]).",
    shape: { name: z.string(), modes: z.array(z.string()).optional() },
  },
  {
    name: "create_variable",
    description: 'Create a variable. values maps mode name/ID to value (colors as hex, {alias:"other/variable"} for aliases).',
    shape: {
      collectionId: z.string().describe("Collection ID or name"),
      name: z.string().describe('e.g. "color/primary"'),
      type: z.enum(["COLOR", "FLOAT", "STRING", "BOOLEAN"]),
      values: z.record(z.string(), z.any()).optional(),
      value: z.any().optional().describe("Value for the default mode"),
      description: z.string().optional(),
      scopes: z.array(z.string()).optional().describe('Where it can be used, e.g. ["FRAME_FILL","SHAPE_FILL"], ["TEXT_FILL"], ["GAP"], ["CORNER_RADIUS"]. Omitted = all properties'),
      codeSyntax: z.record(z.string(), z.string()).optional().describe('{"WEB":"var(--color-primary)"}'),
    },
  },
  {
    name: "set_variable_value",
    description: "Set a variable's value for a mode (default mode if omitted).",
    shape: { variableId: z.string().describe("Variable ID or name"), mode: z.string().optional(), value: z.any() },
  },
  {
    name: "bind_variable",
    description:
      "Bind a variable to a node property (variableId null unbinds). field: fills/strokes (paintIndex), effects (effectIndex, effectField), or width, height, itemSpacing, paddingLeft…, cornerRadius, topLeftRadius…, opacity, strokeWeight, visible, characters, minWidth…",
    shape: {
      nodeId,
      field: z.string(),
      variableId: z.string().nullable().describe("Variable ID or name; null to unbind"),
      paintIndex: z.number().int().optional(),
      effectIndex: z.number().int().optional(),
      effectField: z.string().optional(),
    },
  },
  {
    name: "create_style",
    description: "Create a local style: PAINT (color/paints), TEXT (font props), EFFECT (effects) or GRID.",
    shape: {
      type: z.enum(["PAINT", "TEXT", "EFFECT", "GRID"]),
      name: z.string(),
      description: z.string().optional(),
      color: color.optional(),
      paints: paints.optional(),
      fontFamily: z.string().optional(),
      fontStyle: z.string().optional(),
      fontWeight: z.number().optional(),
      fontSize: z.number().optional(),
      lineHeight: textStyle.lineHeight,
      letterSpacing: textStyle.letterSpacing,
      textCase: textStyle.textCase,
      textDecoration: textStyle.textDecoration,
      paragraphSpacing: z.number().optional(),
      effects: effects.optional(),
      layoutGrids: z.array(z.any()).optional(),
    },
  },
  {
    name: "apply_style",
    description: "Apply a style (by ID, name, or library key) to a node's fill / stroke / text / effect / grid. styleId null detaches.",
    shape: { nodeId, target: z.enum(["fill", "stroke", "text", "effect", "grid"]), styleId: z.string().nullable().describe("Style ID, exact name, or library style key") },
  },

  // 注釈・FigJam
  {
    name: "set_annotation",
    description: "Add a Dev Mode annotation (keeps existing ones). mode=replace replaces all; annotationIndex updates one.",
    shape: {
      nodeId,
      labelMarkdown: z.string(),
      categoryId: z.string().optional(),
      properties: z.array(z.object({ type: z.string() })).optional().describe('Pinned properties, e.g. [{"type":"width"},{"type":"fills"}]'),
      mode: z.enum(["append", "replace"]).optional(),
      annotationIndex: z.number().int().optional(),
    },
  },
  {
    name: "set_multiple_annotations",
    description: "Add annotations to many nodes.",
    shape: {
      nodeId: z.string().optional(),
      annotations: z.array(z.object({ nodeId: z.string(), labelMarkdown: z.string(), categoryId: z.string().optional(), properties: z.array(z.object({ type: z.string() })).optional() })).min(1),
      mode: z.enum(["append", "replace"]).optional(),
    },
  },
  { name: "clear_annotations", description: "Remove all annotations from a node.", shape: { nodeId }, destructive: true },
  {
    name: "set_default_connector",
    description: "Remember a connector to copy for create_connections (finds one on the page if omitted).",
    shape: { connectorId: z.string().optional() },
  },
  {
    name: "create_connections",
    description: "Draw connector lines between nodes (FigJam, or Figma after set_default_connector).",
    shape: { connections: z.array(z.object({ startNodeId: z.string(), endNodeId: z.string(), text: z.string().optional() })).min(1) },
  },

  // 何でもできる
  {
    name: "execute_code",
    description:
      "Run any JavaScript against the Figma Plugin API inside the plugin and return the result. Use it for anything the other tools don't cover (bulk edits, prototyping reactions, plugin data, complex queries…). " +
      "`code` is either an expression or an async function body (use `return`). In scope: `figma`, `args`, `console` (logs are returned), and `helpers` = { getNode(id), serialize(node, {depth}), brief(node), nodePath(node), parseColor, toHex, solidPaint(color), normalizePaints, normalizeEffects, loadFont(fontName), loadTextNodeFonts(textNode), resolveFont(family, style?, weight?), listFonts(), sleep(ms), progress(msg), run(command, params) }. " +
      "Nodes in the result are shortened to {id,name,type,x,y,width,height}. Load fonts before editing text. Each call is one undo step.",
    shape: {
      code: z.string(),
      args: z.record(z.string(), z.any()).optional().describe("Passed to the code as `args`"),
      timeoutMs: z.number().int().positive().optional().describe("Default 120000"),
      outputPath,
    },
    timeoutMs: 600_000,
    format: formatExecute,
  },
  {
    name: "batch",
    description:
      'Run several commands in one round trip and one undo step, e.g. [{"command":"create_frame","params":{...}},{"command":"create_text","params":{"parentId":"$0.id",...}}]. command is any tool name above (not batch). A string param "$<index>.<path>" is replaced by that earlier operation\'s result (e.g. "$0.id", "$2.linked.0.id"). Results come back per operation.',
    shape: {
      operations: z.array(z.object({ command: z.string(), params: z.record(z.string(), z.any()).optional() })).min(1),
      stopOnError: z.boolean().optional().describe("Default true"),
    },
    timeoutMs: 600_000,
    prepare: async (args) => {
      // 画像・SVG のファイルパスなどは、各ツールと同じ前処理をここで済ませてから送る
      const operations = [];
      for (const op of args.operations as Array<{ command: string; params?: Args }>) {
        const spec = TOOLS.find((t) => t.name === op.command);
        operations.push({ command: op.command, params: spec?.prepare ? await spec.prepare(op.params ?? {}) : (op.params ?? {}) });
      }
      return { ...args, operations };
    },
  },
];

export const INSTRUCTIONS = `Figma MCP (v${APP_VERSION}) reads and edits the file open in Figma desktop through the "Figma MCP" plugin.
- Connection is automatic when exactly one plugin window is open; otherwise call join_channel. If no plugin is open, ask the user to open Plugins → Development → Figma MCP.
- Start with get_document_info / get_selection, then get_node_info on the part you need (use depth to limit). Big results are saved to a file and you get the path: read it with jq.
- get_node_info includes auto layout, padding, gaps, per-corner radii, effects, mixed text styles, variables and component properties. get_node_raw returns the REST API JSON untouched. get_node_css returns Dev Mode CSS. export_node_as_image lets you see the design.
- Edits apply immediately to the user's file. Each tool call is one undo step in Figma. Before deleting or bulk-editing, show the targets (set_focus / set_selections) and get consent.
- When building designs: first read the file's existing components, variables, styles and naming (get_local_components / get_variables / get_styles). Name layers by role, use auto layout frames instead of x/y, reuse components (instances, variants), bind colors/spacing to variables. Finish with lint_design (fix should-be-instance / repeated-structure first) and export_node_as_image.
- execute_code runs arbitrary Plugin API code for anything not covered; batch runs many commands in one undo step and can pass earlier results on ("$0.id").
- If the plugin is in read-only mode, write tools fail with READ_ONLY; ask the user to turn it off in the plugin window.`;

function formatError(error: unknown) {
  if (error instanceof FigmaError) return `${error.message}${error.code && error.code !== "INTERNAL" ? ` [${error.code}]` : ""}`;
  return error instanceof Error ? error.message : String(error);
}

export function registerTools(server: McpServer, bridge: FigmaBridge) {
  /** 初めて自動で繋いだときに一言添える */
  let announced: string | null = null;
  const connectionNote = () => {
    if (!bridge.channel || announced === bridge.channel || !bridge.meta) return undefined;
    announced = bridge.channel;
    return `（Figma「${bridge.meta.fileName}」のプラグイン ${bridge.channel} に接続しました）`;
  };

  for (const spec of TOOLS) {
    const command = spec.command ?? spec.name;
    const readOnly = isReadOnlyCommand(command);
    server.registerTool(
      spec.name,
      {
        description: spec.description,
        inputSchema: spec.shape,
        annotations: { readOnlyHint: readOnly, destructiveHint: spec.destructive ?? false, openWorldHint: false },
      },
      async (args: Args, extra) => {
        try {
          const { outputPath, ...rest } = args;
          const params = spec.prepare ? await spec.prepare(rest) : rest;
          const progressToken = extra._meta?.progressToken;
          let step = 0;
          // プラグイン側の上限（execute_code の timeoutMs）より先にこちらが諦めないようにする
          const pluginTimeout = typeof params.timeoutMs === "number" ? params.timeoutMs + 10_000 : 0;
          const result = await bridge.request(command, params, {
            timeoutMs: spec.timeoutMs === undefined ? undefined : Math.max(spec.timeoutMs, pluginTimeout),
            onProgress: (data) => {
              if (progressToken === undefined) return;
              step++;
              extra
                .sendNotification({
                  method: "notifications/progress",
                  params: { progressToken, progress: data.processed ?? data.progress ?? step, total: data.total, message: data.message },
                })
                .catch(() => undefined);
            },
          });
          const note = connectionNote();
          if (spec.format) return spec.format(result, { ...args }, note);
          return jsonResult(spec.name, result, { outputPath: outputPath as string | undefined, note });
        } catch (error) {
          return errorResult(formatError(error));
        }
      },
    );
  }

  server.registerTool(
    "join_channel",
    {
      description: "Connect to a Figma plugin window by its channel name (shown in the plugin). Without a channel, lists the open plugin windows and connects if there is exactly one.",
      inputSchema: { channel: z.string().optional() },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ channel }) => {
      try {
        if (channel) {
          const session = await bridge.join(channel);
          announced = session.channel;
          return text(`Figma「${session.meta.fileName}」（ページ: ${session.meta.pageName}）のプラグイン ${session.channel} に接続しました。`);
        }
        const sessions = await bridge.listSessions();
        if (sessions.length === 0) return errorResult(noPluginHint());
        if (sessions.length === 1) {
          const session = await bridge.join(sessions[0]!.channel);
          announced = session.channel;
          return text(`Figma「${session.meta.fileName}」（ページ: ${session.meta.pageName}）のプラグイン ${session.channel} に接続しました。`);
        }
        return text(`Figma のプラグインが ${sessions.length} 個開いています。channel を指定して呼び直してください:\n${describeSessions(sessions)}`);
      } catch (error) {
        return errorResult(formatError(error));
      }
    },
  );

  server.registerTool(
    "get_status",
    {
      description: "Connection status: relay server, open Figma plugin windows, and the channel this session talks to.",
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      try {
        const sessions = await bridge.listSessions();
        return text(
          JSON.stringify({
            mcpServer: APP_VERSION,
            relay: { url: bridge.url, version: bridge.relayVersion, log: RELAY_LOG },
            joinedChannel: bridge.channel,
            sessions: sessions.map((s) => ({ channel: s.channel, ...s.meta })),
          }),
        );
      } catch (error) {
        return errorResult(formatError(error));
      }
    },
  );
}

export { TOOLS };
