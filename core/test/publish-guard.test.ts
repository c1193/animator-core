// The publish guard: nothing that names a client, the owner or a private project goes into a file this repo would
// publish. It reads every tracked or untracked-but-not-ignored text file under core/, tools/ and .claude/, plus the
// published root files (CLAUDE.md, README.md, .mcp.json, package.json, .gitignore), so a new doc is covered the day
// it lands. The word lists are in ./helpers/deny.ts:
// the generic patterns are public, the client and owner words come from a private file that a public clone lacks.
// Skipped: symlinks and directories (lstat), media and font files, any file with a NUL byte, vendored *.min.js, and
// core/test/fixtures/skeleton/.hyperframes/ (rewritten by the skeleton render test on every run).
// A failure names file:line and the pattern (generic:<name> or private#<n>), never the matched text.
// Every sample string below that a pattern should catch is built by concatenation, so this file passes its own scan.
import { test, expect } from "bun:test";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { findHits, GENERIC_NAMES, loadDeny, type Deny } from "./helpers/deny.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url)); // animationTool root
const SCOPE = ["core", "tools", ".claude", "CLAUDE.md", "README.md", ".mcp.json", "package.json", ".gitignore"];
const SKIP_PREFIX = ["core/test/fixtures/skeleton/.hyperframes/"];
const MEDIA = /\.(?:png|jpe?g|gif|webp|avif|ico|bmp|tiff?|psd|mp3|wav|ogg|oga|m4a|aac|flac|opus|mp4|m4v|mov|webm|mkv|avi|ttf|otf|woff2?|eot|pdf|zip|gz|tgz|xz|7z|wasm|bin)$/i;
const VENDORED = /\.min\.js$/;

/** Paths git would publish under SCOPE: tracked, or untracked and not ignored (NUL-separated, so no quoting). */
function listed(): string[] {
  const p = Bun.spawnSync(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...SCOPE], { cwd: ROOT });
  expect(p.exitCode).toBe(0);
  return [...new Set(p.stdout.toString().split("\0").filter(Boolean))].sort();
}

/** The listed paths the guard reads, with their text. A tracked file deleted from the working tree is skipped. */
function textFiles(): { path: string; text: string }[] {
  const out: { path: string; text: string }[] = [];
  for (const path of listed()) {
    if (SKIP_PREFIX.some((p) => path.startsWith(p)) || MEDIA.test(path) || VENDORED.test(path)) continue;
    let st;
    try {
      st = lstatSync(join(ROOT, path));
    } catch {
      continue;
    }
    if (!st.isFile()) continue; // symlinks and directories (a submodule) are not read
    const buf = readFileSync(join(ROOT, path));
    if (buf.includes(0)) continue; // binary
    out.push({ path, text: buf.toString("utf8") });
  }
  return out;
}

/** Every hit in the published files, as "<path>:<line> generic:<name>" or "<path>:<line> private#<n>". */
const scan = (deny: Deny) => textFiles().flatMap(({ path, text }) => findHits(text, deny).map((h) => `${path}:${h}`));

test("the guard reads the files a publish would carry, and skips what it should", () => {
  const paths = textFiles().map((f) => f.path);
  expect(paths.length).toBeGreaterThan(100); // listed something real, not nothing
  for (const p of ["CLAUDE.md", "README.md", ".mcp.json", "package.json", ".gitignore", "core/skills/animtool/SKILL.md",
    "core/skills/animtool/DECK.md", "core/kit/STYLE.md", "core/test/helpers/deny.ts", "core/test/publish-guard.test.ts"]) {
    expect(paths).toContain(p);
  }
  expect(paths.some((p) => p.startsWith("tools/"))).toBe(true);
  expect(paths.filter((p) => SKIP_PREFIX.some((s) => p.startsWith(s)) || VENDORED.test(p) || MEDIA.test(p))).toEqual([]);
});

test("no published text file matches a deny pattern (generic, plus the private list when present)", () => {
  const deny = loadDeny(ROOT);
  if (!deny.source) console.log("publish guard: no private deny-list (ANIMTOOL_DENYLIST or .workspace/guard/deny.txt); generic patterns only");
  expect(scan(deny)).toEqual([]);
});

test("a public clone: with no private words the guard runs the generic patterns alone and stays green", () => {
  const dir = mkdtempSync(join(tmpdir(), "deny-empty-"));
  try {
    const empty = join(dir, "deny.txt");
    writeFileSync(empty, "# no private words\n");
    const deny = loadDeny(ROOT, { ANIMTOOL_DENYLIST: empty });
    expect(deny.private).toEqual([]);
    expect(deny.generic).toHaveLength(GENERIC_NAMES.length);
    expect(scan(deny)).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- loadDeny -----------------------------------------------------------------------------------------------------

test("loadDeny: no private file means generic patterns only and no source", () => {
  const root = mkdtempSync(join(tmpdir(), "deny-root-"));
  try {
    const deny = loadDeny(root, {});
    expect(deny.source).toBeNull();
    expect(deny.private).toEqual([]);
    expect(deny.generic).toHaveLength(GENERIC_NAMES.length);
    expect(deny.generic.every((re) => !re.global && !re.sticky)).toBe(true); // .test() keeps no state across lines
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("loadDeny: reads .workspace/guard/deny.txt (comments and blanks skipped, `i` flag); ANIMTOOL_DENYLIST wins", () => {
  const root = mkdtempSync(join(tmpdir(), "deny-root-"));
  try {
    mkdirSync(join(root, ".workspace/guard"), { recursive: true });
    const ws = join(root, ".workspace/guard/deny.txt");
    writeFileSync(ws, "# client words\n\n\\bacme\\b\n   \nตัวอย่างลับ\n");
    const deny = loadDeny(root, {});
    expect(deny.source).toBe(ws);
    expect(deny.private.map((re) => [re.source, re.flags])).toEqual([["\\bacme\\b", "i"], ["ตัวอย่างลับ", "i"]]);
    expect(findHits("Made for ACME Corp", deny)).toEqual(["1 private#1"]);
    expect(findHits("acmeish is another word", deny)).toEqual([]); // \b keeps an abbreviation from flooding
    expect(findHits("line one\nข้อความตัวอย่างลับนี้", deny)).toEqual(["2 private#2"]); // Thai: a substring
    writeFileSync(join(root, "other.txt"), "\\bglobex\\b\n");
    const viaEnv = loadDeny(root, { ANIMTOOL_DENYLIST: "other.txt" }); // relative to the root
    expect(viaEnv.source).toBe(join(root, "other.txt"));
    expect(viaEnv.private.map((re) => re.source)).toEqual(["\\bglobex\\b"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("loadDeny: a missing ANIMTOOL_DENYLIST file, or a bad regex line, throws without printing a term", () => {
  const root = mkdtempSync(join(tmpdir(), "deny-root-"));
  try {
    expect(() => loadDeny(root, { ANIMTOOL_DENYLIST: "nope.txt" })).toThrow(/ANIMTOOL_DENYLIST names a missing file/);
    writeFileSync(join(root, "bad.txt"), "# c\nfine\nsecret(word\n");
    let msg = "";
    try {
      loadDeny(root, { ANIMTOOL_DENYLIST: "bad.txt" });
    } catch (e) {
      msg = e instanceof Error ? e.message : String(e);
    }
    expect(msg).toMatch(/line 3 is not a valid regex/);
    expect(msg).not.toContain("secret");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---- the generic patterns, on invented strings ----------------------------------------------------------------------

/** The generic list alone: a root that does not exist has no private file (nothing is created). */
const GENERIC_ONLY: Deny = loadDeny(join(tmpdir(), `deny-no-root-${process.pid}`), {});
/** The generic pattern names that hit `s` (one line). */
const hitsOf = (s: string) => findHits(s, GENERIC_ONLY).map((h) => h.split(" ")[1]);

test("generic: a 20-character voice id assigned to voice / voice_id / voiceId is caught", () => {
  const id = "AbCdEfGhIj" + "0123456789"; // 20 characters
  expect(hitsOf("    voice: " + id)).toEqual(["generic:voice-id"]);
  expect(hitsOf('{ "voice_id": "' + id + '" }')).toEqual(["generic:voice-id"]);
  expect(hitsOf('{ "voice": "' + id + '" }')).toEqual(["generic:voice-id"]);
  expect(hitsOf("const voiceId = '" + id + "';")).toEqual(["generic:voice-id"]);
  expect(hitsOf("    voice: <voice-id>              # a placeholder")).toEqual([]);
  expect(hitsOf("  voice: { provider: fake, model: fake-tone, voice: tone }")).toEqual([]);
  expect(hitsOf("    voice: " + id + "X")).toEqual([]); // 21 characters is not an id of this shape
});

test("generic: a home path with a user name is caught, as a file:// URL and on Windows too; a URL path is not", () => {
  expect(hitsOf("cd /ho" + "me/x/repo")).toEqual(["generic:home-path"]);
  expect(hitsOf("open /Us" + "ers/x/Desktop")).toEqual(["generic:home-path"]);
  expect(hitsOf("cp a /mnt/c/Us" + "ers/x/Downloads")).toEqual(["generic:home-path"]);
  expect(hitsOf("open file:///ho" + "me/x/repo/out/deck/index.html")).toEqual(["generic:home-path"]);
  expect(hitsOf("open file:///Us" + "ers/x/Desktop/deck/index.html")).toEqual(["generic:home-path"]);
  expect(hitsOf("copy to C:\\Us" + "ers\\x\\Desktop")).toEqual(["generic:home-path"]); // one backslash, as typed
  expect(hitsOf('{ "dir": "D:\\\\Us' + 'ers\\\\x\\\\deck" }')).toEqual(["generic:home-path"]); // escaped in JSON
  expect(hitsOf("open C:/Us" + "ers/x/Desktop")).toEqual(["generic:home-path"]);
  expect(hitsOf("see https://freesound.org/home/ for the licence")).toEqual([]);
  expect(hitsOf("a fixture at /home/<user>/ is a placeholder, so is file:///home/<user>/")).toEqual([]);
  expect(hitsOf("C:\\Users\\<user>\\ and a server's \\\\host\\Users\\ share")).toEqual([]);
});

test("generic: an email address is caught, except noreply@ and the reserved example domains", () => {
  expect(hitsOf("mail " + "jane" + "@" + "corp.io")).toEqual(["generic:email"]);
  expect(hitsOf("mail " + "a.b" + "@" + "mail.example.io")).toEqual(["generic:email"]); // example as a label only
  expect(hitsOf("mail " + "x" + "@" + "example.com.evil.io")).toEqual(["generic:email"]);
  expect(hitsOf("Co-Authored-By: Claude <noreply@anthropic.com>")).toEqual([]);
  expect(hitsOf("write to hello@example.com or team@mail.example.org")).toEqual([]);
  expect(hitsOf("lines: [We welcome your questions, hello@brimble.example]")).toEqual([]); // the .example TLD
  expect(hitsOf('import "@types/node"; react@18.3.1')).toEqual([]);
});

test("generic: the confidentiality marker in capitals or title case is caught; non-confidential test text is not", () => {
  expect(hitsOf("footer: " + "CONFIDENT" + "IAL")).toEqual(["generic:confidential"]);
  expect(hitsOf("Garden club budget, " + "Confident" + "ial, do not forward")).toEqual(["generic:confidential"]);
  expect(hitsOf('source: "test fixture (non-confidential)"')).toEqual([]);
  expect(hitsOf("Non-confidential: invented content only")).toEqual([]);
  expect(hitsOf("confidence and " + "Confident" + "iality are other words")).toEqual([]);
});

test("generic: project/<name> with a real name is caught; placeholders and URLs with a scheme are not", () => {
  expect(hitsOf("see `project/" + "acme-pitch/deck.yaml`")).toEqual(["generic:project-name"]);
  expect(hitsOf("bun ../../project/" + "acme/build.ts")).toEqual(["generic:project-name"]);
  expect(hitsOf("animationTool/project/" + "acme/deck.yaml")).toEqual(["generic:project-name"]); // a folder before it
  expect(hitsOf("cd ~/repo/project/" + "acme/x")).toEqual(["generic:project-name"]);
  expect(hitsOf("bun core/src/cli/anim.ts deck build project/<name>/deck.yaml")).toEqual([]);
  expect(hitsOf("project/{{name}}/CLAUDE.md, `project/${name}`, workspaces: [\"core\", \"project/*\"]")).toEqual([]);
  expect(hitsOf("the invented project/example/deck.yaml")).toEqual([]);
  expect(hitsOf("| pytest | https://pypi.org/project/pytest/9.2.0/ |")).toEqual([]);
  // the real URLs of core/LICENSES.md pass (found some, not nothing)
  const urls = readFileSync(join(ROOT, "core/LICENSES.md"), "utf8").split("\n").filter((l) => /:\/\/\S*\/project\/\w/.test(l));
  expect(urls.length).toBeGreaterThan(0);
  expect(urls.flatMap(hitsOf)).toEqual([]);
});

test("a hit names the line and the pattern, never the matched text", () => {
  const text = "fine\nfine\nmail " + "jane" + "@" + "corp.io" + " from /ho" + "me/x/";
  const hits = findHits(text, GENERIC_ONLY);
  expect(hits).toEqual(["3 generic:home-path", "3 generic:email"]); // in the order of GENERIC_NAMES
  expect(hits.join("\n")).not.toContain("jane");
});
