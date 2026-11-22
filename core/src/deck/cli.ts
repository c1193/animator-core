// `anim deck …`: the live deck commands. core/src/cli/anim.ts hands everything after "deck" to deckMain before its
// own parser runs, so the video commands are untouched. Exit codes as anim: 0 ok, 1 check found issues, 2 error.
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { buildDeck, type DeckBuild } from "./build.ts";
import { checkDeck } from "./check.ts";
import { serveDeck } from "./serve.ts";

export const DECK_HELP = `anim deck: build a live deck from deck.yaml

Usage:
  anim deck build <deck.yaml> [--out <dir>]
  anim deck serve <deck.yaml> [--port N] [--no-watch]
  anim deck check <deck.yaml> [--out <dir>] [--slide <id>]

Commands:
  build   deck.yaml + scenes -> one static folder: index.html, bundle.js, fonts, css, media/.
          Open index.html in Chrome straight from the folder (file://); nothing is fetched at run time.
          Prints the folder. An existing folder is replaced only when it is empty or an earlier deck build.
          Video slides: each clip is cut and encoded once (cached in <deck dir>/cache/media); stderr gets one
          line per clip (size, bitrate, length) and a warning for a clip above 150 MB or a hold on a moving picture.
  serve   For editing: builds into <deck dir>/out/deck and serves it on 127.0.0.1 (Range for video seeks).
          A change in the deck folder (out/ and cache/ aside) rebuilds and reloads the open page on the same
          slide; a failed rebuild keeps the last good build and shows the error over it.
          Prints the URL and runs until Ctrl+C. Present from the build folder, not from serve.
  check   Builds the deck into a temporary folder, opens it in Chrome and, at every hold of every slide, writes
          <out>/stills/<NN>-<id>-h<k>.png and audits the frame: text that overflows its box or the stage, text
          below 28 px or rules below 2 px on screen, text on text (the page frame included), fonts not loaded.
          Then <out>/contact.png (the last hold of each slide) and <out>/deck.pdf (one page per slide).
          Prints one line per issue: <slide id> h<k> <kind>: <detail> (h<k> as in the still's name).

Options:
  --out <dir>   build: output folder (default: <deck dir>/out/deck)
                check: output folder (default: <deck dir>/out/check); its earlier stills are removed
  --slide <id>  check: that slide only: its stills are replaced, the other stills, contact.png and deck.pdf
                of an earlier full run are left as they are
  --port N      serve: port on 127.0.0.1 (default: any free port)
  --no-watch    serve: no rebuild and no reload client, only the static server
  -h, --help    show this help

Exit codes: 0 ok, 1 check found issues, 2 error.
`;

class UsageError extends Error {}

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
        slide: { type: "string" },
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
  if (command !== "build" && command !== "serve" && command !== "check") throw new UsageError(`unknown command "${command}"`);
  if (!deck) throw new UsageError(`${command}: missing <deck.yaml>`);
  if (rest.length) throw new UsageError(`unexpected arguments: ${rest.join(" ")}`);
  if (command !== "serve" && (values.port !== undefined || values["no-watch"])) throw new UsageError("--port and --no-watch are for serve");
  if (command === "serve" && values.out !== undefined) throw new UsageError("--out is for build and check (serve builds into <deck dir>/out/deck)");
  if (command !== "check" && values.slide !== undefined) throw new UsageError("--slide is for check");
  let port: number | undefined;
  if (values.port !== undefined) {
    port = /^\d+$/.test(values.port) ? Number(values.port) : NaN;
    if (!(port <= 65535)) throw new UsageError("--port must be an integer from 0 to 65535");
  }
  return {
    help: false as const, command, deck: resolve(deck),
    out: values.out === undefined ? undefined : resolve(values.out), port, watch: !values["no-watch"], slide: values.slide,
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
