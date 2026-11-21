// Layout `timeline`: phases in time order, with optional milestones.
// Phases with from/to (the loader then requires `total` and from/to on every phase): a scale of `total` units
// across ctx.content. An axis with tick labels (`unit` then a 1-based number: W1, W4, …; the step is the smallest of
// 1, 2, 3, 4, 5, 6, 8 × 10^k that keeps the labels to GEOMETRY.timeline.ticks), then one row per phase, its label
// (and note) over a bar from `from` to `to`. Milestones are diamonds on the axis at `at`, their label above.
// Phases without from/to: equal blocks side by side, GEOMETRY.timeline.gap apart, joined by arrows; `total`, if
// given, is ignored and milestones are spread evenly by their order.
// Bars wipe in left to right. `build: each` brings one phase per press and a milestone with the phase that contains
// it (on a shared boundary the earlier phase; outside every phase the one that started last before it; before
// every phase the first); `all` (the default) everything at once. A label or milestone past the middle is set
// against its right end so it stays inside ctx.content. data-x/data-w on bars, ticks and milestones: stage px.
import { stagger, wipe } from "../../../kit/fx.ts";
import { htmlEl, n3, type Timeline } from "../../../kit/util.ts";
import { GEOMETRY, MOTION } from "../motion.ts";
import type { SlideModule } from "../types.ts";
import { buildSteps, gapArrow, layoutBox, slots, stageBox, textEl } from "./shared.ts";

interface Phase { label: string; from?: number; to?: number; note?: string }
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

export const timeline: SlideModule = {
  mount(root, ctx) {
    const p = ctx.params as unknown as TimelineParams;   // shape checked by the loader (spec.ts)
    const box = layoutBox(root, ctx, "timeline");
    const W = ctx.content.w;
    const { bar: barH, gap } = GEOMETRY.timeline;
    const total = p.total;
    const scaled = total !== undefined && p.phases.every((ph) => ph.from !== undefined && ph.to !== undefined);
    box.classList.add(scaled ? "is-scaled" : "is-blocks");
    // where each phase is drawn and where each milestone sits, in ctx.content px
    const spans: { x: number; w: number }[] = scaled
      ? p.phases.map((ph) => ({ x: (W * ph.from!) / total, w: (W * (ph.to! - ph.from!)) / total }))
      : slots(W, p.phases.length, gap);
    const ms = p.milestones ?? [];
    const msX = ms.map((m, j) => (scaled ? (W * m.at) / total : (W * (j + 1)) / (ms.length + 1)));
    // the phase each milestone joins: on the scale in its units, between blocks in px
    const join = scaled
      ? ms.map((m) => phaseOf(p.phases.map((ph) => ({ from: ph.from!, to: ph.to! })), m.at))
      : msX.map((x) => phaseOf(spans.map((s) => ({ from: s.x, to: s.x + s.w })), x));

    const groups: Element[][] = p.phases.map(() => []);
    if (ms.length) {
      const marks = htmlEl("div", "", "l-marks");
      ms.forEach((m, j) => {
        const x = msX[j]!;
        const end = x > W / 2;
        const el = htmlEl("div", end ? `right:${n3(W - x)}px` : `left:${n3(x)}px`, end ? "l-ms is-end" : "l-ms");
        stageBox(el, ctx, { x });
        el.append(textEl(ctx, "div", "l-ms-label", m.label), htmlEl("div", "", "l-ms-mark"));
        marks.append(el);
        groups[join[j]!]!.push(el);
      });
      box.append(marks);
    }

    let lead: ((tl: Timeline) => void) | undefined;
    if (scaled) {
      const row = htmlEl("div", "", "l-axis-row");
      const axis = htmlEl("div", "", "l-axis");
      row.append(axis);
      const step = tickStep(total, GEOMETRY.timeline.ticks);
      const ticks: HTMLElement[] = [];
      for (let k = 0; k * step < total; k++) {
        const x = (W * k * step) / total;
        const tick = htmlEl("div", `left:${n3(x)}px`, "l-tick");
        stageBox(tick, ctx, { x });
        // the unit and the number are separate strings: a Thai unit is segmented on its own
        if (p.unit) {
          const u = htmlEl("span", "", "l-tick-unit");
          ctx.text.th(u, p.unit);
          tick.append(u);
        }
        const n = htmlEl("span", "", "l-tick-num");
        ctx.text.th(n, String(k * step + 1));
        tick.append(n);
        row.append(tick);
        ticks.push(tick);
      }
      box.append(row);
      lead = (tl) => {
        wipe(tl, axis, 0, { dir: "right", dur: MOTION.enter });
        stagger(tl, ticks, 0, { kind: "rise", each: MOTION.stagger });
      };
    }

    const phaseHead = (ph: Phase, style = "", cls = "l-phase-head") => {
      const el = htmlEl("div", style, cls);
      el.append(textEl(ctx, "div", "l-phase-label", ph.label));
      if (ph.note) el.append(textEl(ctx, "div", "l-phase-note", ph.note));
      return el;
    };
    const bars: HTMLElement[] = [];
    const wrap = htmlEl("div", "", scaled ? "l-phases" : "l-blocks");
    p.phases.forEach((ph, i) => {
      const { x, w } = spans[i]!;
      const end = scaled && x > W / 2;
      const bar = htmlEl("div", `${scaled ? `margin-left:${n3(x)}px;` : ""}width:${n3(w)}px;height:${n3(barH)}px`, "l-phase-bar");
      stageBox(bar, ctx, { x, w });
      const head = scaled
        ? phaseHead(ph, end ? `margin-right:${n3(W - x - w)}px` : `margin-left:${n3(x)}px`, end ? "l-phase-head is-end" : "l-phase-head")
        : phaseHead(ph);
      const holder = htmlEl("div", scaled ? "" : `width:${n3(w)}px${i ? `;margin-left:${n3(gap)}px` : ""}`, scaled ? "l-phase" : "l-block");
      // scaled: label over the bar; blocks: the bar on top, the arrows run along it
      holder.append(...(scaled ? [head, bar] : [bar, head]));
      wrap.append(holder);
      bars.push(bar);
      groups[i]!.unshift(head);
    });
    box.append(wrap);
    const arrows = scaled ? [] : spans.slice(1).map((s) => gapArrow(wrap, s.x - gap, barH / 2, gap));

    return buildSteps(groups, p.build ?? "all", lead, (tl, i, at) => {
      wipe(tl, bars[i]!, at, { dir: "right", dur: MOTION.enter });
      arrows[i - 1]?.draw(tl, at, MOTION.enter);
    });
  },
};
