import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { parseEnv } from "node:util";

const source = new URL("../../.env", import.meta.url);
const target = new URL("../.dev.vars", import.meta.url);
const { DATABASE_URL } = parseEnv(await readFile(source, "utf8"));
if (!URL.canParse(DATABASE_URL) || !new URL(DATABASE_URL).hostname.endsWith(".neon.tech")) {
  throw new Error("Expected the project's Neon DATABASE_URL");
}

// The development Worker uses its own signing key and never needs the provider key.
const secret = randomBytes(48).toString("base64url");
const values = `DATABASE_URL=${JSON.stringify(DATABASE_URL)}\nSESSION_SECRET=${secret}\n`;
await writeFile(target, values, { flag: "wx", mode: 0o600 });
