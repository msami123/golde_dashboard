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

// The Home Screen tile is kept outside the interface.
const tile = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 128 128">
<rect width="128" height="128" fill="#f4f4f4"/><path d="M26 87H40C56 87 46 61 62 61H74C90 61 78 40 97 40" stroke="#191919" stroke-width="9" stroke-linecap="round" fill="none"/><circle cx="97" cy="40" r="8" fill="#529a56"/></svg>`;
writeFileSync('public/logo.svg',tile);
for(const n of [180,192,512]) await sharp(Buffer.from(tile)).resize(n,n).png().toFile('public/app-'+n+'.png');
