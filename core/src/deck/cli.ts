// `anim deck …`: the live deck commands. core/src/cli/anim.ts hands everything after "deck" to deckMain before its
// own parser runs, so the video commands are untouched. Exit codes as anim: 0 ok, 1 check found issues, 2 error.
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { buildDeck } from "./build.ts";

export const DECK_HELP = `anim deck: build a live deck from deck.yaml

Usage:
  anim deck build <deck.yaml> [--out <dir>]

Commands:
  build   deck.yaml + scenes -> one static folder: index.html, bundle.js, fonts, css, media/.
          Open index.html in Chrome straight from the folder (file://); nothing is fetched at run time.
          Prints the folder. An existing folder is replaced only when it is empty or an earlier deck build.

Options:
  --out <dir>   output folder (default: <deck dir>/out/deck)
  -h, --help    show this help

Exit codes: 0 ok, 1 check found issues, 2 error.
`;

/** Named in the anim help; they arrive with their own tasks. */
const LATER = ["serve", "check"];

class UsageError extends Error {}

function parse(argv: string[]) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: { out: { type: "string" }, help: { type: "boolean", short: "h" } },
    });
  } catch (e) {
    throw new UsageError(e instanceof Error ? e.message : String(e));
  }
  const { values, positionals } = parsed;
  if (values.help) return { help: true as const };
  const [command, deck, ...rest] = positionals;
  if (!command) throw new UsageError("missing command");
  if (LATER.includes(command)) return { help: false as const, command, later: true as const };
  if (command !== "build") throw new UsageError(`unknown command "${command}"`);
  if (!deck) throw new UsageError(`${command}: missing <deck.yaml>`);
  if (rest.length) throw new UsageError(`unexpected arguments: ${rest.join(" ")}`);
  return { help: false as const, command, later: false as const, deck: resolve(deck), out: values.out === undefined ? undefined : resolve(values.out) };
}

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
    const b = await buildDeck(args.deck, args.out);
    const appendix = b.slides.filter((s) => s.appendix).length;
    console.error(`anim deck build: ${b.slides.length - appendix} slides + ${appendix} in the appendix -> ${b.indexHtml}`);
    process.stdout.write(`${b.dir}\n`);
    return 0;
  } catch (e) {
    console.error(`anim deck ${args.command}: ${e instanceof Error ? e.message : String(e)}`);
    return 2;
  }
}
