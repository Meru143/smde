import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    passWithNoTests: true,
    coverage: {
      provider: "v8",
      thresholds: {
        lines: 80,
      },
      include: ["src/utils/**"],
    },
  },
});
