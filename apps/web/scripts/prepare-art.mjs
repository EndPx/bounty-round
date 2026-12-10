// Run only when refreshing approved artwork: node scripts/prepare-art.mjs <source-folder>
import sharp from "sharp";
import { mkdirSync, copyFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
const source = process.argv[2];
if (!source) throw new Error("Pass the approved Dark Frontend source folder.");
const target = new URL("../public/art/", import.meta.url);
mkdirSync(target, { recursive: true });
for (const name of [
  "round-hero",
  "receipt-parser",
  "json-keys",
  "gno-round-mark",
]) {
  const info = await sharp(resolve(source, `${name}.png`))
    .resize({
      width: name === "gno-round-mark" ? 128 : 1440,
      withoutEnlargement: true,
    })
    .webp({ quality: 84 })
    .toFile(fileURLToPath(new URL(`${name}.webp`, target)));
  process.stdout.write(
    `${name}: ${info.width}×${info.height}, ${info.size} bytes\n`,
  );
}
copyFileSync(
  resolve(source, "Flow/gno-round-hero-flow-web.mp4"),
  new URL("hero-motion.mp4", target),
);
