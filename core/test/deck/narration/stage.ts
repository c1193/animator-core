// The narrated fixture (core/test/fixtures/deck/narrated), staged for a test: its committed files copied into a new
// temporary folder, with the video slide's clip written beside them. Tests and CLI runs work on that copy, never on
// the fixture in place, so nothing they write (the clip, narration audio, out/, cache/) lands in the repo.
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { makeNumberedClip } from "../helpers-video.ts";

/** The fixture folder itself. */
export const NARRATED = resolve(import.meta.dir, "../../fixtures/deck/narrated");
/** The length of the fixture's clip, in seconds (30 fps): its marks are at 0, 1 and 3.5 s. */
export const CLIP_SECONDS = 6;
/** What a run may have left in the fixture folder (all ignored by git): never copied. */
const LEFT_BEHIND = new Set(["clip.mp4", "narration", "out", "cache"]);

export interface Staged {
  /** the temporary folder */
  dir: string;
  /** its deck.yaml */
  deck: string;
  /** removes the folder */
  dispose(): void;
}

/** A fresh copy of the narrated fixture with its clip, in a new temporary folder. */
export async function stageNarrated(): Promise<Staged> {
  const dir = mkdtempSync(join(tmpdir(), "deck-narrated-"));
  try {
    cpSync(NARRATED, dir, { recursive: true, filter: (src) => src === NARRATED || !LEFT_BEHIND.has(basename(src)) });
    await makeNumberedClip(join(dir, "clip.mp4"), { seconds: CLIP_SECONDS });
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    throw e;
  }
  return { dir, deck: join(dir, "deck.yaml"), dispose: () => rmSync(dir, { recursive: true, force: true }) };
}
