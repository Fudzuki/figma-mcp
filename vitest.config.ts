import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    // 中継サーバーや子プロセスを立てるので、ファイルは 1 つずつ順に流す
    fileParallelism: false,
    testTimeout: 10_000,
    hookTimeout: 30_000,
  },
});
