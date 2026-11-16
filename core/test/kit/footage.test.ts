// footage(): route-B footage drawn by a tweened setter (spec P1 item 7). happy-dom has no 2D canvas, so the context
// is a recorder; the real draw is covered end to end by test/media-e2e.test.ts.
import { test, expect, beforeEach, afterEach } from "bun:test";
import { gsap } from "gsap";
import { footage, frameAt, place, tl0 } from "../../src/kit/index.ts";
import type { MediaHandle } from "../../src/runtime/index.ts";

type Draw = { img: HTMLImageElement; args: number[] };
let draws: Draw[];
const realGetContext = HTMLCanvasElement.prototype.getContext;
beforeEach(() => {
  draws = [];
  const g = {
    clearRect() {},
    drawImage(img: HTMLImageElement, ...args: number[]) { draws.push({ img, args }); },
  };
  (HTMLCanvasElement.prototype as unknown as { getContext: () => unknown }).getContext = () => g;
});
afterEach(() => {
  HTMLCanvasElement.prototype.getContext = realGetContext;
});

/** A decoded clip of `n` frames; each image carries its index in data-k. */
function clip(n: number, fps = 30, w = 640, h = 360): MediaHandle {
  const frames = Array.from({ length: n }, (_, k) => {
    const img = document.createElement("img");
    img.dataset.k = String(k);
    return img;
  });
  return { kind: "video", frames, fps, duration: n / fps, w, h };
}
function still(w = 800, h = 600): MediaHandle {
  const image = document.createElement("img");
  image.dataset.k = "still";
  return { kind: "still", image, w, h };
}
const shown = () => draws.at(-1)!.img.dataset.k;

test("frameAt: just under a frame boundary (GSAP rounds times to ~1e-7 s) is still that frame, for every k", () => {
  const fps = 30;
  const n = 60;
  const at = 7 / fps + 0.0123; // a non-round start
  for (let k = 0; k < n; k++) {
    expect(frameAt(at + k / fps - 5e-8 - at, fps, n)).toBe(k);
    expect(frameAt(at + k / fps + 5e-8 - at, fps, n)).toBe(k);
    expect(frameAt(at + (k + 1) / fps - 1e-4 - at, fps, n)).toBe(k); // the epsilon is far below a frame
  }
  expect(frameAt(-1, fps, n)).toBe(0);
  expect(frameAt(99, fps, n)).toBe(n - 1);
});

test("footage: every output frame shows the right clip frame through a nested sequence timeline; first before `at`, last after", () => {
  const fps = 30;
  const n = 60;
  const seqStart = 1.0;
  const duration = 3.0;
  const at = 7 / fps;
  const ctx = { duration, media: { clip: clip(n) } };
  const main = gsap.timeline({ paused: true });
  main.to({}, { duration }, 0);
  const part = footage(ctx, "clip", { at, w: 1920, h: 1080 });
  place(main, part, 0);
  expect(part.el.tagName).toBe("CANVAS");
  expect(shown()).toBe("0"); // drawn at creation: a renderer that never reaches `at` still sees frame 0

  // like compose.ts: the sequence timeline nested in a master at its start
  const master = gsap.timeline({ paused: true });
  main.paused(false);
  master.add(main, seqStart);
  const expected = (i: number) => String(Math.min(n - 1, Math.max(0, i - Math.round((seqStart + at) * fps))));
  const total = Math.round((seqStart + duration) * fps);
  const wrong: string[] = [];
  // forwards, events suppressed (HF render), then a scrambled order (parallel workers, check stills)
  for (let i = Math.round(seqStart * fps); i < total; i++) {
    master.totalTime(i / fps, true);
    if (shown() !== expected(i)) wrong.push(`${i}:${shown()}!=${expected(i)}`);
  }
  for (let j = 0; j < 90; j++) {
    const i = Math.round(seqStart * fps) + ((j * 37) % 90);
    master.totalTime(i / fps, false);
    if (shown() !== expected(i)) wrong.push(`s${i}:${shown()}!=${expected(i)}`);
  }
  expect(wrong).toEqual([]);
});

test("footage: cover crops the source centre, contain letterboxes; the canvas is the box", () => {
  const ctx = { duration: 2, media: { clip: clip(4) } };
  const cover = footage(ctx, "clip", { at: 0, w: 1080, h: 1920 });
  expect([cover.el.width, cover.el.height]).toEqual([1080, 1920]);
  expect(cover.el.style.width).toBe("1080px");
  expect(cover.el.style.position).toBe("absolute");
  // 640x360 into 1080x1920: scale 1920/360, so 202.5 source px of width show, centred
  expect(draws.at(-1)!.args).toEqual([218.75, 0, 202.5, 360, 0, 0, 1080, 1920]);
  footage(ctx, "clip", { at: 0, w: 1080, h: 1920, fit: "contain", x: 40, y: 50 });
  expect(draws.at(-1)!.args).toEqual([0, 0, 640, 360, 0, 656.25, 1080, 607.5]);
  const placed = footage(ctx, "clip", { at: 0, w: 300, h: 200, x: 40, y: 50 });
  expect([placed.el.style.left, placed.el.style.top]).toEqual(["40px", "50px"]);
});

test("footage: offset starts the clip later; a clip longer than the sequence is clamped to ctx.duration (no duration mismatch)", () => {
  const fps = 30;
  const ctx = { duration: 1.0, media: { clip: clip(60) } };
  const main = tl0();
  main.to({}, { duration: 1.0 }, 0);
  const part = footage(ctx, "clip", { at: 0.5, w: 640, h: 360, offset: 10 / fps });
  expect(shown()).toBe("10");
  place(main, part, 0);
  expect(main.duration()).toBeCloseTo(1.0, 9);
  main.totalTime(0.5 + 5 / fps, true);
  expect(shown()).toBe("15");
  main.totalTime(0.2, true);
  expect(shown()).toBe("10");
  main.totalTime(1.0, true);
  expect(shown()).toBe("25");
});

test("footage: a still draws once, fitted; its timeline is empty (Ken Burns is the caller's tween)", () => {
  const ctx = { duration: 2, media: { photo: still(800, 600) } };
  const part = footage(ctx, "photo", { at: 0.4, w: 400, h: 400 });
  expect(shown()).toBe("still");
  expect(draws.at(-1)!.args).toEqual([100, 0, 600, 600, 0, 0, 400, 400]);
  expect(part.tl.duration()).toBe(0);
});

test("footage: an unknown id or a negative `at` throws, naming what is declared", () => {
  const ctx = { duration: 2, media: { clip: clip(4), photo: still() } };
  expect(() => footage(ctx, "nope", { at: 0, w: 10, h: 10 })).toThrow(/no media "nope".*clip, photo/);
  expect(() => footage({ duration: 2, media: {} }, "nope", { at: 0, w: 10, h: 10 })).toThrow(/declared: none/);
  expect(() => footage(ctx, "clip", { at: -0.1, w: 10, h: 10 })).toThrow(/at must be >= 0/);
});
