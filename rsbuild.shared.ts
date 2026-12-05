import path from "node:path";
import { fileURLToPath } from "node:url";
import { pluginReact } from "@rsbuild/plugin-react";
import { pluginSass } from "@rsbuild/plugin-sass";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const srcDir = path.resolve(__dirname, "src");

export const sharedResolve = {
  alias: {
    "@": srcDir,
  },
};

export function sharedPlugins() {
  return [
    pluginReact(),
    pluginSass({
      sassLoaderOptions: {
        additionalData(content: string, loaderContext: { resourcePath?: string }) {
          const resource = (loaderContext.resourcePath ?? "").replace(/\\/g, "/");
          if (
            resource.endsWith("assets/styles/variables.scss") ||
            resource.endsWith("assets/styles/mixins.scss")
          ) {
            return content;
          }
          const varsPath = path
            .resolve(srcDir, "assets/styles/variables.scss")
            .replace(/\\/g, "/");
          const mixinsPath = path
            .resolve(srcDir, "assets/styles/mixins.scss")
            .replace(/\\/g, "/");
          return `@use "${varsPath}" as *;\n@use "${mixinsPath}" as *;\n${content}`;
        },
      },
    }),
  ];
}
