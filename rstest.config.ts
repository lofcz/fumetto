import { defineConfig } from "@rstest/core";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sharedPlugins } from "./rsbuild.shared";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: sharedPlugins(),
  include: ["tests/**/*.test.ts"],
  testTimeout: 30_000,
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
});
