// counter(): odometer number roll. Fixed-width digit columns (no tabular-figure dependency), each a
// vertical strip translated by a pure function of the value: lower digits spin, higher digits roll
// over exactly when the lower ones wrap. Label/suffix text goes through ctx.text.th.
import { EASE, channel, gsap, htmlEl, n3, padTo, preroll, tl0, type Part, type Timeline } from "./util.ts";
import type { TextCtx } from "./label.ts";

export interface CounterOpts {
  x: number;
  y: number;
  from: number;
  to: number;
  /** Roll start (sequence time) and length. */
  at: number;
  dur?: number;
  ease?: string;
  /** Font size px (default 96). */
  size?: number;
  /** Thousands separator (default ","; "" = none). */
  sep?: string;
  /** Text after the number (e.g. "+", "ใบ"); Thai goes through ctx.text.th. Pops in when the roll lands. */
  suffix?: string;
  /** Small caption under the number (through ctx.text.th). */
  caption?: string;
  anchor?: "center" | "left" | "right";
  /** Fade/rise in at this time (default: at). */
  enterAt?: number;
  duration?: number;
}

export interface Counter extends Part<HTMLDivElement> {
  /** Adds another roll to `tl`. */
  rollTo(tl: Timeline, at: number, value: number, dur?: number): void;
}

/** Digit position p of value v as a continuous 0..10 reading (odometer carry). */
export function odometerDigit(v: number, p: number): number {
  const unit = 10 ** p;
  const above = Math.floor(v / unit);
  const rest = v - above * unit; // 0..unit
  const carry = p === 0 ? rest : Math.max(0, rest - (unit - 1));
  return (above % 10) + carry;
}

export function counter(ctx: TextCtx, o: CounterOpts): Counter {
  const size = o.size ?? 96;
  const sep = o.sep ?? ",";
  const maxV = Math.max(Math.abs(o.from), Math.abs(o.to));
  const places = Math.max(1, String(Math.floor(maxV)).length);
  const cellH = size * 1.2;
  const digitW = size * 0.62;
  const anchorX = o.anchor === "left" ? 0 : o.anchor === "right" ? -100 : -50;

  // outer = static anchoring transform; inner = what GSAP animates (never parses a CSS transform)
  const el = htmlEl("div", `position:absolute;left:${n3(o.x)}px;top:${n3(o.y)}px;transform:translate(${anchorX}%, -50%);text-align:center`, "k-counter");
  const inner = htmlEl("div", "", "k-counter-body");
  el.append(inner);
  const row = htmlEl("div", `display:flex;align-items:flex-end;justify-content:center;font:700 ${n3(size)}px/1.2 var(--font-display);color:var(--ink)`, "k-counter-row");
  const cols: { strip: HTMLDivElement; col: HTMLDivElement; p: number }[] = [];
  for (let i = 0; i < places; i++) {
    const p = places - 1 - i;
    if (sep && i > 0 && p % 3 === 2) {
      const sepEl = htmlEl("div", `width:${n3(size * 0.28)}px;height:${n3(cellH)}px;line-height:${n3(cellH)}px;text-align:center`, "k-sep");
      sepEl.textContent = sep;
      sepEl.dataset.audit = "clip-ok"; // fixed cell: the glyph overhangs it by design (audit opt-out)
      row.append(sepEl);
    }
    const col = htmlEl("div", `position:relative;width:${n3(digitW)}px;height:${n3(cellH)}px;overflow:hidden`, "k-digit");
    col.dataset.audit = "clip-ok"; // clip window onto the digit strip (audit opt-out)
    const strip = htmlEl("div", "position:absolute;left:0;top:0;width:100%", "k-strip");
    for (let d = 0; d <= 10; d++) {
      const c = htmlEl("div", `height:${n3(cellH)}px;line-height:${n3(cellH)}px;text-align:center`);
      c.textContent = String(d % 10);
      strip.append(c);
    }
    col.append(strip);
    row.append(col);
    cols.push({ strip, col, p });
  }
  let suffixEl: HTMLSpanElement | undefined;
  if (o.suffix) {
    suffixEl = htmlEl("span", `display:inline-block;margin-left:${n3(size * 0.06)}px;font-size:${n3(size * 0.62)}px;line-height:${n3(cellH)}px;color:var(--ink)`, "k-suffix");
    ctx.text.th(suffixEl, o.suffix);
    row.append(suffixEl);
  }
  inner.append(row);
  if (o.caption) {
    const cap = htmlEl("div", "margin-top:2px;font:600 var(--fs-chip)/var(--lh-th) var(--font-body);color:var(--ink-soft)", "k-counter-caption");
    ctx.text.th(cap, o.caption);
    inner.append(cap);
  }

  const write = (v: number) => {
    const val = Math.max(0, v);
    for (const c of cols) {
      const d = odometerDigit(val, c.p);
      c.strip.style.transform = `translateY(${n3(-d * cellH)}px)`;
      // leading zeros stay blank (the column fades in as the value reaches it)
      const need = 10 ** c.p;
      c.col.style.opacity = c.p === 0 ? "1" : n3(Math.min(1, Math.max(0, (val - need + 1) / Math.max(1, need * 0.1))));
    }
    // a separator shows only once the higher column on its left does ("210", never ",210")
    for (const s of row.querySelectorAll<HTMLElement>(".k-sep")) {
      const prev = s.previousElementSibling as HTMLElement | null;
      s.style.opacity = prev?.style.opacity ?? "1";
    }
  };
  const valueCh = channel(o.from, write);

  const tl = tl0();
  const enterAt = o.enterAt ?? o.at;
  gsap.set(inner, { autoAlpha: 0, y: 18 });
  tl.to(inner, { autoAlpha: 1, y: 0, duration: 0.4, ease: EASE.enter }, enterAt);
  const api: Counter = {
    el, tl,
    rollTo(t, at, value, dur = 1.6) {
      t.to(valueCh, { v: value, duration: dur, ease: o.ease ?? EASE.roll }, at);
    },
  };
  const dur = o.dur ?? 1.6;
  api.rollTo(tl, o.at, o.to, dur);
  if (suffixEl) {
    gsap.set(suffixEl, { scale: 0, autoAlpha: 0, transformOrigin: "0% 80%" });
    tl.to(suffixEl, { scale: 1, autoAlpha: 1, duration: 0.35, ease: "back.out(2.6)" }, o.at + dur - 0.05);
  }
  padTo(tl, o.duration ?? 0);
  preroll(tl);
  return api;
}
