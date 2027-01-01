import { readFileSync, writeFileSync } from "node:fs";
import sharp from "sharp";

// Inline local symbols once. WebKit otherwise issues repeat SVG requests on navigation.
const names = "house download chart-line chevron-up calculator arrow-left saudi-riyal share-2 chart-no-axes-combined users-round circle-user-round user-round eye eye-off plus x chevron-right chevron-left refresh-cw search arrow-down-up check link lock-keyhole log-out pencil trash-2 info circle-plus user-round-plus chevron-down".split(" ");
const symbols = names.map(name => {
  const svg = readFileSync(`node_modules/lucide-static/icons/${name}.svg`, "utf8");
  return `<symbol id="i-${name}" viewBox="0 0 24 24">${svg.split(/>\s*\n/).slice(2,-2).join(">")}></symbol>`;
});
writeFileSync('public/icons.js', `export const symbols = ${JSON.stringify(symbols.join(''))};\n`);
writeFileSync("public/icons-LICENSE.txt", readFileSync("node_modules/lucide-static/LICENSE"));

// Use the chart's default green, independent of the device's contrast settings.
const css = readFileSync("public/app.css", "utf8");
const background = css.match(/--gain:\s*(#[0-9a-f]{6})\b/i)?.[1];
if (!background) throw new Error("Missing --gain color in app.css");
const icon = sharp("assets/zahabak.png").flatten({ background });
for (const size of [32, 180, 192, 512]) {
  await icon.clone().resize(size).png().toFile(`public/app-${size}.png`);
}

// Fit the entire silhouette inside the central 80%-diameter maskable safe zone.
await icon.clone().resize(368)
  .extend({ top: 72, bottom: 72, left: 72, right: 72, background })
  .png().toFile("public/app-maskable-512.png");
