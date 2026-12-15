import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { defineConfig } from "vite";

function webpImages() {
  return {
    name: "runner-webp",
    apply: "build",
    enforce: "post",
    async generateBundle(_, bundle) {
      const page = bundle["index.html"];
      const artFile = new URL("./public/assets/art.js", import.meta.url);
      const data = (await readFile(artFile, "utf8")).match(/data:image\/png;base64,([\w+/=]+)/);
      if (!data) this.error("Expected a PNG data URL in assets/art.js");

      const emitWebp = async (name, input, options) => {
        const source = await sharp(input).webp(options).toBuffer();
        const ref = this.emitFile({ type: "asset", name, source });
        return "/" + this.getFileName(ref);
      };

      // Keep exact pixel values for the game's threshold-based sprite cutouts.
      const art = await emitWebp("art.webp", Buffer.from(data[1], "base64"), { lossless: true });
      page.source = page.source.replace('id="art"', 'id="art" src="' + art + '"');

      // Encode sequentially to keep peak memory low on the 1 GB Lightsail instance.
      for (const [path, asset] of Object.entries(bundle)) {
        if (!path.endsWith(".png") || !page.source.includes("/" + path)) continue;
        const name = asset.names[0].replace(/\.png$/, ".webp");
        const url = await emitWebp(name, asset.source, { quality: 87, alphaQuality: 100 });
        page.source = page.source.replaceAll("/" + path, url);
        delete bundle[path];
      }
    },
  };
}

export default defineConfig({
  root: "public",
  publicDir: false,
  server: { fs: { allow: ["."] } },
  build: { outDir: "../dist", emptyOutDir: true },
  plugins: [webpImages(), {
    name: "runner-entry",
    // Keep the source HTML playable over file://, where module loading is blocked.
    transformIndexHtml: {
      order: "pre",
      handler(html, ctx) {
        // Only offline and dev builds need the embedded sprite sheet.
        if (!ctx.server) html = html.replace('<script src="assets/art.js" defer></script>', "");
        return html.replaceAll(/<script src="([^"]+)" defer>/g, '<script type="module" src="./$1">');
      },
    },
  }],
});
