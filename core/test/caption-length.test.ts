import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadVideoSpec } from "../src/spec/load.ts";
import { captionMaxGraphemes, captionChunkOpts } from "../src/cli/anim.ts";
import { DEFAULT_MAX_GRAPHEMES } from "../src/captions/chunk.ts";

function spec(captions: string): string {
  const dir = mkdtempSync(join(tmpdir(), "caplen-"));
  mkdirSync(join(dir, "sequences"));
  writeFileSync(join(dir, "sequences", "s.ts"), "export function mount() {}");
  writeFileSync(join(dir, "video.yaml"), `meta:
  title: t
  aspect: "9:16"
  fps: 30
  lang: th
  voice: { provider: fake, model: m, voice: v }
${captions}
sequences:
  - id: s
    world: sequences/s.ts
    beats:
      - { id: b, source: x, narration: "ทดสอบ" }
`);
  return join(dir, "video.yaml");
}

test("meta.captions.maxGraphemes sets the caption chunk length", async () => {
  const l = await loadVideoSpec(spec("  captions: { maxGraphemes: 30 }"));
  expect(captionMaxGraphemes(l.spec.meta)).toBe(30);
});

test("without meta.captions the default chunk length is used", async () => {
  const l = await loadVideoSpec(spec(""));
  expect(captionMaxGraphemes(l.spec.meta)).toBe(DEFAULT_MAX_GRAPHEMES);
});

test("meta.captions.maxGraphemes must be an integer in 12..80", async () => {
  for (const bad of ["5", "100", "30.5", '"30"']) {
    await expect(loadVideoSpec(spec(`  captions: { maxGraphemes: ${bad} }`))).rejects.toThrow(/maxGraphemes/);
  }
  await expect(loadVideoSpec(spec("  captions: { maxLines: 2 }"))).rejects.toThrow(/captions/);
});

test("an empty `captions:` (YAML null) is the same as no meta.captions", async () => {
  const l = await loadVideoSpec(spec("  captions:"));
  expect(captionMaxGraphemes(l.spec.meta)).toBe(DEFAULT_MAX_GRAPHEMES);
});

test("meta.captions that is not a mapping is rejected with a clear message (never `unknown key \"undefined\"`)", async () => {
  for (const bad of ["30", '"x"', "[30]", "true"]) {
    const err = await loadVideoSpec(spec(`  captions: ${bad}`)).then(() => undefined, (e: Error) => e.message);
    expect({ bad, err }).toEqual({ bad, err: expect.stringMatching(/meta\.captions must be a mapping/) });
    expect(err).not.toContain("undefined");
  }
});

test("meta.captions.breakAt: \"phrase\" is accepted and reaches the chunker options; absent or null means off", async () => {
  const on = await loadVideoSpec(spec('  captions: { maxGraphemes: 14, breakAt: phrase }'));
  expect(on.spec.meta.captions?.breakAt).toBe("phrase");
  expect(captionChunkOpts(on.spec.meta)).toEqual({ maxGraphemes: 14, breakAt: "phrase" });
  const nul = await loadVideoSpec(spec("  captions: { maxGraphemes: 14, breakAt: }"));
  expect(nul.spec.meta.captions && "breakAt" in nul.spec.meta.captions).toBe(false);
  expect(captionChunkOpts(nul.spec.meta)).toEqual({ maxGraphemes: 14 });
  expect(captionChunkOpts((await loadVideoSpec(spec(""))).spec.meta)).toEqual({ maxGraphemes: DEFAULT_MAX_GRAPHEMES });
});

test("meta.captions.breakAt accepts only \"phrase\"", async () => {
  for (const bad of ["word", "Phrase", "true", "1", "[phrase]", '""']) {
    const err = await loadVideoSpec(spec(`  captions: { breakAt: ${bad} }`)).then(() => undefined, (e: Error) => e.message);
    expect({ bad, err }).toEqual({ bad, err: expect.stringMatching(/meta\.captions\.breakAt must be "phrase"/) });
  }
});
