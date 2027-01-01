import { randomBytes } from "node:crypto";
import { cp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

// Wrangler runs this hook even when deployment is started without npm run build.
// Keep the release ID out of tracked files and publish the marker last.
export async function buildRelease(source, target) {
  const version = randomBytes(8).toString("hex");
  await cp(source, target, { recursive: true });
  for (const name of ["index.html", "sw.js"]) {
    const file = join(target, name);
    const input = await readFile(file, "utf8");
    if (!input.includes("__RELEASE__")) throw new Error("Missing release marker in " + name);
    await writeFile(file, input.replaceAll("__RELEASE__", version));
  }
  await writeFile(join(target, "version.json"), JSON.stringify({ version }) + "\n");
  return version;
}

if (import.meta.main) {
  const target = join(import.meta.dirname, "../dist");
  await rm(target, { recursive: true, force: true });
  console.log("Gold web release", await buildRelease(join(import.meta.dirname, "../public"), target));
}
