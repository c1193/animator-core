// `anim deck …`: the live deck commands. core/src/cli/anim.ts hands everything after "deck" to deckMain before its
// own parser runs, so the video commands are untouched. Exit codes as anim: 0 ok, 1 check found issues, 2 error.
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { buildDeck, type DeckBuild } from "./build.ts";
import { serveDeck } from "./serve.ts";

export const DECK_HELP = `anim deck: build a live deck from deck.yaml

Usage:
  anim deck build <deck.yaml> [--out <dir>]
  anim deck serve <deck.yaml> [--port N] [--no-watch]

Commands:
  build   deck.yaml + scenes -> one static folder: index.html, bundle.js, fonts, css, media/.
          Open index.html in Chrome straight from the folder (file://); nothing is fetched at run time.
          Prints the folder. An existing folder is replaced only when it is empty or an earlier deck build.
  serve   For editing: builds into <deck dir>/out/deck and serves it on 127.0.0.1 (Range for video seeks).
          A change in the deck folder (out/ and cache/ aside) rebuilds and reloads the open page on the same
          slide; a failed rebuild keeps the last good build and shows the error over it.
          Prints the URL and runs until Ctrl+C. Present from the build folder, not from serve.

Options:
  --out <dir>   build: output folder (default: <deck dir>/out/deck)
  --port N      serve: port on 127.0.0.1 (default: any free port)
  --no-watch    serve: no rebuild and no reload client, only the static server
  -h, --help    show this help

Exit codes: 0 ok, 1 check found issues, 2 error.
`;

/** Named in the anim help; they arrive with their own tasks. */
const LATER = ["check"];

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
  if (LATER.includes(command)) return { help: false as const, command, later: true as const };
  if (command !== "build" && command !== "serve") throw new UsageError(`unknown command "${command}"`);
  if (!deck) throw new UsageError(`${command}: missing <deck.yaml>`);
  if (rest.length) throw new UsageError(`unexpected arguments: ${rest.join(" ")}`);
  if (command === "build" && (values.port !== undefined || values["no-watch"])) throw new UsageError("--port and --no-watch are for serve");
  if (command === "serve" && values.out !== undefined) throw new UsageError("--out is for build (serve builds into <deck dir>/out/deck)");
  let port: number | undefined;
  if (values.port !== undefined) {
    port = /^\d+$/.test(values.port) ? Number(values.port) : NaN;
    if (!(port <= 65535)) throw new UsageError("--port must be an integer from 0 to 65535");
  }
  return {
    help: false as const, command, later: false as const, deck: resolve(deck),
    out: values.out === undefined ? undefined : resolve(values.out), port, watch: !values["no-watch"],
  };
}

const summary = (b: DeckBuild) => {
  const appendix = b.slides.filter((s) => s.appendix).length;
  return `${b.slides.length - appendix} slides + ${appendix} in the appendix -> ${b.indexHtml}`;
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
  if (args.later) {
    console.error(`anim deck ${args.command}: not available yet`);
    return 2;
  }
  try {
    if (args.command === "serve") {
      const s = await serveDeck(args.deck, {
        port: args.port,
        watch: args.watch,
        onBuild: (r) =>
          console.error(r instanceof Error
            ? `anim deck serve: rebuild failed, still serving the last good build:\n${r.message}`
            : `anim deck serve: ${summary(r)}`),
      });
      process.stdout.write(`${s.server.url}\n`);
      await interrupted();
      await s.stop();
      return 0;
    }
    const b = await buildDeck(args.deck, args.out);
    console.error(`anim deck build: ${summary(b)}`);
    process.stdout.write(`${b.dir}\n`);
    return 0;
  } catch (e) {
    console.error(`anim deck ${args.command}: ${e instanceof Error ? e.message : String(e)}`);
    return 2;
  }
}
