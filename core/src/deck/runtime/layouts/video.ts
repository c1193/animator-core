// Layout `video` (spec §8.3): a recorded clip that the <video> element plays and that is the slide's clock (the
// driver of videoPart). The slide timeline is as long as the clip up to its last frame's centre, where the last hold
// is, and holds only the callouts: one kit spotlight over the clip and the caption sheets, both pure functions of
// timeline time (one clock channel). Holds, spots, captions and rates come from `marks` (compileMarks).
// `frame`: plain = the clip on a paper sheet (GEOMETRY.video.frame px of paper and outline), fitted into ctx.content
// and centred in it; browser = in the kit's browserFrame, with `url` in its bar; bleed = across the whole stage,
// letterboxed if it is not 16:9 (the loader turns the page frame off for it). With captions, plain and browser keep
// GEOMETRY.video.note px under the clip for them; a caption is a sheet like a figure's spot label, one line at
// --fs-deck-body, centred under the clip (bleed: over the clip, GEOMETRY.video.bottom px above the stage's bottom).
// Class names: .deck-video-note / .deck-video-line, never .caption (the video path's caption plate, which the frame
// audit checks as one). data-x/y/w/h on .deck-video: the clip's stage box.
import { BROWSER_FRAME, browserFrame } from "../../../kit/browser-frame.ts";
import { spotlight } from "../../../kit/spotlight.ts";
import { channel, clamp, htmlEl, n3, preroll, tl0, type Box } from "../../../kit/util.ts";
import { GEOMETRY } from "../motion.ts";
import type { Mark, SlideCtx, SlideModule, VideoRef } from "../types.ts";
import { compileMarks, videoPart } from "../video.ts";
import { layoutBox, plate, stageBox, textEl } from "./shared.ts";

interface VideoParams { video: VideoRef; marks: Mark[]; frame?: "plain" | "browser" | "bleed"; url?: string }

/** A caption sheet: fades in over `in`, out over `out` (timeline seconds). */
interface Line { el: HTMLElement; in: [number, number]; out?: [number, number] }

/** 0 before a, 1 from b, linear between (a step at a when the span is empty). */
const ramp = (s: [number, number], t: number) => (s[1] > s[0] ? clamp((t - s[0]) / (s[1] - s[0])) : t >= s[0] ? 1 : 0);

export const video: SlideModule = {
  mount(root, ctx) {
    const p = ctx.params as unknown as VideoParams;   // shape checked by the loader (spec.ts); video and marks by the build
    const ref = p.video;
    const frame = p.frame ?? "plain";
    const G = GEOMETRY.video;
    const bleed = frame === "bleed";
    const lctx: SlideCtx = bleed ? { ...ctx, content: { x: 0, y: 0, w: ctx.size.w, h: ctx.size.h } } : ctx;
    const c = lctx.content;
    const box = layoutBox(root, lctx, "video");
    box.classList.add(`is-${frame}`);
    const noted = p.marks.some((m) => typeof m.caption === "string");
    const room = noted && !bleed ? G.note : 0;

    // `screen` holds the clip and the spotlight; `shown` is the clip's box and `outer` what frames it (layout px)
    let screen: HTMLElement;
    let shown: Box;
    let outer: Box;
    if (frame === "browser") {
      const f = browserFrame({ x: 0, y: 0, w: c.w, h: c.h - room, url: p.url, aspect: ref.w / ref.h }, ctx);
      box.append(f.el);
      screen = f.screen;
      shown = f.screenBox;
      const B = BROWSER_FRAME;
      outer = { x: shown.x - B.outline, y: shown.y - B.outline - B.bar, w: shown.w + 2 * B.outline, h: shown.h + 2 * B.outline + B.bar };
    } else if (frame === "plain") {
      const F = G.frame;
      const s = Math.min((c.w - 2 * F) / ref.w, (c.h - room - 2 * F) / ref.h);
      const w = ref.w * s;
      const h = ref.h * s;
      shown = { x: (c.w - w) / 2, y: (c.h - room - h) / 2, w, h };
      outer = { x: shown.x - F, y: shown.y - F, w: w + 2 * F, h: h + 2 * F };
      const sheet = plate("l-video-plate");
      sheet.style.cssText = `left:${n3(outer.x)}px;top:${n3(outer.y)}px;width:${n3(outer.w)}px;height:${n3(outer.h)}px`;
      screen = htmlEl("div", `width:${n3(w)}px;height:${n3(h)}px`, "l-video-screen");
      sheet.append(screen);
      box.append(sheet);
    } else {
      const s = Math.min(c.w / ref.w, c.h / ref.h);
      const w = ref.w * s;
      const h = ref.h * s;
      shown = { x: (c.w - w) / 2, y: (c.h - h) / 2, w, h };
      outer = shown;
      screen = htmlEl("div", `left:${n3(shown.x)}px;top:${n3(shown.y)}px;width:${n3(w)}px;height:${n3(h)}px`, "l-video-screen");
      box.append(screen);
    }

    const part = videoPart(ref, { x: 0, y: 0, w: shown.w, h: shown.h });
    stageBox(part.el, lctx, shown);
    screen.append(part.el);
    // a slide mounted on the stage loads its clip now (the next slide preloads); a probe mount never loads it
    if (root.isConnected) part.preload();

    const marks = compileMarks(p.marks, ref, { x: 0, y: 0, w: shown.w, h: shown.h });
    const light = marks.spots.length
      ? spotlight({ w: shown.w, h: shown.h }, marks.spots, { color: "--deck-accent", pad: G.pad, move: marks.move })
      : null;
    if (light) screen.append(light.el);

    const lines: Line[] = [];
    if (noted) {
      const note = htmlEl("div", bleed
        ? `left:${n3(ctx.safe.left)}px;width:${n3(c.w - ctx.safe.left - ctx.safe.right)}px;bottom:${n3(G.bottom)}px;height:${n3(G.note - G.gap)}px`
        : `left:${n3(outer.x)}px;width:${n3(outer.w)}px;top:${n3(outer.y + outer.h + G.gap)}px;height:${n3(G.note - G.gap)}px`,
      "deck-video-note");
      box.append(note);
      // a new caption replaces the one on screen: that one fades out in the first half of the change, the new one in
      // in the second (the whole change when nothing is on screen)
      let prev: Line | null = null;
      for (const cap of marks.captions) {
        const half = cap.at + cap.dur / 2;
        if (cap.text === null) {
          if (prev) prev.out = [cap.at, cap.at + cap.dur];
          prev = null;
          continue;
        }
        const line: Line = { el: textEl(ctx, "div", "deck-video-line", cap.text), in: prev ? [half, cap.at + cap.dur] : [cap.at, cap.at + cap.dur] };
        if (prev) prev.out = [cap.at, half];
        note.append(line.el);
        lines.push(line);
        prev = line;
      }
    }

    const tl = tl0();
    const clock = channel(0, (t) => {
      light?.tl.time(Math.min(t, light.tl.duration()));
      for (const l of lines) {
        const o = ramp(l.in, t) * (l.out ? 1 - ramp(l.out, t) : 1);
        l.el.style.opacity = n3(o);
        // inherit, not visible: a slide that is not the current one is hidden as a whole
        l.el.style.visibility = o > 0 ? "inherit" : "hidden";
      }
    });
    tl.fromTo(clock, { v: 0 }, { v: marks.end, duration: marks.end, ease: "none", immediateRender: false }, 0);
    preroll(tl);
    return {
      tl,
      holds: marks.holds,
      driver: part.driver(tl, marks.spans),
      enter: () => part.activate(),
      leave: () => part.deactivate(),
      dispose: () => part.dispose(),
    };
  },
};
