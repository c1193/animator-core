// `anim deck …`: the live deck commands. core/src/cli/anim.ts hands everything after "deck" to deckMain before its
// own parser runs, so the video commands are untouched. Exit codes: 0 ok; 1 the deck has something to fix (check's
// frame issues, or narrate's script and clip failures); 2 an error. DECK_HELP lists the cases.
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { buildDeck, type DeckBuild } from "./build.ts";
import { checkDeck } from "./check.ts";
import { narrate } from "./narration/narrate.ts";
import { presentDeck, serveDeck } from "./serve.ts";

export const DECK_HELP = `anim deck: build a live deck from deck.yaml

Usage:
  anim deck build <deck.yaml> [--out <dir>]
  anim deck serve <deck.yaml> [--port N] [--no-watch]
  anim deck check <deck.yaml> [--out <dir>] [--slide <id>]
  anim deck narrate <deck.yaml> [--dry-run] [--slide <id>,<id>... | --all] [--quota]
  anim deck present <deck.yaml> [--port N] [--no-build]

Commands:
  build   deck.yaml + scenes -> one static folder: index.html, bundle.js, fonts, css, media/.
          Open index.html in Chrome straight from the folder (file://); nothing is fetched at run time.
          Prints the folder. An existing folder is replaced only when it is empty or an earlier deck build.
          Video slides: each clip is cut and encoded once (cached in <deck dir>/cache/media); stderr gets one
          line per clip (size, bitrate, length) and a warning for a clip above 150 MB or a hold on a moving picture.
  serve   For editing: builds into <deck dir>/out/deck and serves it on 127.0.0.1 (Range for video seeks).
          A change in the deck folder (out/ and cache/ aside) rebuilds and reloads the open page on the same
          slide; a failed rebuild keeps the last good build and shows the error over it. A deck with
          meta.narration also gets its audio folder at voice/ (as meta.narration stood when serve started), so
          the narration can be tried while editing. narrate's writes there rebuild nothing, except that the run
          that first creates the folder may set off one rebuild.
          Prints the URL and runs until Ctrl+C. Present with present or from the build folder, not from serve.
  check   Builds the deck into a temporary folder, opens it in Chrome and, at every hold of every slide, writes
          <out>/stills/<NN>-<id>-h<k>.png and audits the frame: text that overflows its box or the stage, text
          below 28 px or rules below 2 px on screen, text on text (the page frame included), fonts not loaded.
          Then <out>/contact.png (the last hold of each slide) and <out>/deck.pdf (one page per slide).
          Prints one line per issue: <slide id> h<k> <kind>: <detail> (h<k> as in the still's name).
  narrate Voices the narration script of a deck with meta.narration: one mp3 per hold (a video hold with cue
          lines: one per block), manifest.json and listen.html, in the audio folder (default
          <deck dir>/narration/<lang>). Voices the main slides unless --slide or --all says otherwise.
          Nothing is sent unless the whole script parses (every spoken line starts with a [tag]).
          A clip whose mp3 and manifest entry match its text is an approved take: kept, never sent again.
          An mp3 named for a clip's text with no manifest entry is kept the same way, its entry rebuilt from it.
          Speech is cached in <deck dir>/cache/tts. A clip whose text changed since its audio loses its manifest
          entry, whichever slides the run voices. The run's slides get today's voice and processing; outside them,
          audio of today's words from other settings is kept until those slides are voiced, and the run lists it.
          mp3s the manifest no longer names move to <deck dir>/cache/narration-old/. A voice other than fake
          reads its key (credential/ or ANIMTOOL_CREDENTIAL_DIR) only when there is something to send, and for
          --quota.
  present For the talk: builds into <deck dir>/out/deck and serves it on 127.0.0.1 with, for a deck with
          meta.narration, its audio folder at voice/, so n and a in the deck play narrate's clips. No reload
          client; only localhost or 127.0.0.1 at its own port is answered as Host. Reads no key and sends nothing:
          a deck with no clips yet is presented silent. Prints http://localhost:<port>/ to open in Chrome on this
          machine, and runs until Ctrl+C.

Options:
  --out <dir>   build: output folder (default: <deck dir>/out/deck)
                check: output folder (default: <deck dir>/out/check); its earlier stills are removed
  --slide <id>  check: that slide only: its stills are replaced, the other stills, contact.png and deck.pdf
                of an earlier full run are left as they are
                narrate: these slides only (ids separated by commas, appendix slides too)
  --all         narrate: every slide, the appendix included (default: the main slides)
  --dry-run     narrate: per clip, whether it would be sent, taken from the speech cache, kept or have its entry
                rebuilt, and the totals; nothing is written and nothing is sent
  --quota       narrate: the characters used this period on the ElevenLabs account (an elevenlabs voice only)
  --port N      serve: port on 127.0.0.1 (default: any free port)
                present: port on 127.0.0.1 (default: meta.narration.port, else 4173)
  --no-watch    serve: no rebuild and no reload client, only the static server
  --no-build    present: serve the last build in <deck dir>/out/deck as it is (an error when there is none)
  -h, --help    show this help

Exit codes: 0 ok, 1 check found issues (narrate: the script does not parse, clips failed their checks, or an
mp3 with no manifest entry could not be read), 2 error (narrate: also an unknown slide, a manifest that is not a
JSON object, a missing key, or a run stopped by an error from the voice; present: also a port in use, or
--no-build with no build).
`;

class UsageError extends Error {}

const COMMANDS = ["build", "serve", "check", "narrate", "present"] as const;
type Command = (typeof COMMANDS)[number];

function parse(argv: string[]) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        out: { type: "string" },
        port: { type: "string" },
        "no-watch": { type: "boolean" },
        "no-build": { type: "boolean" },
        slide: { type: "string" },
        "dry-run": { type: "boolean" },
        all: { type: "boolean" },
        quota: { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (e) {
    throw new UsageError(e instanceof Error ? e.message : String(e));
  }
  const { values, positionals } = parsed;
  if (values.help) return { help: true as const };
  const [command, deck, ...rest] = positionals;
  if (!command) throw new UsageError("missing command");
  if (!COMMANDS.includes(command as Command)) throw new UsageError(`unknown command "${command}"`);
  if (!deck) throw new UsageError(`${command}: missing <deck.yaml>`);
  if (rest.length) throw new UsageError(`unexpected arguments: ${rest.join(" ")}`);
  if (command !== "serve" && command !== "present" && values.port !== undefined) throw new UsageError("--port is for serve and present");
  if (command !== "serve" && values["no-watch"]) throw new UsageError("--no-watch is for serve");
  if (command !== "present" && values["no-build"]) throw new UsageError("--no-build is for present");
  if ((command === "serve" || command === "present") && values.out !== undefined) {
    throw new UsageError(`--out is for build and check (${command} builds into <deck dir>/out/deck)`);
  }
  if (command !== "check" && command !== "narrate" && values.slide !== undefined) throw new UsageError("--slide is for check and narrate");
  if (command === "narrate" && values.out !== undefined) throw new UsageError("--out is for build and check (narrate writes into meta.narration.audio)");
  if (command !== "narrate" && (values["dry-run"] || values.all || values.quota)) throw new UsageError("--dry-run, --all and --quota are for narrate");
  if (values.slide !== undefined && values.all) throw new UsageError("give --slide or --all, not both");
  if (values.quota && (values["dry-run"] || values.slide !== undefined || values.all)) throw new UsageError("--quota reads the account and does nothing else: give it alone");
  let slides: string[] | undefined;
  if (command === "narrate" && values.slide !== undefined) {
    slides = [...new Set(values.slide.split(",").map((id) => id.trim()).filter(Boolean))];
    if (!slides.length) throw new UsageError("--slide takes one or more slide ids, comma-separated (--slide a,b)");
  }
  let port: number | undefined;
  if (values.port !== undefined) {
    port = /^\d+$/.test(values.port) ? Number(values.port) : NaN;
    if (!(port <= 65535)) throw new UsageError("--port must be an integer from 0 to 65535");
  }
  return {
    help: false as const, command: command as Command, deck: resolve(deck),
    out: values.out === undefined ? undefined : resolve(values.out), port, watch: !values["no-watch"], build: !values["no-build"],
    slide: values.slide, slides, all: !!values.all, dryRun: !!values["dry-run"], quota: !!values.quota,
  };
}

const summary = (b: DeckBuild) => {
  const appendix = b.slides.filter((s) => s.appendix).length;
  return `${b.slides.length - appendix} slides + ${appendix} in the appendix -> ${b.indexHtml}`;
};
/** A build's clip lines and warnings, on stderr, each line prefixed with `anim deck <command>: `. */
const report = (command: string, lines: { clips?: string[]; warnings: string[] }) => {
  for (const c of lines.clips ?? []) console.error(`anim deck ${command}: ${c}`);
  for (const w of lines.warnings) console.error(`anim deck ${command}: warning: ${w}`);
};

/** Until SIGINT (Ctrl+C) or SIGTERM. */
const interrupted = () =>
  new Promise<void>((done) => {
    const stop = () => {
      process.off("SIGINT", stop);
      process.off("SIGTERM", stop);
      done();
    };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
  });

export async function deckMain(argv: string[]): Promise<number> {
  let args;
  try {
    args = parse(argv);
  } catch (e) {
    console.error(`anim deck: ${e instanceof Error ? e.message : String(e)}\n\n${DECK_HELP}`);
    return 2;
  }
  if (args.help) {
    process.stdout.write(DECK_HELP);
    return 0;
  }
  try {
    if (args.command === "narrate") {
      return await narrate(args.deck, { dryRun: args.dryRun, slides: args.slides, all: args.all, quota: args.quota }, {
        out: (line) => process.stdout.write(`${line}\n`),
        err: (line) => console.error(line),
      });
    }
    if (args.command === "check") {
      const r = await checkDeck(args.deck, args.out, { slide: args.slide });
      report("check", r);
      for (const i of r.issues) process.stdout.write(`${i.slide} h${i.hold} ${i.kind}: ${i.detail}\n`);
      const n = r.issues.length;
      console.error(`anim deck check: ${r.stills.length} stills, ${n} issue${n === 1 ? "" : "s"} -> ${dirname(r.contact)}`);
      return n ? 1 : 0;
    }
    if (args.command === "serve") {
      const s = await serveDeck(args.deck, {
        port: args.port,
        watch: args.watch,
        onBuild: (r) => {
          if (r instanceof Error) return console.error(`anim deck serve: rebuild failed, still serving the last good build:\n${r.message}`);
          report("serve", r);
          console.error(`anim deck serve: ${summary(r)}`);
        },
      });
      process.stdout.write(`${s.server.url}\n`);
      await interrupted();
      await s.stop();
      return 0;
    }
    if (args.command === "present") {
      const p = await presentDeck(args.deck, {
        port: args.port,
        build: args.build,
        onBuild: (b) => {
          report("present", b);
          console.error(`anim deck present: ${summary(b)}`);
        },
      });
      if (p.voice !== undefined) {
        console.error(existsSync(join(p.voice, "manifest.json"))
          ? `anim deck present: voice/ is ${p.voice}`
          : `anim deck present: no manifest.json in ${p.voice} yet: the narration stays silent until anim deck narrate has made clips`);
      }
      process.stdout.write(`${p.url}\n`);
      await interrupted();
      await p.stop();
      return 0;
    }
    const b = await buildDeck(args.deck, args.out);
    report("build", b);
    console.error(`anim deck build: ${summary(b)}`);
    process.stdout.write(`${b.dir}\n`);
    return 0;
  } catch (e) {
    console.error(`anim deck ${args.command}: ${e instanceof Error ? e.message : String(e)}`);
    return 2;
  }
}
