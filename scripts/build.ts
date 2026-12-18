// ビルド。生成物（figma-plugin/ と dist/）はリポジトリにコミットする。
// 使う人が npm install もビルドもせずに、clone しただけで動かせるようにするため。
//
//   figma-plugin/  Figma に読み込ませるプラグイン（manifest.json / code.js / ui.html）
//   dist/          MCP サーバー・中継サーバー・CLI（依存ライブラリ込みの 1 ファイルずつ）

import { build } from "esbuild";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const pluginOut = join(root, "figma-plugin");
const distOut = join(root, "dist");
const banner = "// このファイルは scripts/build.ts が生成します。直接編集しないでください。";

rmSync(pluginOut, { recursive: true, force: true });
rmSync(distOut, { recursive: true, force: true });
mkdirSync(pluginOut, { recursive: true });
mkdirSync(distOut, { recursive: true });

// Figma のサンドボックスは新しい構文を受け付けないことがあるので ES2017 まで下げる
const pluginBuild = {
  bundle: true,
  format: "iife",
  target: "es2017",
  charset: "utf8",
  legalComments: "none",
  logLevel: "warning",
} as const;

await build({ ...pluginBuild, entryPoints: [join(root, "src/plugin/main.ts")], outfile: join(pluginOut, "code.js"), banner: { js: banner } });

const ui = await build({ ...pluginBuild, entryPoints: [join(root, "src/plugin/ui/ui.ts")], write: false });
const uiScript = ui.outputFiles[0]!.text.replace(/<\/script/gi, "<\\/script");
const html = readFileSync(join(root, "src/plugin/ui/ui.html"), "utf8").replace("/*__UI_SCRIPT__*/", () => uiScript);
writeFileSync(join(pluginOut, "ui.html"), `<!-- ${banner.slice(3)} -->\n${html}`);
copyFileSync(join(root, "src/plugin/manifest.json"), join(pluginOut, "manifest.json"));

// ws などの CommonJS の依存が node の組み込みモジュールを require するので、ESM の出力でも require を使えるようにする
const nodeBanner = `#!/usr/bin/env node
${banner}
import { createRequire as __createRequire } from "node:module";
const require = __createRequire(import.meta.url);`;

for (const [entry, name] of [
  ["src/server/index.ts", "server.js"],
  ["src/relay/main.ts", "relay.js"],
  ["src/cli/cli.ts", "cli.js"],
] as const) {
  await build({
    entryPoints: [join(root, entry)],
    outfile: join(distOut, name),
    bundle: true,
    platform: "node",
    target: "node22",
    format: "esm",
    charset: "utf8",
    legalComments: "none",
    logLevel: "warning",
    // ws が速くするために任意で読み込むネイティブモジュール。なくても動く
    external: ["bufferutil", "utf-8-validate"],
    banner: { js: nodeBanner },
  });
}

console.log("built figma-plugin/ and dist/");
