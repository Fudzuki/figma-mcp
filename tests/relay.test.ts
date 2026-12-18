import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { startRelay, type RelayHandle } from "../src/relay/relay.ts";
import { FigmaBridge, stopPortCommand } from "../src/server/bridge.ts";
import { FakePlugin, freePort, meta, sleep, waitFor } from "./helpers.ts";

let port: number;
let relay: RelayHandle;
const cleanups: Array<() => void> = [];

beforeEach(async () => {
  port = await freePort();
  relay = await startRelay({ port, quiet: true });
});

afterEach(async () => {
  for (const fn of cleanups.splice(0)) fn();
  await relay.stop();
});

function bridge() {
  const b = new FigmaBridge({ port, autoStartRelay: false });
  cleanups.push(() => b.close());
  return b;
}

async function plugin(channel: string, handlers: ConstructorParameters<typeof FakePlugin>[2], m = meta()) {
  const p = new FakePlugin(port, channel, handlers, m);
  await p.connect();
  cleanups.push(() => p.close());
  return p;
}

describe("relay", () => {
  // lsof のない Windows では飛ばす
  test.skipIf(process.platform === "win32")("ループバックだけで待ち受ける", async () => {
    const lsof = spawnSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN"], { encoding: "utf8" }).stdout;
    expect(lsof).toContain(`127.0.0.1:${port}`);
    expect(lsof).not.toContain(`*:${port}`);
  });

  test("Figma 以外の Origin からの接続を拒否する", async () => {
    const evil = await fetch(`http://127.0.0.1:${port}/status`, { headers: { origin: "https://evil.example.com" } });
    expect(evil.status).toBe(403);
    const figma = await fetch(`http://127.0.0.1:${port}/status`, { headers: { origin: "null" } });
    expect(figma.status).toBe(200);
  });

  test("/status でセッションが見える", async () => {
    await plugin("aaaa", {});
    const status = (await (await fetch(`http://127.0.0.1:${port}/status`)).json()) as { sessions: Array<{ channel: string }> };
    expect(status.sessions.map((s) => s.channel)).toEqual(["aaaa"]);
  });

  test("プラグインが 1 つなら自動で繋いでコマンドを送れる", async () => {
    const p = await plugin("chan1", { get_document_info: () => ({ fileName: "Test File" }) });
    const b = bridge();
    const result = await b.request("get_document_info");
    expect(result).toEqual({ fileName: "Test File" });
    expect(b.channel).toBe("chan1");
    expect(p.received[0]!.command).toBe("get_document_info");
  });

  test("プラグインが複数あると選ぶよう求め、join すればそこに送る", async () => {
    const a = await plugin("chana", { ping: () => "a" }, meta({ fileName: "A" }));
    await plugin("chanb", { ping: () => "b" }, meta({ fileName: "B" }));
    const b = bridge();
    await expect(b.request("ping")).rejects.toThrow(/2 個開いています/);
    await b.join("chanb");
    expect(await b.request("ping")).toBe("b");
    expect(a.received.length).toBe(0);
  });

  test("プラグインがないと開き方を案内する", async () => {
    const b = bridge();
    await expect(b.request("ping")).rejects.toThrow(/Figma MCP/);
  });

  test("応答は要求したエージェントにだけ届く", async () => {
    await plugin("solo", { echo: (p) => p.value });
    const b1 = bridge();
    const b2 = bridge();
    const [r1, r2] = await Promise.all([b1.request("echo", { value: 1 }), b2.request("echo", { value: 2 })]);
    expect(r1).toBe(1);
    expect(r2).toBe(2);
  });

  test("プラグインのエラーはコード付きで返る", async () => {
    await plugin("err", {});
    const b = bridge();
    await expect(b.request("nope")).rejects.toMatchObject({ code: "UNKNOWN_COMMAND" });
  });

  test("処理中にプラグインが切れたらすぐ失敗する（タイムアウトを待たない）", async () => {
    let release: () => void = () => {};
    const p = await plugin("drop", { slow: () => new Promise<void>((r) => (release = r)) });
    const b = bridge();
    const pending = b.request("slow", {}, { timeoutMs: 60_000 });
    await waitFor(() => p.received.length === 1);
    const started = Date.now();
    p.close();
    await expect(pending).rejects.toMatchObject({ code: "PLUGIN_DISCONNECTED" });
    expect(Date.now() - started).toBeLessThan(2000);
    release();
  });

  test("進捗通知が来るたびにタイムアウトが延びる", async () => {
    await plugin("prog", {
      long: async (_p, progress) => {
        for (let i = 0; i < 5; i++) {
          await sleep(150);
          progress(`step ${i}`);
        }
        return "done";
      },
    });
    const b = bridge();
    const messages: string[] = [];
    const result = await b.request("long", {}, { timeoutMs: 400, onProgress: (d) => messages.push(d.message) });
    expect(result).toBe("done");
    expect(messages.length).toBe(5);
  });

  test("応答がなければタイムアウトする", async () => {
    await plugin("hang", { hang: () => new Promise(() => {}) });
    const b = bridge();
    await expect(b.request("hang", {}, { timeoutMs: 300 })).rejects.toMatchObject({ code: "TIMEOUT" });
  });

  test("プラグインを開き直してチャンネルが変わっても、1 つなら繋ぎ直す", async () => {
    const first = await plugin("old1", { ping: () => "old" });
    const b = bridge();
    expect(await b.request("ping")).toBe("old");
    first.close();
    await waitFor(() => true, 10);
    await sleep(100);
    await plugin("new1", { ping: () => "new" });
    expect(await b.request("ping")).toBe("new");
    expect(b.channel).toBe("new1");
  });

  test("16MB を超える結果も通る", async () => {
    const big = "x".repeat(40 * 1024 * 1024);
    await plugin("big", { big: () => big });
    const b = bridge();
    const result = await b.request<string>("big", {}, { timeoutMs: 30_000 });
    expect(result.length).toBe(big.length);
  });

  test("版の違うプラグインには開き直しを案内する", async () => {
    await plugin("oldver", { ping: () => 1 }, meta({ protocol: 1, pluginVersion: "0.3.5" }));
    const b = bridge();
    await expect(b.request("ping")).rejects.toMatchObject({ code: "PLUGIN_OUTDATED" });
  });
});

test("ポートを使っているプロセスの止め方を OS に合わせて案内する", () => {
  expect(stopPortCommand(3055, "darwin")).toBe("lsof -tiTCP:3055 -sTCP:LISTEN | xargs kill");
  expect(stopPortCommand(3055, "win32")).toBe("Stop-Process -Id (Get-NetTCPConnection -LocalPort 3055 -State Listen).OwningProcess");
});
