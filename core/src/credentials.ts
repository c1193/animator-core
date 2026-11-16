import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

export type CredentialName = "gemini" | "elevenlabs" | "freesound";

const FILES: Record<CredentialName, string> = {
  gemini: ".gemini-key",
  elevenlabs: ".elevenlabs",
  freesound: ".freesound",
};

const DEFAULT_DIR = resolve(import.meta.dir, "../../credential");

function unquote(v: string): string {
  if (v.length >= 2 && (v[0] === '"' || v[0] === "'") && v.at(-1) === v[0]) return v.slice(1, -1);
  return v;
}

/** Reads one credential file on its own. Never merges into process.env; errors name the path only. */
export function readCredential(name: CredentialName, dir?: string): { apiKey: string } {
  const file = FILES[name];
  if (!file) throw new Error(`credentials: unknown credential "${name}"`);
  const path = join(resolve(dir ?? (process.env.ANIMTOOL_CREDENTIAL_DIR || DEFAULT_DIR)), file);
  if (!existsSync(path)) throw new Error(`credentials: file not found: ${path}`);

  let apiKey = "";
  for (const raw of readFileSync(path, "utf8").split(/\r?\n/)) {
    let line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    if (line.startsWith("export ")) line = line.slice(7).trimStart();
    const eq = line.indexOf("=");
    if (eq < 0) continue;
    if (line.slice(0, eq).trim() === "API_KEY") apiKey = unquote(line.slice(eq + 1).trim());
  }
  if (apiKey === "") throw new Error(`credentials: API_KEY missing or empty in ${path}`);
  return { apiKey };
}
