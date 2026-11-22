// Layout `timeline`: phases in time order, with optional milestones.
// Phases with from/to (the loader then requires `total` and from/to on every phase): a chart on one sheet of paper.
// The phase names (with an optional icon) are a column on the left; right of it, the track is a scale of `total`
// units: a ruler with tick labels (`unit` then a 1-based number: W1, W4, …; the step is the smallest of 1, 2, 3, 4,
// 5, 6, 8 × 10^k that keeps the labels to GEOMETRY.timeline.ticks), then one row per phase with its bar from `from`
// to `to` and its note beside the bar, on the side with more room. A milestone is a flag at `at`: a pill with its
// name on a pole that runs down through the rows. Flags that would cover each other are set on tiers (measured, so
// only where the slide is mounted laid out). timelineTrack() is where the scale lies.
// Phases without from/to: equal cards side by side, GEOMETRY.timeline.gap apart, numbered (they are a sequence) and
// joined by arrows; `total`, if given, is ignored and milestones are pills spread evenly by their order above the
// cards.
// Bars wipe in left to right. `build: each` brings one phase per press and a milestone with the phase that contains
// it (on a shared boundary the earlier phase; outside every phase the one that started last before it; before
// every phase the first); `all` (the default) everything at once. A milestone past the middle is set against its
// right end so it stays inside ctx.content. data-x/data-w on bars, ticks and milestones: stage px.
import { stagger, wipe } from "../../../kit/fx.ts";
import { htmlEl, n3, type Box, type Timeline } from "../../../kit/util.ts";
import { GEOMETRY, MOTION } from "../motion.ts";
import type { Picture, SlideCtx, SlideModule } from "../types.ts";
import { badge, buildSteps, fitSteps, gapArrow, iconEl, layoutBox, plate, riseIn, slots, stageBox, textEl } from "./shared.ts";

interface Phase { label: string; from?: number; to?: number; note?: string; icon?: Picture }
interface Milestone { label: string; at: number }
interface TimelineParams { phases: Phase[]; total?: number; unit?: string; milestones?: Milestone[]; build?: "all" | "each" }
interface Span { from: number; to: number }

const STEPS = [1, 2, 3, 4, 5, 6, 8];
/** The smallest tick step of STEPS × 10^k that keeps the labels (one per step from 0 below `total`) to `max`. */
function tickStep(total: number, max: number): number {
  for (let m = 1; ; m *= 10) for (const s of STEPS) if (Math.ceil(total / (s * m)) <= max) return s * m;
}

/** The phase a point joins (see the header). */
function phaseOf(spans: Span[], at: number): number {
  const inside = spans.findIndex((s) => s.from <= at && at <= s.to);
  if (inside >= 0) return inside;
  let best = -1;
  spans.forEach((s, i) => {
    if (s.from <= at && (best < 0 || s.from > spans[best]!.from)) best = i;
  });
  return Math.max(0, best);
}

/**
 * Where the scale of a scaled timeline lies inside `content` (x from content's left edge, and its width): right of
 * the phase-name column, inside the sheet's padding.
 */
export function timelineTrack(content: Pick<Box, "w">): { x: number; w: number } {
  const { pad, labels } = GEOMETRY.timeline;
  const inner = content.w - 2 * pad;
  const names = Math.round(inner * labels);
  return { x: pad + names, w: inner - names };
}

/** Space between a bar and its note, and between two flags on one tier, px. */
const NOTE_GAP = 16;
/** Minor ticks (one per unit) are drawn on the ruler when they are at least this far apart, px. */
const MINOR_MIN = 12;

/**
 * Stands the flags in `marks`, their row: flags that would cover each other are set on tiers, top to bottom
 * (measured: with no layout there is one tier), the row is made as tall as the tiers, and each flag's pole is given
 * its length (--l-drop: from the flag's top to `below` px under the row, where the pole stands).
 */
function standFlags(marks: HTMLElement, flags: HTMLElement[], below: number): void {
  const tierH = GEOMETRY.timeline.flag;
  const ends: number[] = [];
  const tier = new Map<HTMLElement, number>();
  const byLeft = flags.map((el) => ({ el, left: el.offsetLeft, right: el.offsetLeft + el.offsetWidth })).sort((a, b) => a.left - b.left);
  for (const f of byLeft) {
    if (!(f.right > f.left)) continue;
    let t = ends.findIndex((e) => f.left >= e + NOTE_GAP);
    if (t < 0) t = ends.length;
    ends[t] = f.right;
    tier.set(f.el, t);
  }
  const tiers = Math.max(1, ends.length);
  marks.style.height = `${n3(tiers * tierH)}px`;
  for (const el of flags) {
    const t = tier.get(el) ?? 0;
    el.style.top = `${n3(t * tierH)}px`;
    el.style.setProperty("--l-drop", `${n3((tiers - t) * tierH + below)}px`);
  }
}

/** A milestone flag at `x` px of `width`: its pill, set against its right end past the middle. */
function flag(ctx: SlideCtx, m: Milestone, x: number, width: number, stageX: number): HTMLElement {
  const end = x > width / 2;
  const el = htmlEl("div", end ? `right:${n3(width - x)}px` : `left:${n3(x)}px`, end ? "l-ms is-end" : "l-ms");
  el.dataset.x = n3(stageX);
  el.append(textEl(ctx, "div", "l-ms-label", m.label), htmlEl("div", "", "l-ms-mark"));
  return el;
}

export const timeline: SlideModule = {
  mount(root, ctx) {
    const p = ctx.params as unknown as TimelineParams;   // shape checked by the loader (spec.ts)
    const box = layoutBox(root, ctx, "timeline");
    const W = ctx.content.w;
    const G = GEOMETRY.timeline;
    const total = p.total;
    const scaled = total !== undefined && p.phases.every((ph) => ph.from !== undefined && ph.to !== undefined);
    box.classList.add(scaled ? "is-scaled" : "is-blocks");
    const ms = p.milestones ?? [];
    const groups: Element[][] = p.phases.map(() => []);

    if (!scaled) {
      // ---- equal blocks ------------------------------------------------------------------------------------
      const spans = slots(W, p.phases.length, G.gap);
      const msX = ms.map((_, j) => (W * (j + 1)) / (ms.length + 1));
      const join = msX.map((x) => phaseOf(spans.map((s) => ({ from: s.x, to: s.x + s.w })), x));
      if (ms.length) {
        const marks = htmlEl("div", "", "l-marks");
        const flags = ms.map((m, j) => {
          const el = flag(ctx, m, msX[j]!, W, ctx.content.x + msX[j]!);
          marks.append(el);
          groups[join[j]!]!.push(el);
          return el;
        });
        box.append(marks);
        standFlags(marks, flags, 0);
      }
      const wrap = htmlEl("div", "", "l-blocks");
      wrap.style.setProperty("--l-cols", `repeat(${p.phases.length}, minmax(0, 1fr))`);
      wrap.style.setProperty("--l-gap", `${n3(G.gap)}px`);
      const bars: HTMLElement[] = [];
      p.phases.forEach((ph, i) => {
        const { x, w } = spans[i]!;
        const card = plate("l-block");
        const bar = htmlEl("div", "", "l-phase-bar");
        stageBox(bar, ctx, { x, w });
        const head = htmlEl("div", "", "l-phase-head");
        head.append(textEl(ctx, "div", "l-phase-label", ph.label));
        if (ph.note) head.append(textEl(ctx, "div", "l-phase-note", ph.note));
        card.append(bar, badge(ctx, i + 1, "l-step"));
        // beside the number badge: no wider than the block leaves next to it
        if (ph.icon !== undefined) card.append(iconEl(ph.icon, GEOMETRY.icon.phase, Math.min(GEOMETRY.icon.phase * GEOMETRY.icon.wide, w - G.iconClear)));
        card.append(head);
        wrap.append(card);
        bars.push(bar);
        groups[i]!.unshift(card);
      });
      box.append(wrap);
      const arrows = spans.slice(1).map((s) => gapArrow(wrap, s.x - G.gap, G.step, G.gap));
      return buildSteps(groups, p.build ?? "all", undefined, (tl, i, at) => {
        wipe(tl, bars[i]!, at, { dir: "right", dur: MOTION.enter });
        arrows[i - 1]?.draw(tl, at, MOTION.enter);
      });
    }

    // ---- a scale of `total` units ----------------------------------------------------------------------------
    const T = timelineTrack(ctx.content);
    const px = (u: number) => (T.w * u) / total;
    const sheet = plate("l-sheet");
    sheet.style.setProperty("--l-names", `${n3(T.x - G.pad)}px`);
    box.append(sheet);
    const join = ms.map((m) => phaseOf(p.phases.map((ph) => ({ from: ph.from!, to: ph.to! })), m.at));

    // the chart layer over the track: the flags and their poles, which run down through the rows
    const chart = htmlEl("div", "", "l-chart");
    const flags = ms.map((m, j) => {
      const el = flag(ctx, m, px(m.at), T.w, ctx.content.x + T.x + px(m.at));
      chart.append(el);
      groups[join[j]!]!.push(el);
      return el;
    });
    const marks = htmlEl("div", "", "l-marks");
    if (ms.length) sheet.append(marks);

    const row = htmlEl("div", "", "l-axis-row");
    const axis = htmlEl("div", "", "l-axis");
    if (px(1) >= MINOR_MIN) {
      axis.classList.add("has-minor");
      axis.style.setProperty("--l-unit", `${n3(px(1))}px`);
    }
    row.append(axis);
    const step = tickStep(total, G.ticks);
    const ticks: HTMLElement[] = [];
    for (let k = 0; k * step < total; k++) {
      const x = px(k * step);
      const tick = htmlEl("div", `left:${n3(x)}px`, "l-tick");
      stageBox(tick, ctx, { x: T.x + x });
      // the unit and the number are separate strings: a Thai unit is segmented on its own
      const text = htmlEl("div", "", "l-tick-text");
      if (p.unit) {
        const u = htmlEl("span", "", "l-tick-unit");
        ctx.text.th(u, p.unit);
        text.append(u);
      }
      const n = htmlEl("span", "", "l-tick-num");
      ctx.text.th(n, String(k * step + 1));
      text.append(n);
      tick.append(text);
      row.append(tick);
      ticks.push(tick);
    }
    sheet.append(row);

    const bars: HTMLElement[] = [];
    const wrap = htmlEl("div", "", "l-phases");
    p.phases.forEach((ph, i) => {
      const x = px(ph.from!);
      const w = px(ph.to! - ph.from!);
      const holder = htmlEl("div", "", "l-phase");
      const head = htmlEl("div", "", "l-phase-head");
      if (ph.icon !== undefined) head.append(iconEl(ph.icon, GEOMETRY.icon.phase));
      head.append(textEl(ctx, "div", "l-phase-label", ph.label));
      const track = htmlEl("div", "", "l-track");
      const bar = htmlEl("div", `left:${n3(x)}px;width:${n3(w)}px;height:${n3(G.bar)}px`, "l-phase-bar");
      stageBox(bar, ctx, { x: T.x + x, w });
      track.append(bar);
      if (ph.note) {
        // beside the bar, on the side with more room
        const after = T.w - (x + w) >= x;
        const note = textEl(ctx, "div", after ? "l-phase-note" : "l-phase-note is-end", ph.note);
        note.style.cssText = after ? `left:${n3(x + w + NOTE_GAP)}px` : `right:${n3(T.w - x + NOTE_GAP)}px`;
        track.append(note);
      }
      holder.append(head, track);
      wrap.append(holder);
      bars.push(bar);
      groups[i]!.unshift(holder);
    });
    sheet.append(wrap, chart);
    if (ms.length) standFlags(marks, flags, G.ruler);
    // more rows than the sheet holds at full size (seven or eight phases): lower rows (styles.css)
    fitSteps(box, ["is-compact"]);

    const lead = (tl: Timeline) => {
      riseIn(tl, sheet, 0);
      wipe(tl, axis, 0, { dir: "right", dur: MOTION.enter });
      stagger(tl, ticks, 0, { kind: "rise", each: MOTION.stagger });
    };
    return buildSteps(groups, p.build ?? "all", lead, (tl, i, at) => {
      wipe(tl, bars[i]!, at, { dir: "right", dur: MOTION.enter });
    });
  },
};
