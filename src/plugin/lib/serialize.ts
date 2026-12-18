// ノードを「実装に使える」JSON にする。
// get_node_info で返す余白・間隔・隅ごとの角丸・影・文字の部分スタイル・変数・
// コンポーネントのプロパティを含め、既定値のものは省いて短くする。

import { simplifyEffect, simplifyPaint, toHex } from "./color.ts";
import { isMixed, round } from "./util.ts";

export interface SerializeOptions {
  /** 子をたどる深さ。-1 で無制限、0 でそのノードだけ（子は childCount だけ） */
  depth?: number;
  /** 非表示のノードも含める（既定 true） */
  includeHidden?: boolean;
  /** 文字の部分スタイルを segments として出す（既定 true） */
  textSegments?: boolean;
  /** 子孫を何件まで出すか（超えたら打ち切って truncated を付ける） */
  maxNodes?: number;
}

/** スタイル名・変数名の問い合わせをまとめてキャッシュする */
export class NameResolver {
  private styles = new Map<string, string | null>();
  private variables = new Map<string, string | null>();

  async style(id: string | typeof figma.mixed | undefined): Promise<string | undefined> {
    if (!id || isMixed(id)) return isMixed(id) ? "MIXED" : undefined;
    if (!this.styles.has(id)) {
      try {
        const style = await figma.getStyleByIdAsync(id);
        this.styles.set(id, style ? style.name : null);
      } catch {
        this.styles.set(id, null);
      }
    }
    return this.styles.get(id) ?? id;
  }

  async variable(id: string): Promise<string> {
    if (!this.variables.has(id)) {
      try {
        const variable = await figma.variables.getVariableByIdAsync(id);
        this.variables.set(id, variable ? variable.name : null);
      } catch {
        this.variables.set(id, null);
      }
    }
    return this.variables.get(id) ?? id;
  }

  /** simplifyPaint などの同期処理から引けるよう、先に変数名を読み込んでおく */
  async preloadPaints(paints: ReadonlyArray<Paint>) {
    for (const paint of paints) {
      if (paint.type === "SOLID" && paint.boundVariables?.color) await this.variable(paint.boundVariables.color.id);
    }
  }

  cachedVariable = (id: string) => this.variables.get(id) ?? undefined;
}

function rect(box: Rect | null | undefined) {
  if (!box) return undefined;
  return { x: round(box.x), y: round(box.y), width: round(box.width), height: round(box.height) };
}

export function lineHeightValue(value: LineHeight | typeof figma.mixed): unknown {
  if (isMixed(value)) return "MIXED";
  if (value.unit === "AUTO") return "AUTO";
  if (value.unit === "PIXELS") return round(value.value);
  return `${round(value.value)}%`;
}

export function letterSpacingValue(value: LetterSpacing | typeof figma.mixed): unknown {
  if (isMixed(value)) return "MIXED";
  if (value.unit === "PIXELS") return round(value.value, 3);
  return `${round(value.value, 3)}%`;
}

async function paintsValue(paints: ReadonlyArray<Paint> | typeof figma.mixed, resolver: NameResolver) {
  if (isMixed(paints)) return "MIXED";
  await resolver.preloadPaints(paints);
  return paints.map((p) => simplifyPaint(p, resolver.cachedVariable));
}

async function boundVariablesValue(node: SceneNode, resolver: NameResolver) {
  const bound = (node as SceneNodeMixin).boundVariables;
  if (!bound) return undefined;
  const result: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(bound)) {
    // 塗り・線の色は fills / strokes の中に variable として出すので省く
    if (field === "fills" || field === "strokes" || value === undefined) continue;
    if (Array.isArray(value)) {
      const names = [];
      for (const alias of value) names.push(alias ? await resolver.variable(alias.id) : null);
      result[field] = names;
    } else if (typeof value === "object" && value !== null && "id" in value) {
      result[field] = await resolver.variable((value as VariableAlias).id);
    } else if (typeof value === "object" && value !== null) {
      // componentProperties や textRangeFills など入れ子のもの
      const nested: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, VariableAlias>)) {
        if (v && typeof v === "object" && "id" in v) nested[k] = await resolver.variable(v.id);
      }
      result[field] = nested;
    }
  }
  return Object.keys(result).length ? result : undefined;
}

function isAutoLayoutParent(node: BaseNode | null): node is FrameNode {
  return !!node && "layoutMode" in node && (node as FrameNode).layoutMode !== "NONE";
}

async function textValue(node: TextNode, resolver: NameResolver, withSegments: boolean) {
  const fontName = node.fontName;
  const text: Record<string, unknown> = { characters: node.characters };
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
  const textStyle = await resolver.style(node.textStyleId as string | typeof figma.mixed);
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
      "fillStyleId",
    ]);
    if (segments.length > 1) {
      const out = [];
      for (const s of segments) {
        await resolver.preloadPaints(s.fills);
        const segment: Record<string, unknown> = {
          start: s.start,
          end: s.end,
          characters: s.characters,
          fontFamily: s.fontName.family,
          fontStyle: s.fontName.style,
          fontWeight: s.fontWeight,
          fontSize: round(s.fontSize),
          lineHeight: lineHeightValue(s.lineHeight),
          letterSpacing: letterSpacingValue(s.letterSpacing),
          fills: s.fills.map((p) => simplifyPaint(p, resolver.cachedVariable)),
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

function layoutContainerValue(node: FrameNode | ComponentNode | ComponentSetNode | InstanceNode) {
  const layout: Record<string, unknown> = {
    mode: node.layoutMode,
    padding: {
      top: round(node.paddingTop),
      right: round(node.paddingRight),
      bottom: round(node.paddingBottom),
      left: round(node.paddingLeft),
    },
    itemSpacing: round(node.itemSpacing),
    primaryAxisAlignItems: node.primaryAxisAlignItems,
    counterAxisAlignItems: node.counterAxisAlignItems,
    sizingHorizontal: node.layoutSizingHorizontal,
    sizingVertical: node.layoutSizingVertical,
  };
  if (node.layoutWrap === "WRAP") {
    layout.wrap = "WRAP";
    layout.counterAxisSpacing = node.counterAxisSpacing === null ? "AUTO" : round(node.counterAxisSpacing);
    layout.counterAxisAlignContent = node.counterAxisAlignContent;
  }
  if (node.itemReverseZIndex) layout.itemReverseZIndex = true;
  if (node.strokesIncludedInLayout) layout.strokesIncludedInLayout = true;
  if ((node.layoutMode as string) === "GRID") {
    const grid = node as unknown as Record<string, unknown>;
    for (const key of ["gridRowCount", "gridColumnCount", "gridRowGap", "gridColumnGap"]) {
      if (grid[key] !== undefined) layout[key] = grid[key];
    }
    for (const key of ["gridRowSizes", "gridColumnSizes"]) {
      const sizes = grid[key];
      if (Array.isArray(sizes)) layout[key] = sizes.map((s: { type?: unknown; value?: unknown }) => ({ type: s.type, value: s.value }));
    }
  }
  return layout;
}

function componentPropertyDefinitionsValue(defs: ComponentPropertyDefinitions) {
  const result: Record<string, unknown> = {};
  for (const [name, def] of Object.entries(defs)) {
    const entry: Record<string, unknown> = { type: def.type, defaultValue: def.defaultValue };
    if (def.variantOptions) entry.variantOptions = def.variantOptions;
    if (def.preferredValues?.length) entry.preferredValues = def.preferredValues;
    result[name] = entry;
  }
  return result;
}

export class Serializer {
  private count = 0;
  truncated = false;
  readonly resolver = new NameResolver();
  constructor(private options: SerializeOptions = {}) {}

  async serialize(node: BaseNode, level = 0): Promise<Record<string, unknown>> {
    this.count++;
    const opts = this.options;
    const out: Record<string, unknown> = { id: node.id, name: node.name, type: node.type };

    if (node.type === "DOCUMENT" || node.type === "PAGE") {
      if (node.type === "PAGE") {
        await node.loadAsync();
        out.backgrounds = (node.backgrounds as Paint[]).map((p) => simplifyPaint(p));
      }
      await this.children(node as ChildrenMixin & BaseNode, out, level);
      return out;
    }

    const scene = node as SceneNode;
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

    // 塗り・線
    if ("fills" in scene) {
      const fills = await paintsValue(scene.fills, this.resolver);
      if (fills === "MIXED" || fills.length) out.fills = fills;
      const fillStyle = await this.resolver.style((scene as MinimalFillsMixin).fillStyleId);
      if (fillStyle) out.fillStyle = fillStyle;
    }
    if ("strokes" in scene && scene.strokes.length) {
      out.strokes = await paintsValue(scene.strokes, this.resolver);
      const geometry = scene as MinimalStrokesMixin & Partial<IndividualStrokesMixin>;
      if (isMixed(geometry.strokeWeight) && geometry.strokeTopWeight !== undefined) {
        out.strokeWeights = {
          top: geometry.strokeTopWeight,
          right: geometry.strokeRightWeight,
          bottom: geometry.strokeBottomWeight,
          left: geometry.strokeLeftWeight,
        };
      } else {
        out.strokeWeight = isMixed(geometry.strokeWeight) ? "MIXED" : round(geometry.strokeWeight);
      }
      out.strokeAlign = geometry.strokeAlign;
      if (geometry.dashPattern?.length) out.dashPattern = geometry.dashPattern;
      if ("strokeCap" in scene && scene.strokeCap !== "NONE") out.strokeCap = scene.strokeCap;
      const strokeStyle = await this.resolver.style(geometry.strokeStyleId);
      if (strokeStyle) out.strokeStyle = strokeStyle;
    }

    // 角丸
    if ("cornerRadius" in scene) {
      const corners = scene as CornerMixin & Partial<RectangleCornerMixin>;
      if (isMixed(corners.cornerRadius) && corners.topLeftRadius !== undefined) {
        out.cornerRadii = {
          topLeft: round(corners.topLeftRadius),
          topRight: round(corners.topRightRadius!),
          bottomRight: round(corners.bottomRightRadius!),
          bottomLeft: round(corners.bottomLeftRadius!),
        };
      } else if (!isMixed(corners.cornerRadius) && corners.cornerRadius) {
        out.cornerRadius = round(corners.cornerRadius);
      }
      if (corners.cornerSmoothing) out.cornerSmoothing = round(corners.cornerSmoothing, 3);
    }

    // 効果
    if ("effects" in scene && scene.effects.length) {
      out.effects = scene.effects.map(simplifyEffect);
      const effectStyle = await this.resolver.style((scene as BlendMixin).effectStyleId);
      if (effectStyle) out.effectStyle = effectStyle;
    }

    // Auto Layout（親として）
    if ("layoutMode" in scene && scene.layoutMode !== "NONE") {
      out.layout = layoutContainerValue(scene as FrameNode);
    }
    // Auto Layout の子として / 制約
    if (isAutoLayoutParent(scene.parent)) {
      const child = scene as SceneNode & AutoLayoutChildrenMixin & Partial<LayoutMixin>;
      if (child.layoutPositioning === "ABSOLUTE") out.layoutPositioning = "ABSOLUTE";
      if ("layoutSizingHorizontal" in child && !out.layout) {
        out.layoutSizingHorizontal = child.layoutSizingHorizontal;
        out.layoutSizingVertical = child.layoutSizingVertical;
      }
      if (child.layoutGrow) out.layoutGrow = child.layoutGrow;
      if (child.layoutAlign && child.layoutAlign !== "INHERIT") out.layoutAlign = child.layoutAlign;
    }
    if ("constraints" in scene && (!isAutoLayoutParent(scene.parent) || (scene as AutoLayoutChildrenMixin).layoutPositioning === "ABSOLUTE")) {
      const c = scene.constraints;
      if (c.horizontal !== "MIN" || c.vertical !== "MIN") out.constraints = c;
    }
    if ("minWidth" in scene) {
      const sized = scene as DimensionAndPositionMixin;
      if (sized.minWidth !== null) out.minWidth = sized.minWidth;
      if (sized.maxWidth !== null) out.maxWidth = sized.maxWidth;
      if (sized.minHeight !== null) out.minHeight = sized.minHeight;
      if (sized.maxHeight !== null) out.maxHeight = sized.maxHeight;
    }
    if ("clipsContent" in scene && (scene.type === "FRAME" || scene.type === "COMPONENT" || scene.type === "INSTANCE" || scene.type === "COMPONENT_SET")) {
      out.clipsContent = scene.clipsContent;
    }
    if ("layoutGrids" in scene && scene.layoutGrids.length) out.layoutGrids = scene.layoutGrids;

    // テキスト
    if (scene.type === "TEXT") out.text = await textValue(scene, this.resolver, opts.textSegments !== false);

    // コンポーネント
    // バリアントが衝突しているセットなどはプロパティを読むだけで例外になるので、その項目だけエラーとして返す
    const safely = (read: () => unknown) => {
      try {
        return read();
      } catch (error) {
        return { error: error instanceof Error ? error.message : String(error) };
      }
    };
    if (scene.type === "COMPONENT_SET") {
      if (scene.description) out.description = scene.description;
      out.key = scene.key;
      out.componentPropertyDefinitions = safely(() => componentPropertyDefinitionsValue(scene.componentPropertyDefinitions));
    } else if (scene.type === "COMPONENT") {
      if (scene.description) out.description = scene.description;
      out.key = scene.key;
      if (scene.parent?.type === "COMPONENT_SET") {
        out.variantProperties = safely(() => scene.variantProperties);
      } else {
        out.componentPropertyDefinitions = safely(() => componentPropertyDefinitionsValue(scene.componentPropertyDefinitions));
      }
    } else if (scene.type === "INSTANCE") {
      const main = await scene.getMainComponentAsync();
      if (main) {
        const component: Record<string, unknown> = { id: main.id, name: main.name, key: main.key, remote: main.remote };
        if (main.parent?.type === "COMPONENT_SET") component.set = { id: main.parent.id, name: main.parent.name };
        out.mainComponent = component;
      }
      const props = safely(() => {
        const values: Record<string, unknown> = {};
        for (const [name, prop] of Object.entries(scene.componentProperties)) values[name] = prop.value;
        return values;
      }) as Record<string, unknown>;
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

    if ("children" in scene && Array.isArray(scene.children)) await this.children(scene as ChildrenMixin & BaseNode, out, level);
    return out;
  }

  private async children(node: ChildrenMixin & BaseNode, out: Record<string, unknown>, level: number) {
    const depth = this.options.depth ?? -1;
    const kids = node.children.filter((child) => this.options.includeHidden !== false || child.visible);
    if (kids.length === 0) return;
    if (depth !== -1 && level >= depth) {
      out.childCount = kids.length;
      return;
    }
    const max = this.options.maxNodes ?? Infinity;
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
}

export async function serializeNode(node: BaseNode, options: SerializeOptions = {}) {
  const serializer = new Serializer(options);
  const result = await serializer.serialize(node);
  if (serializer.truncated) result.truncated = `maxNodes（${options.maxNodes}）で打ち切りました。depth を下げるか子ノードを個別に読んでください`;
  return result;
}

export { toHex };
