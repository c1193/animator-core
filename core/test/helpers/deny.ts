// The publish guard's word lists. Core is meant to go public, so what may never be published comes in two lists:
// - generic: personal-data shapes, public here because they name nobody (a voice id assignment, a home path, an
//   email address, a confidentiality marker, a citation of a project folder by its real name);
// - private: client, owner and company words, read from a file outside this repo, because a public test that listed
//   them would publish them. The file is ANIMTOOL_DENYLIST (absolute, or relative to the repo root), else
//   <root>/.workspace/guard/deny.txt. A clone without it (a public clone) runs the generic list alone.
// Private file format: one JS regex source per line, compiled with the `i` flag; `#` starts a comment line; blank
// lines are skipped. Latin abbreviations need \b or they flood; Thai has no word boundary, so Thai terms match as
// substrings (keep them specific: the full compound, not a common word inside it).
// Failures are reported as file:line plus the pattern: generic:<name> for a generic one, private#<n> for a line of the
// private file. Never the matched text or the term itself.
// This file is scanned by the guard too: no pattern below spells out a word it would match.
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

export interface Deny {
  /** Public personal-data patterns, in the order of GENERIC_NAMES. */
  generic: RegExp[];
  /** The private file's patterns (empty when there is none). */
  private: RegExp[];
  /** Absolute path of the private file that was read, or null when there was none (generic patterns only). */
  source: string | null;
}

/** One name per generic pattern, same order: what a report prints instead of the matched text. */
export const GENERIC_NAMES = ["voice-id", "home-path", "email", "confidential", "project-name"] as const;

const GENERIC: RegExp[] = [
  // a 20-character voice id assigned to voice / voice_id / voiceId, as yaml, code or JSON ("voice": "…")
  /\bvoice(?:_?id)?["']?\s*[:=]\s*["']?[A-Za-z0-9]{20}\b/i,
  // a home folder with a user name: /home/<user>/, /Users/<user>/, also under /mnt/<drive> or after file://; and a
  // Windows user folder (drive letter, colon, Users, the user), with one backslash or two (as escaped in a string).
  // Not inside a URL path: a word character, "." or "/" right before the slash lets it pass, file:// aside.
  /(?<![\w./])(?:\/mnt\/[a-z])?\/(?:home|Users)\/[A-Za-z][\w.-]*\/|\bfile:\/\/(?:\/mnt\/[a-z])?\/(?:home|Users)\/[A-Za-z][\w.-]*\/|(?<!\w)[A-Za-z]:\\{1,2}Users\\{1,2}[A-Za-z][\w.-]*\\/,
  // an email address, except noreply@ and the reserved example domains (example.com, example.org, *.example).
  // The domain is captured whole (lookahead + backreference), so a shorter match cannot slip past the allowances.
  /(?<![\w.%+-])(?!noreply@)[\w.%+-]+@(?=((?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}))\1(?![\w-])(?<!\.example)(?<![@.]example\.(?:com|org))/,
  // the confidentiality marker as a word of its own, in capitals or with a capital first letter. Case-sensitive, so
  // the lowercase "non-confidential" of the test fixtures is fine, capitalised as "Non-confidential" too; the
  // classes keep this source from matching itself
  /\bCONFIDENTIA[L]\b|\bConfidentia[l]\b/,
  // project/<name> with a real name. Placeholders pass (<name>, {{name}}, ${name}, *, example). So does a URL with a
  // scheme (https://host/project/…). Any folder path into a project folder is caught: ../project/<name>,
  // <dir>/project/<name>, ~/repo/project/<name>. The long lookbehind comes after the literal, so a long minified line
  // is not scanned backwards at every position.
  /(?<![\w.-])project\/(?<!:\/\/\S*project\/)(?!example\b)[A-Za-z0-9][\w.-]*/,
];

/** The generic list, and the private list when its file exists. A private line that is not a valid regex throws,
 *  naming the line number only. An ANIMTOOL_DENYLIST that names a missing file throws: a guard that was asked for a
 *  list and silently ran without it would look green and be weaker. */
export function loadDeny(root: string, env: Record<string, string | undefined> = process.env): Deny {
  const named = env.ANIMTOOL_DENYLIST;
  const file = named ? resolve(root, named) : join(root, ".workspace/guard/deny.txt");
  if (!existsSync(file)) {
    if (named) throw new Error(`ANIMTOOL_DENYLIST names a missing file: ${file}`);
    return { generic: [...GENERIC], private: [], source: null };
  }
  const priv: RegExp[] = [];
  readFileSync(file, "utf8").split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) return;
    try {
      priv.push(new RegExp(line, "i"));
    } catch {
      throw new Error(`private deny-list line ${i + 1} is not a valid regex (${file})`);
    }
  });
  return { generic: [...GENERIC], private: priv, source: file };
}

/** Every hit in `text`, one per line and pattern: "<line> generic:<name>" or "<line> private#<n>" (n from 1, counting
 *  pattern lines only). Never the matched text. */
export function findHits(text: string, deny: Deny): string[] {
  const hits: string[] = [];
  text.split("\n").forEach((line, i) => {
    deny.generic.forEach((re, k) => {
      if (re.test(line)) hits.push(`${i + 1} generic:${GENERIC_NAMES[k] ?? k + 1}`);
    });
    deny.private.forEach((re, k) => {
      if (re.test(line)) hits.push(`${i + 1} private#${k + 1}`);
    });
  });
  return hits;
}
