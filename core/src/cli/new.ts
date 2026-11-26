// `anim new <template> <name>`: a production project from a template. core/src/cli/anim.ts hands everything after
// "new" to newMain before its own parser runs, as it does for `deck`. Exit codes as anim: 0 ok, 2 error.
// A template is a folder core/templates/<template>/ with PLAYBOOK.md and scaffold/; core/templates/stages/ holds the
// stage docs the templates share and is not one. The scaffold is copied into <root>/project/<name>/:
// - the placeholders {{name}} {{title}} {{date}} {{template}} {{lang}} {{speech}} are filled in, in one pass, in
//   every text file. In yaml the title is escaped for a double-quoted scalar, so a scaffold writes {{title}} in yaml
//   only inside "…" (or in a comment);
// - files stored under a neutral name at the top of scaffold/ get their live names: project-CLAUDE.md becomes
//   CLAUDE.md, gitignore becomes .gitignore (in core they would be loaded, or honoured by git);
// - notes.speech.yaml is written as notes.<speech>.yaml, and deck.yaml's commented `# notes: { … }` line switched
//   on, only when the speech language differs from the slides'; otherwise the slides' own notes are the script.
// Everything is checked and read before the first write, so a refusal leaves the disk as it was. Never runs git.
import { existsSync, readdirSync, statSync } from "node:fs";
import { lstat, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

/** The animationTool root: this file is core/src/cli/new.ts. */
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** The stage docs shared by the templates: a folder of core/templates/, never a template. */
const SHARED = "stages";
/** Template names kept for templates that are planned but not built. */
const RESERVED = ["explainer", "story-clip"];
/** A project name: a plain folder name. */
const NAME = /^[a-z0-9][a-z0-9-]*$/;
/** A language code, the shape the deck loader takes as a key of meta.notes (core/src/deck/spec.ts): en, th, zh-Hant. */
const LANG = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
/** The slides' language when --lang is not given: English, the language of the starter deck's text (a Thai deck
 *  passes --lang th). */
export const DEFAULT_LANG = "en";
/** Scaffold files stored under a neutral name, at the top of scaffold/, and the names they get on copy. */
const RENAMES: Record<string, string> = { "project-CLAUDE.md": "CLAUDE.md", gitignore: ".gitignore" };
/** The second-language notes file of a scaffold, written as notes.<speech>.yaml when speech and lang differ. */
const NOTES = "notes.speech.yaml";
/** deck.yaml's meta.notes line, commented out in the scaffold (after the placeholders are filled in). */
const NOTES_LINE = /^([ \t]*)# (notes: \{ [^{}\n]+ \})[ \t]*$/gm;
/** The placeholders, replaced literally: `{{ name }}` is not one. */
const TOKEN = /\{\{(name|title|date|template|lang|speech)\}\}/g;
/** Files copied as they are: media and fonts (any file with a NUL byte is too). */
const BINARY = /\.(?:png|jpe?g|gif|webp|avif|ico|bmp|mp3|wav|ogg|m4a|aac|flac|mp4|m4v|mov|webm|ttf|otf|woff2?|pdf|zip|gz)$/i;
const YAML = /\.ya?ml$/;
/** A line break or another control character: a title is one line. The ASCII controls, DEL, the controls from U+0080
 *  to U+009F (U+0085, the next-line character, among them), and the line and paragraph separators U+2028, U+2029. */
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

export interface ScaffoldOpts {
  template: string;
  name: string;
  /** The animationTool root: the template is read from <root>/core/templates/, the project written to <root>/project/. */
  root: string;
  /** Default: the name. */
  title?: string;
  /** The slides' language. Default: DEFAULT_LANG. */
  lang?: string;
  /** The speech language (notes and narration). Default: the slides' language. */
  speech?: string;
  /** YYYY-MM-DD. Default: today, by the system clock. */
  date?: string;
}

const isDir = (p: string) => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};

/** The templates under <coreDir>/templates/: folders with PLAYBOOK.md and scaffold/, never the shared stages. */
export function listTemplates(coreDir: string): string[] {
  const dir = join(coreDir, "templates");
  if (!isDir(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name !== SHARED)
    .filter((e) => existsSync(join(dir, e.name, "PLAYBOOK.md")) && isDir(join(dir, e.name, "scaffold")))
    .map((e) => e.name)
    .sort();
}

/** Today's date by the local clock, YYYY-MM-DD (not toISOString, which is UTC). */
function today(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Every file under `dir`, as paths relative to it with "/", in order. A symlink or anything else is refused. */
async function walk(dir: string, under = ""): Promise<string[]> {
  const out: string[] = [];
  for (const e of (await readdir(join(dir, under), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = under ? `${under}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...(await walk(dir, rel)));
    else if (e.isFile()) out.push(rel);
    else throw new Error(`scaffold ${rel}: not a file or a folder (a symlink is not copied)`);
  }
  return out;
}

/** The template folder of `template`, or why there is none. */
function templateDir(root: string, template: string): string {
  const core = join(root, "core");
  const built = listTemplates(core);
  const have = `available: ${built.join(", ") || "none"}`;
  if (built.includes(template)) return join(core, "templates", template);
  if (template === SHARED) throw new Error(`"${SHARED}" holds the stage docs the templates share; it is not a template (${have})`);
  if (RESERVED.includes(template)) throw new Error(`template "${template}" is reserved, not built yet (${have})`);
  throw new Error(`unknown template "${template}" (${have})`);
}

/** What scaffold() wrote: the folder, the files (relative to it, in order), and the title and languages it filled in,
 *  the defaults resolved. */
export interface Scaffolded {
  dir: string;
  files: string[];
  title: string;
  lang: string;
  speech: string;
}

/**
 * Writes <root>/project/<name>/ from core/templates/<template>/scaffold/ and returns what it wrote. Throws, with
 * nothing written, on an unknown, reserved or shared template, a name that is not a plain folder name, a language
 * that is not a language code, a title that is empty or more than one line, and a project folder that exists and is
 * not empty.
 */
export async function scaffold(o: ScaffoldOpts): Promise<Scaffolded> {
  const tpl = templateDir(o.root, o.template);
  if (!NAME.test(o.name)) {
    throw new Error(`name "${o.name}" is not a plain folder name: lower-case letters, digits and "-", starting with a letter or digit`);
  }
  const lang = o.lang ?? DEFAULT_LANG;
  const speech = o.speech ?? lang;
  for (const [flag, v] of [["--lang", lang], ["--speech", speech]] as const) {
    if (!LANG.test(v)) throw new Error(`${flag} "${v}" is not a language code (en, th, zh-Hant)`);
  }
  const title = o.title ?? o.name;
  if (title.trim() === "" || CONTROL.test(title)) throw new Error("--title must be one line of text");
  const date = o.date ?? today();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`date "${date}" is not YYYY-MM-DD`);

  const dir = resolve(o.root, "project", o.name);
  const st = await lstat(dir).catch(() => null);
  if (st && !(st.isDirectory() && (await readdir(dir)).length === 0)) {
    throw new Error(`${dir} exists and is not an empty folder: nothing written`);
  }

  const values: Record<string, string> = { name: o.name, title, date, template: o.template, lang, speech };
  const yamlValues: Record<string, string> = { ...values, title: JSON.stringify(title).slice(1, -1) }; // inside "…": \ and " escaped
  const separate = speech !== lang;
  const src = join(tpl, "scaffold");
  const files: { path: string; body: string | Buffer }[] = [];
  for (const rel of await walk(src)) {
    let path = rel;
    if (!rel.includes("/")) {
      if (rel === NOTES) {
        if (!separate) continue;
        path = `notes.${speech}.yaml`;
      } else path = RENAMES[rel] ?? rel;
    }
    const raw = await readFile(join(src, rel));
    if (BINARY.test(rel) || raw.includes(0)) {
      files.push({ path, body: raw });
      continue;
    }
    const v = YAML.test(rel) ? yamlValues : values;
    let body = raw.toString("utf8").replace(TOKEN, (_, k: string) => v[k]!);
    if (path === "deck.yaml" && separate && existsSync(join(src, NOTES))) {
      const n = body.match(NOTES_LINE)?.length ?? 0;
      if (n !== 1) throw new Error(`scaffold deck.yaml: expected one commented "# notes: { … }" line to switch on, found ${n}`);
      body = body.replace(NOTES_LINE, "$1$2");
    }
    files.push({ path, body });
  }

  await mkdir(dir, { recursive: true });
  for (const f of files) {
    const to = join(dir, f.path);
    await mkdir(dirname(to), { recursive: true });
    await writeFile(to, f.body, { flag: "wx" }); // never over a file
  }
  return { dir, files: files.map((f) => f.path).sort(), title, lang, speech };
}

/** The help, with the templates this core has. */
export function newHelp(root: string = ROOT): string {
  const built = listTemplates(join(root, "core"));
  const planned = RESERVED.filter((t) => !built.includes(t));
  return `anim new: start a production project from a template

Usage:
  anim new <template> <name> [--title <text>] [--lang <code>] [--speech <code>]

Writes <animationTool root>/project/<name>/ from core/templates/<template>/scaffold/, with the placeholders filled
in. Its CLAUDE.md points at the template's PLAYBOOK.md, the method to follow from the first stage. Refuses a name
that is not a plain folder name (lower-case letters, digits, "-") and a project folder that exists and is not
empty; nothing is written then. Never runs git: the project becomes a private repo of its own.

Ask the owner for the title, the slides' language and the speech language first: they are written into many of the
project's files. To change them before any work is in the project, delete its folder and run this again.

Templates: ${built.join(", ") || "none"}${planned.length ? ` (reserved, not built yet: ${planned.join(", ")})` : ""}

Options:
  --title <text>   the title of the project and its deck (default: the name)
  --lang <code>    the slides' language (default: ${DEFAULT_LANG})
  --speech <code>  the speech language, of the notes and the narration (default: the slides' language). When it
                   differs, the project also gets notes.<speech>.yaml, named by deck.yaml's meta.notes.
  -h, --help       show this help

Exit codes: 0 ok, 2 error.
`;
}

class UsageError extends Error {}

function parse(argv: string[]) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        title: { type: "string" },
        lang: { type: "string" },
        speech: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (e) {
    throw new UsageError(e instanceof Error ? e.message : String(e));
  }
  const { values, positionals } = parsed;
  if (values.help) return { help: true as const };
  const [template, name, ...rest] = positionals;
  if (!template) throw new UsageError("missing <template>");
  if (!name) throw new UsageError("missing <name>");
  if (rest.length) throw new UsageError(`unexpected arguments: ${rest.join(" ")}`);
  return { help: false as const, template, name, title: values.title, lang: values.lang, speech: values.speech };
}

/** A path as typed from the working folder when it is under it, else in full. */
function shown(p: string): string {
  const r = relative(process.cwd(), p);
  return r && !r.startsWith("..") && !isAbsolute(r) ? r : p;
}

/** What was written and the next steps, in the order of the root CLAUDE.md: the playbook first, then the project's
 *  CLAUDE.md. The title and languages are the ones scaffold() filled in, so the defaults are printed as written. */
function nextSteps(root: string, template: string, r: Scaffolded): string {
  const at = shown(r.dir);
  return `anim new: ${template} project written: ${at} (${r.files.length} files)
  Title ${JSON.stringify(r.title)}, slides in ${r.lang}, speech in ${r.speech}.
  Not what the owner asked for? Before any work is in it, delete the folder, then
  run anim new again with --title, --lang and --speech. Once work is in it, a new
  title is changed by hand where BRIEF.md's Title line says.

Next:
  1. Make it a private repo of its own: cd ${at} && git init.
     Its private remote is the owner's answer on BRIEF.md's Project repo line (where it lives,
     who creates it), asked in the brief's round; add it once it exists. Nothing from it ever
     goes into core/ or tools/.
  2. Read ${shown(join(root, "core", "templates", template, "PLAYBOOK.md"))}, the method, then
     ${join(at, "CLAUDE.md")}, this project's rules.
  3. Start the playbook's first stage, the brief.
`;
}

/** `anim new …` as the CLI runs it. `root` is the animationTool root (tests pass a temporary one). */
export async function newMain(argv: string[], root: string = ROOT): Promise<number> {
  let args;
  try {
    args = parse(argv);
  } catch (e) {
    console.error(`anim new: ${e instanceof Error ? e.message : String(e)}\n\n${newHelp(root)}`);
    return 2;
  }
  if (args.help) {
    process.stdout.write(newHelp(root));
    return 0;
  }
  try {
    const r = await scaffold({ template: args.template, name: args.name, title: args.title, lang: args.lang, speech: args.speech, root });
    process.stdout.write(nextSteps(root, args.template, r));
    return 0;
  } catch (e) {
    console.error(`anim new: ${e instanceof Error ? e.message : String(e)}`);
    return 2;
  }
}
