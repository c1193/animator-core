// card() / panel() / statusChip(): UI mockup tiles for showing software screens. Fixed row heights,
// so every box (for connectors) is known without measuring. Text goes through ctx.text.th.
import { artLayers } from "./art.ts";
import type { TextCtx, Tone } from "./label.ts";
import { BEAT, EASE, gsap, htmlEl, mixVar, n3, padTo, preroll, svgEl, tl0, type Box, type Part, type Timeline } from "./util.ts";

const SHADOW = "color-mix(in srgb, var(--ink) 15%, transparent)";

/** An inline SVG icon (Iconify markup) at `size` px, recoloured to one token (UI icons are monochrome). */
export function icon(markup: string, size: number, color = "--ink"): SVGSVGElement {
  const s = svgEl("svg", { width: size, height: size, viewBox: `${-size / 2} ${-size} ${size} ${size}` });
  s.style.cssText = `position:relative;display:block;flex:none;overflow:visible;color:var(${color})`;
  const l = artLayers(markup, size, 0);
  // Iconify UI icons paint with currentColor; force any literal fills to the token too
  for (const e of l.art.querySelectorAll("path,rect,circle,ellipse,polygon")) {
    if (e.getAttribute("fill") !== "none") (e as SVGElement).style.fill = `var(${color})`;
  }
  s.append(l.art);
  return s;
}

/** Status chip: dot + short text on a tinted pill. Tone carries meaning (ok/warn/bad) and nothing else does. */
export function statusChip(ctx: TextCtx, text: string, tone: Tone = "ok"): HTMLSpanElement {
  const tint = tone === "paper" ? "var(--paper-shade)" : mixVar(`--${tone}`, "--paper", 0.72);
  const edge = tone === "paper" ? "color-mix(in srgb, var(--ink) 25%, transparent)" : `var(--${tone})`;
  const c = htmlEl("span", `display:inline-flex;align-items:center;gap:8px;padding:0 14px 0 10px;border-radius:var(--radius-chip);background:${tint};`
    + `border:var(--line-thin) solid ${edge};font:600 var(--fs-chip)/var(--lh-th) var(--font-body);color:var(--ink);white-space:nowrap`, "k-chip");
  const dot = htmlEl("span", `display:inline-block;width:12px;height:12px;border-radius:50%;background:${tone === "paper" ? "var(--ink-soft)" : `var(--${tone})`};flex:none`, "k-dot");
  const t = htmlEl("span", "", "k-chip-text");
  ctx.text.th(t, text);
  c.append(dot, t);
  return c;
}

export interface RowSpec {
  /** Row text (Thai through th) or a skeleton bar of this width fraction. */
  text?: string;
  bar?: number;
  /** Leading icon (Iconify markup) or a coloured dot. */
  icon?: string;
  dot?: Tone;
  status?: { tone: Tone; text: string };
}

export interface CardOpts {
  x: number;
  y: number;
  w: number;
  title?: string;
  /** Header icon (Iconify markup). */
  icon?: string;
  rows: RowSpec[];
  rowH?: number;
  /** System-blue top rule = "this is our system" (default true). */
  system?: boolean;
  enter?: { at: number; stagger?: number };
  exit?: { at: number };
  duration?: number;
}

export interface Card extends Part<HTMLDivElement> {
  box: Box;
  rows: HTMLDivElement[];
  rowBox(i: number): Box;
  /** Swaps row i's status chip (pre-rendered now, cross-popped at `at`). */
  status(tl: Timeline, at: number, i: number, tone: Tone, text: string): void;
  /** Amber marker sweep behind row i. */
  highlight(tl: Timeline, at: number, i: number, hold?: number): void;
  /** Row i appears late (e.g. a morph lands there): hidden until `at`. */
  revealRow(tl: Timeline, at: number, i: number): void;
}

const HEAD = 66;
const PAD = 12;

export function card(ctx: TextCtx, o: CardOpts): Card {
  const rowH = o.rowH ?? 66;
  const h = HEAD + PAD * 2 + o.rows.length * rowH;
  const box: Box = { x: o.x, y: o.y, w: o.w, h };
  const el = htmlEl("div", `position:absolute;left:${n3(o.x)}px;top:${n3(o.y)}px;width:${n3(o.w)}px;height:${n3(h)}px`, "k-card");
  const body = htmlEl("div", `position:absolute;inset:0;box-sizing:border-box;background:var(--paper);border:var(--line) solid var(--ink);`
    + `border-radius:var(--radius-card);box-shadow:9px 11px 0 0 ${SHADOW};overflow:hidden`, "k-card-body");
  const head = htmlEl("div", `position:relative;display:flex;align-items:center;gap:12px;height:${HEAD}px;box-sizing:border-box;padding:0 20px;`
    + "background:var(--paper-shade);border-bottom:var(--line-thin) solid color-mix(in srgb, var(--ink) 18%, transparent)", "k-card-head");
  if (o.system !== false) head.append(htmlEl("div", "position:absolute;left:0;right:0;top:0;height:6px;background:var(--system)", "k-card-rule"));
  if (o.icon) head.append(icon(o.icon, 30, "--system"));
  if (o.title) {
    const t = htmlEl("span", "font:600 30px/var(--lh-th) var(--font-display);color:var(--ink);white-space:nowrap", "k-card-title");
    ctx.text.th(t, o.title);
    head.append(t);
  }
  body.append(head);
  const list = htmlEl("div", `padding:${PAD}px 0`, "k-card-rows");
  const rows: HTMLDivElement[] = [];
  const chipSlots: HTMLDivElement[] = [];
  o.rows.forEach((r, i) => {
    const row = htmlEl("div", `position:relative;display:flex;align-items:center;gap:16px;height:${rowH}px;box-sizing:border-box;padding:0 20px;`
      + (i > 0 ? "border-top:var(--line-thin) solid color-mix(in srgb, var(--ink) 9%, transparent)" : ""), "k-row");
    if (r.icon) row.append(icon(r.icon, 30, "--ink-soft"));
    else row.append(htmlEl("span", `position:relative;display:inline-block;width:14px;height:14px;border-radius:50%;flex:none;background:var(--${r.dot ?? "ink-soft"})`, "k-dot"));
    if (r.text) {
      // no overflow:hidden: an over-long row must stay visible to the overflow audit, never clip silently
      const t = htmlEl("span", "position:relative;flex:1;min-width:0;font:600 var(--fs-row)/var(--lh-th) var(--font-body);color:var(--ink);white-space:nowrap", "k-row-text");
      ctx.text.th(t, r.text);
      row.append(t);
    } else {
      const wrap = htmlEl("div", "position:relative;flex:1", "k-row-skel");
      wrap.append(htmlEl("div", `height:14px;width:${n3((r.bar ?? 0.6) * 100)}%;border-radius:7px;background:color-mix(in srgb, var(--ink) 16%, transparent)`));
      row.append(wrap);
    }
    const slot = htmlEl("div", "position:relative;display:grid;justify-items:end;align-items:center", "k-chip-slot");
    if (r.status) {
      const c = statusChip(ctx, r.status.text, r.status.tone);
      c.style.gridArea = "1 / 1";
      slot.append(c);
    }
    row.append(slot);
    list.append(row);
    rows.push(row);
    chipSlots.push(slot);
  });
  body.append(list);
  el.append(body);

  const tl = tl0();
  // Baseline: GSAP owns every property any method may tween, from mount. A property first written
  // by a later tween would otherwise appear in the DOM only after that tween ran once (seek-order
  // dependent markup, even when the pixels match).
  gsap.set(el, { autoAlpha: 1, y: 0, scale: 1, transformOrigin: "50% 100%" });
  for (const r of rows) gsap.set(r, { autoAlpha: 1, x: 0 });
  const owned = new WeakSet<Element>();
  for (const slot of chipSlots) for (const ch of slot.children) { gsap.set(ch, { scale: 1, autoAlpha: 1, transformOrigin: "100% 50%" }); owned.add(ch); }
  const enter = o.enter;
  if (enter) {
    gsap.set(el, { autoAlpha: 0, y: 34, scale: 0.94 });
    tl.to(el, { autoAlpha: 1, y: 0, scale: 1, duration: 0.55, ease: EASE.enter }, enter.at);
    const each = enter.stagger ?? BEAT.stagger;
    rows.forEach((r, i) => {
      gsap.set(r, { autoAlpha: 0, x: -18 });
      tl.to(r, { autoAlpha: 1, x: 0, duration: 0.35, ease: EASE.enter }, enter.at + 0.25 + i * each);
    });
  }
  const api: Card = {
    el, tl, box, rows,
    rowBox(i) {
      return { x: o.x, y: o.y + HEAD + PAD + i * rowH, w: o.w, h: rowH };
    },
    status(t, at, i, tone, text) {
      const slot = chipSlots[i]!;
      const old = slot.lastElementChild as HTMLElement | null; // the chip showing before `at`
      const c = statusChip(ctx, text, tone);
      c.style.gridArea = "1 / 1";
      slot.append(c);
      gsap.set(c, { scale: 0, autoAlpha: 0, transformOrigin: "100% 50%" });
      owned.add(c);
      if (old) t.to(old, { scale: 0.6, autoAlpha: 0, duration: 0.18, ease: EASE.exit }, at);
      t.to(c, { autoAlpha: 1, duration: 0.05 }, at + 0.12);
      t.to(c, { scale: 1, duration: 0.4, ease: "back.out(2.4)" }, at + 0.12);
    },
    highlight(t, at, i, hold = 1.2) {
      // one mark per call (behind the row content): repeated highlights never share tweened state
      const m = htmlEl("div", "position:absolute;left:8px;right:8px;top:6px;bottom:6px;border-radius:12px;background:color-mix(in oklab, var(--auto) 38%, var(--paper))", "k-row-mark");
      rows[i]!.prepend(m);
      gsap.set(m, { scaleX: 0, autoAlpha: 1, transformOrigin: "0% 50%" });
      t.to(m, { scaleX: 1, duration: 0.45, ease: EASE.enter }, at);
      t.to(m, { autoAlpha: 0, duration: 0.4, ease: "power1.in" }, at + 0.45 + hold);
    },
    revealRow(t, at, i) {
      const r = rows[i]!;
      gsap.set(r, { autoAlpha: 0 });
      t.to(r, { autoAlpha: 1, duration: 0.2, ease: "none" }, at);
    },
  };
  if (o.exit) tl.to(el, { autoAlpha: 0, y: 20, duration: BEAT.exit, ease: EASE.exit }, o.exit.at);
  padTo(tl, o.duration ?? 0);
  preroll(tl);
  return api;
}

export interface PanelOpts {
  x: number;
  y: number;
  w: number;
  h: number;
  kind?: "monitor" | "phone";
  enter?: { at: number };
  duration?: number;
}

export interface Panel extends Part<HTMLDivElement> {
  /** Append cards here; their x/y are relative to the screen's top-left. */
  screen: HTMLDivElement;
  box: Box;
  /** World box of the screen area. */
  screenBox: Box;
}

/** A device frame (monitor on a stand, or a phone) with a screen slot for cards. */
export function panel(o: PanelOpts): Panel {
  const kind = o.kind ?? "monitor";
  const bez = kind === "phone" ? 18 : 16;
  const el = htmlEl("div", `position:absolute;left:${n3(o.x)}px;top:${n3(o.y)}px;width:${n3(o.w)}px;height:${n3(o.h)}px`, `k-panel k-${kind}`);
  const frame = htmlEl("div", `position:absolute;inset:0;box-sizing:border-box;background:var(--ink);border-radius:${kind === "phone" ? 44 : 22}px;`
    + `box-shadow:10px 12px 0 0 ${SHADOW}`, "k-panel-frame");
  const screen = htmlEl("div", `position:absolute;left:${bez}px;top:${bez + (kind === "phone" ? 22 : 0)}px;right:${bez}px;bottom:${bez + (kind === "phone" ? 22 : 0)}px;`
    + `background:var(--system-soft);border-radius:${kind === "phone" ? 28 : 10}px;overflow:hidden`, "k-panel-screen");
  frame.append(screen);
  if (kind === "phone") frame.append(htmlEl("div", "position:absolute;left:calc(50% - 40px);top:12px;width:80px;height:12px;border-radius:6px;background:color-mix(in srgb, var(--paper) 18%, transparent)", "k-notch"));
  el.append(frame);
  if (kind === "monitor") {
    // flat contact shadow on the table under the foot (part of the panel: it enters and leaves with it)
    el.prepend(htmlEl("div", `position:absolute;left:calc(50% - 170px);top:${n3(o.h + 56)}px;width:340px;height:28px;border-radius:50%;background:var(--ink);opacity:0.13`, "k-floor-shadow"));
    el.append(htmlEl("div", `position:absolute;left:calc(50% - 38px);top:${n3(o.h)}px;width:76px;height:54px;background:var(--ink-soft)`, "k-neck"));
    el.append(htmlEl("div", `position:absolute;left:calc(50% - 130px);top:${n3(o.h + 50)}px;width:260px;height:18px;border-radius:9px;background:var(--ink)`, "k-foot"));
  }
  const tl = tl0();
  gsap.set(el, { autoAlpha: 1, y: 0, transformOrigin: "50% 100%" });
  if (o.enter) {
    gsap.set(el, { autoAlpha: 0, y: 40 });
    tl.to(el, { autoAlpha: 1, y: 0, duration: 0.6, ease: EASE.enter }, o.enter.at);
  }
  padTo(tl, o.duration ?? 0);
  preroll(tl);
  const sb = { x: o.x + bez, y: o.y + bez + (kind === "phone" ? 22 : 0), w: o.w - bez * 2, h: o.h - bez * 2 - (kind === "phone" ? 44 : 0) };
  return { el, tl, screen, box: { x: o.x, y: o.y, w: o.w, h: o.h }, screenBox: sb };
}
