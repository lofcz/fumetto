import path from "node:path";
import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";
import { pluginSass } from "@rsbuild/plugin-sass";
import { sharedResolve, srcDir } from "./rsbuild.shared";

function createBuildPlugins() {
  const varsPath = path
    .resolve(srcDir, "assets/styles/variables.scss")
    .replace(/\\/g, "/");
  const mixinsPath = path
    .resolve(srcDir, "assets/styles/mixins.scss")
    .replace(/\\/g, "/");

  return [
    pluginReact(),
    pluginSass({
      sassLoaderOptions: {
        additionalData(content: string, loaderContext: { resourcePath?: string }) {
          const resource = (loaderContext.resourcePath ?? "").replace(/\\/g, "/");
          if (
            (!resource.endsWith(".scss") && !resource.endsWith(".sass")) ||
            resource.includes("/node_modules/") ||
            resource.endsWith("assets/styles/variables.scss") ||
            resource.endsWith("assets/styles/mixins.scss") ||
            resource.endsWith("assets/styles/fonts.scss")
          ) {
            return content;
          }
          return `@use "${varsPath}" as *;\n@use "${mixinsPath}" as *;\n${content}`;
        },
      },
    }),
  ];
}

export default defineConfig(({ command }) => {
  const isDev = command === "dev";
  const isCI = process.env.CI === "true" || process.env.CI === "1";

  return {
    plugins: createBuildPlugins(),
    resolve: sharedResolve,
    dev: { hmr: !isCI, liveReload: !isCI },
    html: {
      template: "./index.html",
      inject: "body",
      favicon: "./public/favicon.svg",
    },
    source: {
      entry: {
        index: "./src/main.tsx",
      },
    },
    output: {
      assetPrefix: process.env.PUBLIC_BASE_PATH ?? (isDev ? "/" : "auto"),
    },
    server: {
      host: "127.0.0.1",
      port: Number(process.env.PORT) || 5181,
    },
  };
});
