import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    // e2e/ is reserved for Playwright (step 2b), so Vitest must not pick it up.
    include: ["src/**/*.test.ts", "tests/unit/**/*.test.ts"],
  },
});
