import {build} from 'esbuild';
import {copyFileSync} from 'node:fs';
import '../make-icons.js';

await build({
  stdin: { contents: 'export {zipSync, strToU8} from "fflate"', resolveDir: process.cwd() },
  bundle: true, platform: "browser", format: "esm", minify: true, outfile: "public/fflate.js",
});
copyFileSync('node_modules/fflate/LICENSE','public/fflate-LICENSE.txt');
