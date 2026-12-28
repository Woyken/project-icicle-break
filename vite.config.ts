import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
  // Relative base so one build works at the Pages root, under /pr-preview/pr-N/, and locally.
  base: "./",
  plugins: [solid()],
  fmt: {
    // Bot-managed files keep their own formatting.
    ignorePatterns: ["renovate.json"],
  },
  lint: {
    rules: {
      "vite-plus/prefer-vite-plus-imports": "error",
      "vite-plus/vitest-matcher-types": "error",
    },
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    options: { typeAware: true, typeCheck: true },
  },
  test: {
    include: ["src/**/*.test.ts"],
  },
});
