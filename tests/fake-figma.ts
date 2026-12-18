// 生成した figma-plugin/code.js をそのまま動かすための、最小限の偽 Figma（Plugin API の一部）。
// 実物の挙動を完全には再現しない。バンドルの読み込み・コマンドの振り分け・結果の受け渡しを確かめるためのもの。

type Props = Record<string, unknown>;

let nextId = 100;
const registry = new Map<string, FakeNode>();
export const mixed = Symbol("figma.mixed");

const DEFAULTS: Record<string, Props> = {
  common: {
    visible: true,
    locked: false,
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    rotation: 0,
    opacity: 1,
    blendMode: "PASS_THROUGH",
    isMask: false,
    fills: [],
    strokes: [],
    strokeWeight: 1,
    strokeAlign: "INSIDE",
    dashPattern: [],
    effects: [],
    fillStyleId: "",
    strokeStyleId: "",
    effectStyleId: "",
    constraints: { horizontal: "MIN", vertical: "MIN" },
    minWidth: null,
    maxWidth: null,
    minHeight: null,
    maxHeight: null,
    reactions: [],
    annotations: [],
    boundVariables: {},
    layoutPositioning: "AUTO",
    layoutGrow: 0,
    layoutAlign: "INHERIT",
    layoutSizingHorizontal: "FIXED",
    layoutSizingVertical: "FIXED",
  },
  container: {
    cornerRadius: 0,
    cornerSmoothing: 0,
    topLeftRadius: 0,
    topRightRadius: 0,
    bottomRightRadius: 0,
    bottomLeftRadius: 0,
    clipsContent: true,
    layoutMode: "NONE",
    layoutWrap: "NO_WRAP",
    paddingTop: 0,
    paddingRight: 0,
    paddingBottom: 0,
    paddingLeft: 0,
    itemSpacing: 0,
    counterAxisSpacing: 0,
    primaryAxisAlignItems: "MIN",
    counterAxisAlignItems: "MIN",
    counterAxisAlignContent: "AUTO",
    itemReverseZIndex: false,
    strokesIncludedInLayout: false,
    layoutGrids: [],
  },
  text: {
    characters: "",
    fontName: { family: "Inter", style: "Regular" },
    fontSize: 12,
    fontWeight: 400,
    lineHeight: { unit: "AUTO" },
    letterSpacing: { unit: "PERCENT", value: 0 },
    textAlignHorizontal: "LEFT",
    textAlignVertical: "TOP",
    textAutoResize: "WIDTH_AND_HEIGHT",
    textCase: "ORIGINAL",
    textDecoration: "NONE",
    paragraphSpacing: 0,
    paragraphIndent: 0,
    textStyleId: "",
    hasMissingFont: false,
    textTruncation: "DISABLED",
    maxLines: null,
    leadingTrim: "NONE",
    hyperlink: null,
  },
};

export class FakeNode {
  id: string;
  type: string;
  name: string;
  parent: FakeNode | null = null;
  declare children?: FakeNode[];
  removed = false;
  [key: string]: unknown;

  constructor(type: string, props: Props = {}) {
    this.id = `${nextId++}:1`;
    this.type = type;
    this.name = type.charAt(0) + type.slice(1).toLowerCase();
    if (type !== "DOCUMENT" && type !== "PAGE") Object.assign(this, structuredClone(DEFAULTS.common));
    if (["FRAME", "COMPONENT", "COMPONENT_SET", "INSTANCE", "RECTANGLE", "SECTION"].includes(type)) Object.assign(this, structuredClone(DEFAULTS.container));
    if (["ELLIPSE", "POLYGON", "STAR", "VECTOR"].includes(type)) Object.assign(this, { cornerRadius: 0, cornerSmoothing: 0 });
    if (type === "TEXT") Object.assign(this, structuredClone(DEFAULTS.text));
    if (["DOCUMENT", "PAGE", "FRAME", "GROUP", "COMPONENT", "COMPONENT_SET", "INSTANCE", "SECTION", "BOOLEAN_OPERATION"].includes(type)) this.children = [];
    if (type === "FRAME") this.fills = [{ type: "SOLID", color: { r: 1, g: 1, b: 1 }, opacity: 1, visible: true, blendMode: "NORMAL" }];
    if (type === "COMPONENT" || type === "COMPONENT_SET") Object.assign(this, { key: `key-${this.id}`, description: "", componentPropertyDefinitions: {}, remote: false });
    if (type === "INSTANCE") Object.assign(this, { componentProperties: {}, overrides: [] });
    Object.assign(this, props);
    for (const key of ["fills", "strokes"]) if (key in this) this.watchPaints(key);
    registry.set(this.id, this);
  }

  /** 本物の Figma は、塗りを新しく変数につなぐと不透明度を 1 に戻す（同じ変数につないだまま入れ直すと保つ） */
  private watchPaints(key: string) {
    let value = this[key];
    Object.defineProperty(this, key, {
      enumerable: true,
      configurable: true,
      get: () => value,
      set: (next: unknown) => {
        const before = Array.isArray(value) ? (value as Props[]) : [];
        value = Array.isArray(next)
          ? (next as Props[]).map((paint, i) => {
              const bound = (paint.boundVariables as Props | undefined)?.color as Props | undefined;
              const was = (before[i]?.boundVariables as Props | undefined)?.color as Props | undefined;
              return bound && (!was || was.id !== bound.id) ? { ...paint, opacity: 1 } : paint;
            })
          : next;
      },
    });
  }

  get absoluteTransform() {
    let x = 0;
    let y = 0;
    for (let n: FakeNode | null = this; n && n.type !== "PAGE"; n = n.parent) {
      x += Number(n.x ?? 0);
      y += Number(n.y ?? 0);
    }
    return [
      [1, 0, x],
      [0, 1, y],
    ];
  }

  get absoluteBoundingBox() {
    const t = this.absoluteTransform;
    return { x: t[0]![2], y: t[1]![2], width: this.width as number, height: this.height as number };
  }

  get absoluteRenderBounds() {
    return this.absoluteBoundingBox;
  }

  appendChild(child: FakeNode) {
    this.insertChild(this.children!.length, child);
  }

  insertChild(index: number, child: FakeNode) {
    if (child.parent) child.parent.children!.splice(child.parent.children!.indexOf(child), 1);
    this.children!.splice(index, 0, child);
    child.parent = this;
  }

  remove() {
    if (this.parent) this.parent.children!.splice(this.parent.children!.indexOf(this), 1);
    this.parent = null;
    this.removed = true;
    registry.delete(this.id);
  }

  resize(width: number, height: number) {
    this.width = width;
    this.height = height;
  }

  resizeWithoutConstraints(width: number, height: number) {
    this.resize(width, height);
  }

  clone(): FakeNode {
    const copy = new FakeNode(this.type);
    for (const [k, v] of Object.entries(this)) {
      if (["id", "parent", "children", "removed"].includes(k)) continue;
      copy[k] = structuredClone(v);
    }
    if (this.children) for (const child of this.children) copy.appendChild(child.clone());
    return copy;
  }

  findAll(predicate: (n: FakeNode) => boolean = () => true): FakeNode[] {
    const out: FakeNode[] = [];
    const visit = (n: FakeNode) => {
      for (const child of n.children ?? []) {
        if (predicate(child)) out.push(child);
        visit(child);
      }
    };
    visit(this);
    return out;
  }

  findAllWithCriteria({ types }: { types: string[] }) {
    return this.findAll((n) => types.includes(n.type));
  }

  findOne(predicate: (n: FakeNode) => boolean) {
    return this.findAll(predicate)[0] ?? null;
  }

  async loadAsync() {}

  async exportAsync(settings: { format: string }) {
    if (settings.format === "JSON_REST_V1") return { document: toRest(this), components: {}, componentSets: {}, styles: {}, schemaVersion: 0 };
    if (settings.format === "SVG_STRING") return `<svg width="${this.width}" height="${this.height}"></svg>`;
    return new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
  }

  async getCSSAsync() {
    return { width: `${this.width}px`, height: `${this.height}px` };
  }

  // テキスト
  getRangeAllFontNames() {
    return [this.fontName];
  }
  getStyledTextSegments() {
    return [
      {
        start: 0,
        end: String(this.characters).length,
        characters: this.characters,
        fontName: this.fontName,
        fontSize: this.fontSize,
        fontWeight: this.fontWeight,
        fills: this.fills,
        lineHeight: this.lineHeight,
        letterSpacing: this.letterSpacing,
        textDecoration: this.textDecoration,
        textCase: this.textCase,
        hyperlink: null,
        textStyleId: "",
        fillStyleId: "",
      },
    ];
  }
  insertCharacters(start: number, text: string) {
    const s = String(this.characters);
    this.characters = s.slice(0, start) + text + s.slice(start);
  }
  deleteCharacters(start: number, end: number) {
    const s = String(this.characters);
    this.characters = s.slice(0, start) + s.slice(end);
  }
  setRangeFontSize(_s: number, _e: number, v: number) {
    this.rangeFontSize = v;
  }
  setRangeFills(_s: number, _e: number, v: unknown) {
    this.rangeFills = v;
  }
  setRangeFontName(_s: number, _e: number, v: unknown) {
    this.rangeFontName = v;
  }
  setBoundVariable(field: string, variable: { id: string } | null) {
    (this.boundVariables as Props)[field] = variable ? { type: "VARIABLE_ALIAS", id: variable.id } : undefined;
  }
  async getMainComponentAsync() {
    return (this.mainComponent as FakeNode | undefined) ?? null;
  }
  createInstance() {
    const instance = new FakeNode("INSTANCE", { width: this.width, height: this.height, mainComponent: this, name: this.name });
    return instance;
  }
  addComponentProperty(name: string, type: string, defaultValue: unknown) {
    const key = `${name}#${nextId++}:0`;
    this.componentPropertyDefinitions = { ...(this.componentPropertyDefinitions as Props), [key]: { type, defaultValue } };
    return key;
  }
  setProperties(props: Props) {
    this.componentProperties = { ...(this.componentProperties as Props), ...Object.fromEntries(Object.entries(props).map(([k, v]) => [k, { type: "TEXT", value: v }])) };
  }
}

function toRest(node: FakeNode): Props {
  const out: Props = { id: node.id, name: node.name, type: node.type, absoluteBoundingBox: node.absoluteBoundingBox, fills: node.fills, paddingLeft: node.paddingLeft, itemSpacing: node.itemSpacing };
  if (node.children) out.children = node.children.map(toRest);
  return out;
}

export interface FakeFigma {
  api: Props;
  posted: Props[];
  undoCommits: number;
  page: FakeNode;
  /** createVariableCollection で作ったコレクション（remove() すると消える） */
  collections: Props[];
  /** コレクションあたりのモード数の上限（本物は Free / Starter プランで 1） */
  modeLimit: number;
  send(message: Props): void;
  request(command: string, params?: Props): Promise<Props>;
}

export function createFakeFigma(): FakeFigma {
  registry.clear();
  const document = new FakeNode("DOCUMENT", { name: "Fake File" });
  const page = new FakeNode("PAGE", { name: "Page 1", selection: [], backgrounds: [] });
  document.appendChild(page);
  const posted: Props[] = [];
  const storage = new Map<string, unknown>();
  const state = { undoCommits: 0, currentPage: page, modeLimit: 4 };
  const collections: Props[] = [];
  const waiters = new Map<string, (message: Props) => void>();
  const fonts = [
    ...["Regular", "Medium", "Semi Bold", "Bold"].map((style) => ({ fontName: { family: "Inter", style } })),
    ...["Regular", "Medium", "SemiBold", "Bold"].map((style) => ({ fontName: { family: "Noto Sans JP", style } })),
  ];
  const ui = {
    onmessage: null as ((message: Props) => void) | null,
    postMessage(message: Props) {
      posted.push(message);
      if (message.type === "response") waiters.get(String(message.id))?.(message);
    },
    resize() {},
  };
  const create = (type: string) => () => {
    const node = new FakeNode(type);
    state.currentPage.appendChild(node);
    return node;
  };

  const api: Props = {
    mixed,
    editorType: "figma",
    fileKey: "FAKEKEY",
    currentUser: { id: "u1", name: "Tester" },
    root: document,
    get currentPage() {
      return state.currentPage;
    },
    async setCurrentPageAsync(p: FakeNode) {
      state.currentPage = p;
    },
    ui,
    showUI() {},
    on() {},
    notify() {},
    commitUndo() {
      state.undoCommits++;
    },
    clientStorage: {
      async getAsync(key: string) {
        return storage.get(key);
      },
      async setAsync(key: string, value: unknown) {
        storage.set(key, value);
      },
    },
    async getNodeByIdAsync(id: string) {
      return registry.get(id) ?? null;
    },
    async loadFontAsync(font: { family: string; style: string }) {
      if (!fonts.some((f) => f.fontName.family === font.family && f.fontName.style === font.style)) throw new Error(`font not found ${font.family}`);
    },
    async listAvailableFontsAsync() {
      return fonts;
    },
    async loadAllPagesAsync() {},
    createFrame: create("FRAME"),
    createRectangle: create("RECTANGLE"),
    createEllipse: create("ELLIPSE"),
    createText: create("TEXT"),
    createComponent: create("COMPONENT"),
    createSection: create("SECTION"),
    createImage(bytes: Uint8Array) {
      return { hash: `hash-${bytes.length}`, async getSizeAsync() {
        return { width: 640, height: 480 };
      } };
    },
    createNodeFromSvg() {
      return create("FRAME")();
    },
    combineAsVariants(components: FakeNode[], parent: FakeNode) {
      // 結合した直後にバリアントが同じ位置に重なる場合を再現する
      const set = new FakeNode("COMPONENT_SET");
      parent.appendChild(set);
      for (const component of components) {
        set.appendChild(component);
        component.x = 0;
        component.y = 0;
        component.variantProperties = Object.fromEntries(component.name.split(",").map((pair) => pair.split("=").map((s) => s.trim())));
      }
      set.defaultVariant = components[0];
      return set;
    },
    group(nodes: FakeNode[], parent: FakeNode) {
      const group = new FakeNode("GROUP");
      parent.appendChild(group);
      for (const n of nodes) group.appendChild(n);
      return group;
    },
    base64Decode(s: string) {
      return new Uint8Array(Buffer.from(s, "base64"));
    },
    async getLocalPaintStylesAsync() {
      return [{ id: "S:1", name: "Primary", key: "k1", description: "", paints: [{ type: "SOLID", color: { r: 0, g: 0.4, b: 1 }, opacity: 1 }] }];
    },
    async getLocalTextStylesAsync() {
      return [];
    },
    async getLocalEffectStylesAsync() {
      return [];
    },
    async getLocalGridStylesAsync() {
      return [];
    },
    async getStyleByIdAsync(id: string) {
      return id === "S:1" ? { id, name: "Primary" } : null;
    },
    variables: {
      createVariableCollection(name: string) {
        const collection: Props = {
          id: `VC:new${collections.length + 1}`,
          name,
          defaultModeId: "m1",
          modes: [{ modeId: "m1", name: "Mode 1" }],
          variableIds: [],
          renameMode(modeId: string, newName: string) {
            const mode = (collection.modes as Props[]).find((m) => m.modeId === modeId);
            if (mode) mode.name = newName;
          },
          addMode(modeName: string) {
            const modes = collection.modes as Props[];
            if (modes.length >= state.modeLimit) throw new Error(`in addMode: Limited to ${state.modeLimit} modes only`);
            const modeId = `m${modes.length + 1}`;
            modes.push({ modeId, name: modeName });
            return modeId;
          },
          remove() {
            collections.splice(collections.indexOf(collection), 1);
          },
        };
        collections.push(collection);
        return collection;
      },
      async getVariableCollectionByIdAsync(id: string) {
        return collections.find((c) => c.id === id) ?? null;
      },
      createVariable(name: string, collection: Props, resolvedType: string) {
        const variable: Props = {
          id: `V:new${nextId++}`,
          name,
          resolvedType,
          description: "",
          scopes: ["ALL_SCOPES"],
          variableCollectionId: collection.id,
          valuesByMode: {},
          setValueForMode(modeId: string, value: unknown) {
            (variable.valuesByMode as Props)[modeId] = value;
          },
          setVariableCodeSyntax() {},
        };
        return variable;
      },
      async getLocalVariableCollectionsAsync() {
        return [{ id: "VC:1", name: "Tokens", modes: [{ modeId: "m1", name: "Light" }, { modeId: "m2", name: "Dark" }], defaultModeId: "m1", variableIds: ["V:1"] }];
      },
      async getLocalVariablesAsync() {
        return [
          {
            id: "V:1",
            name: "color/primary",
            resolvedType: "COLOR",
            description: "",
            scopes: ["ALL_SCOPES"],
            codeSyntax: {},
            valuesByMode: { m1: { r: 0, g: 0.4, b: 1, a: 1 }, m2: { r: 0.4, g: 0.6, b: 1, a: 1 } },
          },
        ];
      },
      async getVariableByIdAsync(id: string) {
        return id === "V:1" ? { id, name: "color/primary" } : null;
      },
      setBoundVariableForPaint(paint: Props, field: string, variable: { id: string } | null) {
        const boundVariables = { ...((paint.boundVariables as Props | undefined) ?? {}) };
        if (variable) boundVariables[field] = { type: "VARIABLE_ALIAS", id: variable.id };
        else delete boundVariables[field];
        return { ...paint, boundVariables };
      },
    },
    viewport: { scrollAndZoomIntoView() {} },
  };

  let counter = 0;
  return {
    api,
    posted,
    get undoCommits() {
      return state.undoCommits;
    },
    page,
    collections,
    get modeLimit() {
      return state.modeLimit;
    },
    set modeLimit(value: number) {
      state.modeLimit = value;
    },
    send(message: Props) {
      ui.onmessage?.(message);
    },
    request(command: string, params: Props = {}) {
      const id = `req-${++counter}`;
      return new Promise<Props>((resolve) => {
        waiters.set(id, resolve);
        ui.onmessage?.({ type: "request", id, command, params });
      });
    },
  };
}

/** figma-plugin/code.js を偽 Figma の上で読み込む */
export async function loadPlugin(code: string): Promise<FakeFigma> {
  const fake = createFakeFigma();
  const run = new Function("figma", "__html__", code);
  run(fake.api, "<html></html>");
  await new Promise((r) => setTimeout(r, 10));
  return fake;
}
