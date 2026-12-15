import { defineConfig } from "vite";

export default defineConfig({
  root: "public",
  publicDir: false,
  server: { fs: { allow: ["."] } },
  build: { outDir: "../dist", emptyOutDir: true },
  plugins: [{
    name: "runner-entry",
    // Extract the offline data URL so changing game logic doesn't invalidate the sprite sheet.
    transform: {
      filter: { id: /\/assets\/art\.js$/ },
      handler(code) {
        if (this.environment.mode !== "build") return;
        const data = code.match(/data:image\/png;base64,([\w+/=]+)/);
        if (!data) this.error("Expected a PNG data URL in assets/art.js");
        const ref = this.emitFile({ type: "asset", name: "art.png", source: Buffer.from(data[1], "base64") });
        return code.replace('"' + data[0] + '"', "import.meta.ROLLUP_FILE_URL_" + ref);
      },
    },
    // Keep the source HTML playable over file://, where module loading is blocked.
    transformIndexHtml: {
      order: "pre",
      handler: html => html.replaceAll(/<script src="([^"]+)" defer>/g, '<script type="module" src="./$1">'),
    },
  }],
});
