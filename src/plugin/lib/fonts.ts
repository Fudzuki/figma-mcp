// フォントの読み込み。テキストを書き換える前に、そのノードで使われている全フォントを読む必要がある。

import { PluginError, invalid } from "./util.ts";

let availableFonts: Font[] | null = null;

export async function listFonts(): Promise<Font[]> {
  if (!availableFonts) availableFonts = await figma.listAvailableFontsAsync();
  return availableFonts;
}

const loaded = new Set<string>();

export async function loadFont(font: FontName) {
  const key = `${font.family}::${font.style}`;
  if (loaded.has(key)) return;
  try {
    await figma.loadFontAsync(font);
    loaded.add(key);
  } catch (error) {
    throw new PluginError(
      `フォント "${font.family} ${font.style}" を読み込めません。この端末に入っていない可能性があります（get_fonts で使えるフォントを確認できます）`,
      "FONT_UNAVAILABLE",
    );
  }
}

/** テキストノードで使われているフォントをすべて読む（部分ごとにフォントが違っても書き換えられるように） */
export async function loadTextNodeFonts(node: TextNode) {
  if (node.hasMissingFont) {
    const missing = node.characters.length > 0 ? node.getRangeAllFontNames(0, node.characters.length) : [];
    throw new PluginError(
      `このテキストには端末にないフォントが含まれているため書き換えられません: ${missing
        .map((f) => `${f.family} ${f.style}`)
        .join(", ")}`,
      "FONT_UNAVAILABLE",
    );
  }
  const fonts =
    node.characters.length > 0
      ? node.getRangeAllFontNames(0, node.characters.length)
      : node.fontName === figma.mixed
        ? []
        : [node.fontName];
  for (const font of fonts) await loadFont(font);
}

/** テキストスタイルを当てる前に、スタイル側のフォントを読み込む */
export async function loadTextStyleFont(styleId: string) {
  if (!styleId) return;
  const style = await figma.getStyleByIdAsync(styleId);
  if (style && style.type === "TEXT") await loadFont((style as TextStyle).fontName);
}

const WEIGHT_NAMES: Record<number, string[]> = {
  100: ["Thin", "Hairline", "W1"],
  200: ["ExtraLight", "Extra Light", "UltraLight", "Ultra Light", "W2"],
  300: ["Light", "W3"],
  400: ["Regular", "Normal", "Book", "Roman", "W4"],
  500: ["Medium", "W5"],
  600: ["SemiBold", "Semi Bold", "DemiBold", "Demi Bold", "W6"],
  700: ["Bold", "W7"],
  800: ["ExtraBold", "Extra Bold", "UltraBold", "Ultra Bold", "Heavy", "W8"],
  900: ["Black", "Heavy", "W9"],
};

/**
 * family と style（または weight）から実在するフォントを決める。
 * style を書かずに weight だけ渡されたら、そのファミリーに実在する名前（"SemiBold" か "Semi Bold" か）を探す。
 */
export async function resolveFont(family: string, style?: string, weight?: number, italic?: boolean): Promise<FontName> {
  if (!family) invalid("fontFamily を指定してください");
  const fonts = (await listFonts()).filter((f) => f.fontName.family.toLowerCase() === family.toLowerCase());
  if (fonts.length === 0) {
    throw new PluginError(`フォント "${family}" がこの端末にありません（get_fonts で検索できます）`, "FONT_UNAVAILABLE");
  }
  const realFamily = fonts[0]!.fontName.family;
  const styles = fonts.map((f) => f.fontName.style);
  if (style) {
    const exact = styles.find((s) => s.toLowerCase() === style.toLowerCase());
    if (exact) return { family: realFamily, style: exact };
    const loose = styles.find((s) => s.replace(/\s+/g, "").toLowerCase() === style.replace(/\s+/g, "").toLowerCase());
    if (loose) return { family: realFamily, style: loose };
    throw new PluginError(`"${realFamily}" にスタイル "${style}" はありません。使えるスタイル: ${styles.join(", ")}`, "FONT_UNAVAILABLE");
  }
  const target = weight ? Math.round(weight / 100) * 100 : 400;
  const candidates = WEIGHT_NAMES[target] ?? WEIGHT_NAMES[400]!;
  const normalized = (s: string) => s.replace(/\s+/g, "").toLowerCase();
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
    const regular = styles.find((s) => normalized(s) === "regular") ?? styles[0]!;
    return { family: realFamily, style: regular };
  }
  throw new PluginError(
    `"${realFamily}" に weight ${weight ?? 400}${italic ? " italic" : ""} に当たるスタイルが見つかりません。使えるスタイル: ${styles.join(", ")}`,
    "FONT_UNAVAILABLE",
  );
}
