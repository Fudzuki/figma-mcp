// 色・塗り・効果の入出力。AI からは "#RRGGBB(AA)" でも {r,g,b,a}（0〜1 か 0〜255）でも受け付ける。

import { invalid, round } from "./util.ts";

export type ColorInput = string | { r: number; g: number; b: number; a?: number };

export interface ParsedColor {
  rgb: RGB;
  alpha: number;
}

function clamp01(value: number) {
  return Math.min(1, Math.max(0, value));
}

export function parseColor(input: unknown): ParsedColor {
  if (typeof input === "string") return parseColorString(input.trim());
  if (typeof input === "object" && input !== null) {
    const { r, g, b, a } = input as Record<string, unknown>;
    const channels = [r, g, b].map((v) => (typeof v === "string" ? parseFloat(v) : v));
    if (channels.some((v) => typeof v !== "number" || Number.isNaN(v))) invalid(`色の指定が読めません: ${JSON.stringify(input)}`);
    const [rr, gg, bb] = channels as number[];
    // 1 を超える値があれば 0〜255 の指定とみなす
    const scale = rr > 1 || gg > 1 || bb > 1 ? 255 : 1;
    const alphaRaw = a === undefined || a === null ? 1 : typeof a === "string" ? parseFloat(a) : (a as number);
    if (typeof alphaRaw !== "number" || Number.isNaN(alphaRaw)) invalid(`不透明度の指定が読めません: ${String(a)}`);
    return {
      rgb: { r: clamp01(rr / scale), g: clamp01(gg / scale), b: clamp01(bb / scale) },
      alpha: clamp01(alphaRaw > 1 ? alphaRaw / 255 : alphaRaw),
    };
  }
  return invalid(`色を指定してください（"#RRGGBB" か {r,g,b,a}）`);
}

function parseColorString(text: string): ParsedColor {
  const hex = text.replace(/^#/, "");
  if (/^[0-9a-f]{3,4}$/i.test(hex) || /^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(hex)) {
    const full = hex.length <= 4 ? hex.split("").map((c) => c + c).join("") : hex;
    const value = (i: number) => parseInt(full.slice(i, i + 2), 16) / 255;
    return { rgb: { r: value(0), g: value(2), b: value(4) }, alpha: full.length === 8 ? value(6) : 1 };
  }
  const fn = text.match(/^rgba?\(([^)]+)\)$/i);
  if (fn) {
    const parts = fn[1]!.split(/[\s,/]+/).filter(Boolean);
    const num = (part: string | undefined, max: number) => {
      if (part === undefined) return 1;
      return part.endsWith("%") ? parseFloat(part) / 100 : parseFloat(part) / max;
    };
    return {
      rgb: { r: clamp01(num(parts[0], 255)), g: clamp01(num(parts[1], 255)), b: clamp01(num(parts[2], 255)) },
      alpha: clamp01(num(parts[3], 1)),
    };
  }
  return invalid(`色の指定が読めません: ${text}（"#RRGGBB" / "#RRGGBBAA" / "rgb(…)" / {r,g,b,a}）`);
}

export function toHex(color: RGB | RGBA, alpha?: number): string {
  const a = alpha ?? ("a" in color ? color.a : 1);
  const hex = (v: number) => Math.round(clamp01(v) * 255).toString(16).padStart(2, "0");
  const base = `#${hex(color.r)}${hex(color.g)}${hex(color.b)}`.toUpperCase();
  return a >= 1 ? base : `${base}${hex(a)}`.toUpperCase();
}

export function solidPaint(input: unknown, opacity?: number): SolidPaint {
  const { rgb, alpha } = parseColor(input);
  return { type: "SOLID", color: rgb, opacity: opacity ?? alpha };
}

const IDENTITY_TRANSFORM: Transform = [
  [1, 0, 0],
  [0, 1, 0],
];

/** 角度（度）から線形グラデーションの gradientTransform を作る。0 で左→右、90 で上→下 */
export function linearGradientTransform(angleDeg: number): Transform {
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return [
    [cos, sin, 0.5 - (cos + sin) / 2],
    [-sin, cos, 0.5 - (cos - sin) / 2],
  ];
}

/**
 * AI が書いた塗りを Figma の Paint にする。
 * - "#FF0000" のような文字列は SOLID
 * - { type: "SOLID", color: "#FF0000", opacity }
 * - { type: "GRADIENT_LINEAR", gradientStops: [{ color, position }], angle? | gradientTransform? }
 * - { type: "IMAGE", imageHash, scaleMode }
 * それ以外のプロパティ（visible / blendMode など）はそのまま渡す。
 */
export function normalizePaint(input: unknown): Paint {
  if (typeof input === "string") return solidPaint(input);
  if (typeof input !== "object" || input === null) return invalid(`塗りの指定が読めません: ${JSON.stringify(input)}`);
  const paint = { ...(input as Record<string, unknown>) };
  const type = (paint.type as string | undefined) ?? (paint.gradientStops ? "GRADIENT_LINEAR" : paint.imageHash ? "IMAGE" : "SOLID");
  paint.type = type;

  if (type === "SOLID") {
    if (paint.color === undefined) invalid("SOLID の塗りには color が要ります");
    const { rgb, alpha } = parseColor(paint.color);
    paint.color = rgb;
    if (paint.opacity === undefined) paint.opacity = alpha;
    delete paint.boundVariables;
    return paint as unknown as SolidPaint;
  }

  if (type.startsWith("GRADIENT_")) {
    const stops = paint.gradientStops;
    if (!Array.isArray(stops) || stops.length < 2) invalid("グラデーションには gradientStops を 2 つ以上指定してください");
    paint.gradientStops = stops.map((stop: Record<string, unknown>, index: number) => {
      const { rgb, alpha } = parseColor(stop.color);
      return {
        color: { ...rgb, a: alpha },
        position: typeof stop.position === "number" ? stop.position : index / (stops.length - 1),
      };
    });
    if (!paint.gradientTransform) {
      paint.gradientTransform = typeof paint.angle === "number" ? linearGradientTransform(paint.angle) : IDENTITY_TRANSFORM;
    }
    delete paint.angle;
    delete paint.boundVariables;
    return paint as unknown as GradientPaint;
  }

  if (type === "IMAGE") {
    if (!paint.imageHash) invalid("IMAGE の塗りには imageHash が要ります（画像は set_image_fill で貼れます）");
    if (!paint.scaleMode) paint.scaleMode = "FILL";
    return paint as unknown as ImagePaint;
  }

  return paint as unknown as Paint;
}

export function normalizePaints(input: unknown): Paint[] {
  if (input === null || input === undefined) return [];
  return (Array.isArray(input) ? input : [input]).map(normalizePaint);
}

/**
 * 効果（影・ぼかし）を Figma の Effect にする。color は "#RRGGBBAA" などでもよい。
 * 省略された項目は Figma の既定に近い値で埋める。
 */
export function normalizeEffect(input: unknown): Effect {
  if (typeof input !== "object" || input === null) return invalid(`効果の指定が読めません: ${JSON.stringify(input)}`);
  const effect = { ...(input as Record<string, unknown>) };
  const type = (effect.type as string) ?? "DROP_SHADOW";
  effect.type = type;
  if (effect.visible === undefined) effect.visible = true;
  if (type === "DROP_SHADOW" || type === "INNER_SHADOW") {
    const { rgb, alpha } = parseColor(effect.color ?? "#00000040");
    effect.color = { ...rgb, a: alpha };
    effect.offset = effect.offset ?? { x: 0, y: 4 };
    effect.radius = effect.radius ?? 4;
    effect.spread = effect.spread ?? 0;
    effect.blendMode = effect.blendMode ?? "NORMAL";
  } else if (type === "LAYER_BLUR" || type === "BACKGROUND_BLUR") {
    effect.radius = effect.radius ?? 4;
    if (effect.blurType === undefined) effect.blurType = "NORMAL";
  }
  delete effect.boundVariables;
  return effect as unknown as Effect;
}

export function normalizeEffects(input: unknown): Effect[] {
  if (input === null || input === undefined) return [];
  return (Array.isArray(input) ? input : [input]).map(normalizeEffect);
}

/** 読み取り結果用に Paint を短くする（色は #RRGGBB） */
export function simplifyPaint(paint: Paint, variableName?: (id: string) => string | undefined): Record<string, unknown> {
  const result: Record<string, unknown> = { type: paint.type };
  if (paint.visible === false) result.visible = false;
  if (paint.opacity !== undefined && paint.opacity !== 1) result.opacity = round(paint.opacity, 3);
  if (paint.blendMode && paint.blendMode !== "NORMAL") result.blendMode = paint.blendMode;
  if (paint.type === "SOLID") {
    result.color = toHex(paint.color);
    const alias = paint.boundVariables?.color;
    if (alias && variableName) result.variable = variableName(alias.id) ?? alias.id;
  } else if (paint.type.startsWith("GRADIENT_")) {
    const gradient = paint as GradientPaint;
    result.gradientStops = gradient.gradientStops.map((stop) => ({ color: toHex(stop.color), position: round(stop.position, 3) }));
    result.gradientTransform = gradient.gradientTransform.map((row) => row.map((v) => round(v, 4)));
  } else if (paint.type === "IMAGE") {
    const image = paint as ImagePaint;
    result.scaleMode = image.scaleMode;
    result.imageHash = image.imageHash;
    if (image.scalingFactor !== undefined) result.scalingFactor = image.scalingFactor;
  } else if (paint.type === "VIDEO") {
    result.videoHash = (paint as VideoPaint).videoHash;
  }
  return result;
}

export function simplifyEffect(effect: Effect): Record<string, unknown> {
  const result: Record<string, unknown> = { type: effect.type };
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
