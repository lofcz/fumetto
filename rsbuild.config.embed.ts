import path from "node:path";
import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";
import { pluginSass } from "@rsbuild/plugin-sass";
import { sharedResolve, srcDir } from "./rsbuild.shared";

function createEmbedPlugins() {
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

export default defineConfig({
  plugins: createEmbedPlugins(),
  resolve: sharedResolve,
  source: {
    entry: {
      "fumetto-embed": "./src/embed/index.ts",
    },
  },
  output: {
    target: "web",
    module: true,
    assetPrefix: "./",
    distPath: {
      root: "dist/embed",
      js: "",
      css: "",
      jsAsync: "chunks",
      cssAsync: "chunks",
      font: "fonts",
    },
    filenameHash: false,
    dataUriLimit: 0,
    sourceMap: false,
    cleanDistPath: true,
    legalComments: "none",
    externals: {
      react: "react",
      "react-dom": "react-dom",
      "react-dom/client": "react-dom/client",
      "react/jsx-runtime": "react/jsx-runtime",
    },
  },
  server: {
    publicDir: {
      copyOnBuild: false,
    },
  },
  performance: {
    chunkSplit: {
      strategy: "all-in-one",
    },
  },
  tools: {
    htmlPlugin: false,
    rspack(config, { rspack }) {
      config.output = {
        ...config.output,
        library: { type: "module" },
        environment: { importMeta: false },
      };
      config.experiments = {
        ...config.experiments,
        outputModule: true,
      };
      config.plugins ??= [];
      config.plugins.push(
        new rspack.optimize.LimitChunkCountPlugin({ maxChunks: 1 }),
      );
    },
  },
});
