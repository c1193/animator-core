// The paper pieces under happy-dom, which lays nothing out: every box is arithmetic, so these tests read the inline
// geometry back and compare it with numbers worked out by hand, and seek the entrance timelines.
import { test, expect, beforeEach } from "bun:test";
import { RISE, SHADOW, gsap, hard, lineBox, paper, preroll, svgEl, textLine, tl0, TEXT } from "../../src/kit/index.ts";
import * as deck from "../../src/deck/index.ts";
import { expectDeterministic, host, textCtx } from "./helpers.ts";

let root: HTMLElement;
beforeEach(() => { root = host(); });

const S = {
  walk: "Walks to every pump room",
  week: "Once a week",
  hand: "By hand",
  dry: "A fault shows when the taps run dry",
  sense: "Sense", compare: "Compare", alert: "Alert", repair: "Repair", log: "Log",
  ten: "Every ten minutes",
  ask: "Only if you ask",
  now: "Today", six: "6 buildings",
  duty: "The caretaker on duty",
  msg: "One message per fault", name: "with the pump's name",
};
const ALL = [...Object.values(S), "1", "2", "3", "4", "5"];
const ctx = () => textCtx(ALL);

/** The entrance has run its course `at` + RISE.dur after it started. */
const settle = (show: (tl: ReturnType<typeof tl0>, at: number) => void, at = 0.2) => {
  const tl = tl0();
  show(tl, at);
  preroll(tl);
  return tl;
};

test("the kit and the deck entry carry one paper namespace: the pieces, their height helpers, the sheet shadow", () => {
  expect(deck.paper).toBe(paper);
  expect(Object.keys(paper).sort()).toEqual(["SHEET_SHADOW", "banner", "bill", "billH", "card", "note", "noteH", "pill", "roster", "rosterH", "row", "rule"]);
});

test("noteH is one line box per row plus 20 px of padding and outline", () => {
  expect(paper.noteH(1)).toBe(62);
  expect(paper.noteH(2)).toBe(104);
  expect(paper.noteH(3, { head: true })).toBe(188);
  expect(paper.noteH(5, { cols: 2 })).toBe(146); // three rows
  expect(paper.noteH(4, { cols: 2, head: true })).toBe(146);
  expect(paper.noteH(2, { px: 36 })).toBe(128); // 2 × 54 + 20
  expect(paper.noteH(1, { px: 40 })).toBe(80);
});

test("a note is exactly noteH tall at its box, its lines one row each, the head apart from them", () => {
  const n = paper.note(ctx(), { x: 100, y: 200, w: 520, lines: [S.walk, S.week], head: S.hand, bar: "--auto" });
  root.append(n.el);
  expect([n.w, n.h]).toEqual([520, 146]);
  expect([n.el.style.left, n.el.style.top, n.el.style.width, n.el.style.height]).toEqual(["100px", "200px", "520px", "146px"]);
  expect(n.rows.map((r) => r.textContent)).toEqual([S.walk, S.week]);
  expect(n.el.querySelector(".kp-note-head")!.textContent).toBe(S.hand);
  expect(n.rows).not.toContain(n.el.querySelector(".kp-note-head"));
  expect((n.el.querySelector(".kp-bar") as HTMLElement).style.background).toBe("var(--auto)");
  // the lines sit inside the outline and the bar: 3 px outline, 7 px padding, a 14 px bar and 14 px of air
  expect(n.el.style.boxSizing).toBe("border-box");
  expect(n.el.style.padding).toBe("7px 14px 7px 28px");
  expect(n.el.style.borderRadius).toBe("14px");
});

test("a numbered note puts an ink disc with its number before each line, the numbers through the text helper", () => {
  const c = ctx();
  const n = paper.note(c, { x: 0, y: 0, w: 400, lines: [S.sense, S.compare, S.alert], nums: true });
  expect(n.rows.map((r) => r.querySelector(".kp-num")!.textContent)).toEqual(["1", "2", "3"]);
  expect(n.rows.map((r) => r.lastElementChild!.textContent)).toEqual([S.sense, S.compare, S.alert]);
  expect(c.calls).toEqual(expect.arrayContaining(["1", "2", "3"]));
  expect((n.rows[0]!.querySelector(".kp-num") as HTMLElement).style.background).toBe("var(--ink)");
  expect(n.h).toBe(paper.noteH(3));
  const unlisted = textCtx([S.sense, S.compare, S.alert, "1", "2"]);
  expect(() => paper.note(unlisted, { x: 0, y: 0, w: 400, lines: [S.sense, S.compare, S.alert], nums: true })).toThrow(/not pre-segmented: "3"/);
});

test("a note in columns sets its lines in a grid of that many shrinkable columns, under the head and apart from it", () => {
  const n = paper.note(ctx(), { x: 0, y: 0, w: 600, lines: [S.sense, S.compare, S.alert, S.repair, S.log], cols: 2, head: S.hand });
  expect(n.h).toBe(188); // a head and three rows
  // the head is not a grid item, so its width never sizes a column
  expect([...n.inner.children].map((e) => e.className)).toEqual(["kp-note-head", "kp-note-cols"]);
  const grid = n.inner.querySelector<HTMLElement>(".kp-note-cols")!;
  expect(grid.style.display).toBe("grid");
  expect(grid.style.cssText).toContain("repeat(2, minmax(0, max-content))");
  expect(n.rows.every((r) => r.parentElement === grid)).toBe(true);
  // one column: the lines go straight into the sheet, no grid
  const one = paper.note(ctx(), { x: 0, y: 0, w: 600, lines: [S.sense, S.compare] });
  expect(one.inner.querySelector(".kp-note-cols")).toBeNull();
  expect(one.rows.every((r) => r.parentElement === one.inner)).toBe(true);
  expect(() => paper.note(ctx(), { x: 0, y: 0, w: 600, lines: [S.log], cols: 0 })).toThrow(/cols/);
  expect(() => paper.note(ctx(), { x: 0, y: 0, w: 600, lines: [S.log], cols: 1.5 })).toThrow(/cols/);
});

test("every line of every paper piece sits on the line box of its own size", () => {
  const c = ctx();
  const pic = () => svgEl("svg", { width: 44, height: 44 });
  const pieces = [
    paper.note(c, { x: 0, y: 0, w: 500, lines: [S.walk, S.week], head: S.hand }),
    paper.note(c, { x: 0, y: 0, w: 500, lines: [S.sense, S.compare], nums: true, px: 36 }),
    paper.pill(c, S.ten, { cx: 300, y: 0, tone: "system", tail: "down" }),
    paper.banner(c, { x: 0, y: 0, name: S.now, chip: S.six }),
    paper.roster(c, { x: 0, y: 0, w: 500, bar: "--system", rows: [{ pic: pic(), lines: [S.duty] }, { pic: pic(), lines: [S.msg, S.name] }] }),
  ];
  for (const p of pieces) root.append(p.el);
  const holders = [...root.querySelectorAll<HTMLElement>("*")].filter((e) => [...e.children].some((k) => k.classList.contains("tw")));
  // head and two lines, two digits and two lines, the pill, the band and the chip, three roster lines
  expect(holders.length).toBe(13);
  for (const h of holders) {
    const px = parseFloat(h.style.fontSize);
    expect({ text: h.textContent, lh: h.style.lineHeight }).toEqual({ text: h.textContent, lh: `${lineBox(px)}px` });
  }
  // a note line at the default size is set exactly as TEXT.body sets one
  expect(pieces[0]!.el.querySelector<HTMLElement>(".kp-note-line")!.style.cssText).toBe(textLine(c, S.walk, TEXT.body).style.cssText);
});

test("a card: its box, padding inside the outline, a bar only when asked, colours from tokens or plain CSS", () => {
  const plain = paper.card({ x: 10, y: 20, w: 300, h: 120 });
  expect(plain.el.className).toBe("kp-card");
  expect(plain.el.querySelector(".kp-bar")).toBeNull();
  expect(plain.el.style.padding).toBe("7px 14px");
  expect(plain.el.style.background).toBe("var(--paper)");
  expect(plain.el.style.borderRadius).toBe("var(--radius-card)");
  expect(plain.el.style.boxShadow).toBe(`6px 7px 0 0 ${SHADOW}`);
  expect([plain.el.style.borderWidth, plain.el.style.borderStyle, plain.el.style.borderColor]).toEqual(["var(--line)", "solid", "var(--ink)"]);
  expect(plain.inner.parentElement).toBe(plain.el);

  const barred = paper.card({ x: 0, y: 0, w: 300, h: 120, bar: "rgb(10, 20, 30)", fill: "--paper-shade", radius: 20, cls: "kp-extra" });
  expect(barred.el.className).toBe("kp-card kp-extra");
  const bar = barred.el.querySelector<HTMLElement>(".kp-bar")!;
  expect(bar.style.background).toBe("rgb(10, 20, 30)");
  expect(bar.style.width).toBe("14px");
  expect(barred.el.style.padding).toBe("7px 14px 7px 28px");
  expect(barred.el.style.background).toBe("var(--paper-shade)");
  expect(barred.el.style.borderRadius).toBe("20px");
});

test("every sheet and pill is hidden and RISE.px low from mount, and settled when its entrance ends", () => {
  const c = ctx();
  const pic = svgEl("svg", { width: 44, height: 44 });
  const all = {
    card: paper.card({ x: 0, y: 0, w: 200, h: 100 }),
    note: paper.note(c, { x: 0, y: 0, w: 400, lines: [S.week] }),
    roster: paper.roster(c, { x: 0, y: 0, w: 400, bar: "--auto", rows: [{ pic, lines: [S.duty] }] }),
    bill: paper.bill({ x: 0, y: 0, w: 300, content: 126 }),
    pill: paper.pill(c, S.ask, { x: 0, y: 0, dashed: true }),
  };
  for (const [name, p] of Object.entries(all)) {
    root.append(p.el);
    expect({ name, vis: p.el.style.visibility, op: p.el.style.opacity, y: gsap.getProperty(p.el, "y") })
      .toEqual({ name, vis: "hidden", op: "0", y: RISE.px });
    const tl = settle(p.show, 0.2);
    expect(tl.duration()).toBeCloseTo(0.2 + RISE.dur, 6);
    tl.totalTime(0.2, true);
    expect({ name, vis: p.el.style.visibility }).toEqual({ name, vis: "hidden" });
    tl.totalTime(0.2 + RISE.dur, true);
    expect({ name, vis: p.el.style.visibility, op: p.el.style.opacity, y: gsap.getProperty(p.el, "y") })
      .toEqual({ name, vis: "inherit", op: "1", y: 0 });
  }
});

test("a pill: one line in a 54 px body with a hard shadow, the tone's fill and text, a dashed outline, the tail on the side asked for", () => {
  const c = ctx();
  const tones = (["paper", "system", "ink"] as const).map((tone) => {
    const p = paper.pill(c, S.ten, { x: 0, y: 0, tone });
    const body = p.el.querySelector<HTMLElement>(".kp-pill-body")!;
    return [tone, p.h, body.style.background, body.style.height, (body.firstElementChild as HTMLElement).style.color, body.style.boxShadow];
  });
  // the shadow falls straight down, hard, in the kit's shadow colour
  expect(hard(0, 6)).toBe(`0px 6px 0 0 ${SHADOW}`);
  expect(tones).toEqual([
    ["paper", 54, "var(--paper)", "54px", "var(--ink)", hard(0, 6)],
    ["system", 54, "var(--system)", "54px", "var(--paper)", hard(0, 6)],
    ["ink", 54, "var(--ink)", "54px", "var(--paper)", hard(0, 6)],
  ]);
  const outline = (o: { dashed?: boolean }) => {
    const body = paper.pill(c, S.ask, { x: 0, y: 0, ...o }).el.querySelector<HTMLElement>(".kp-pill-body")!;
    return [body.style.borderWidth, body.style.borderStyle, body.style.borderColor];
  };
  expect(outline({})).toEqual(["var(--line)", "solid", "var(--ink)"]);
  expect(outline({ dashed: true })).toEqual(["var(--line)", "dashed", "var(--ink)"]);
  const bare = paper.pill(c, S.ask, { x: 0, y: 0 });
  expect([bare.el.querySelector(".kp-pill-tail"), bare.reach]).toEqual([null, 0]);
  const downPill = paper.pill(c, S.ask, { x: 0, y: 0, tail: "down" });
  const upPill = paper.pill(c, S.ask, { x: 0, y: 0, tail: "up" });
  const down = downPill.el.querySelector<HTMLElement>(".kp-pill-tail")!;
  const up = upPill.el.querySelector<HTMLElement>(".kp-pill-tail")!;
  expect([down.style.bottom, down.style.top]).toEqual(["-13px", ""]);
  expect([up.style.top, up.style.bottom]).toEqual(["-13px", ""]);
  // a 22 px square turned by 45°, its centre 1 px inside the body's outline: its tip lies 14.56 px past it
  expect([downPill.reach, upPill.reach]).toEqual([15, 15]);
  expect(down.style.width).toBe("22px");

  // placed by its left edge, or centred on cx through a zero-wide flex box (no transform of its own)
  const left = paper.pill(c, S.ask, { x: 240, y: 300 });
  expect([left.el.style.left, left.el.style.top, left.el.style.width]).toEqual(["240px", "300px", ""]);
  const mid = paper.pill(c, S.ask, { cx: 960, y: 300 });
  expect([mid.el.style.left, mid.el.style.width, mid.el.style.justifyContent]).toEqual(["960px", "0px", "center"]);
  // the type refuses both and neither (tsc fails if these calls ever type-check); plain JS gets a throw
  // @ts-expect-error neither x nor cx
  expect(() => paper.pill(c, S.ask, { y: 0 })).toThrow(/exactly one of x and cx/);
  // @ts-expect-error both x and cx
  expect(() => paper.pill(c, S.ask, { x: 0, cx: 0, y: 0 })).toThrow(/exactly one of x and cx/);
});

test("a banner: the band in its tone, a chip that stands apart from it, hidden until its wipe has run", () => {
  const c = ctx();
  const b = paper.banner(c, { x: 96, y: 288, name: S.now, chip: S.six });
  root.append(b.el);
  expect(b.h).toBe(48);
  const band = b.el.querySelector<HTMLElement>(".kp-banner-band")!;
  const chip = b.el.querySelector<HTMLElement>(".kp-banner-chip")!;
  expect([band.style.background, (band.firstElementChild as HTMLElement).style.color]).toEqual(["var(--ink)", "var(--paper)"]);
  expect([chip.style.background, (chip.firstElementChild as HTMLElement).style.color]).toEqual(["var(--paper)", "var(--ink)"]);
  const sys = paper.banner(c, { x: 0, y: 0, name: S.now, chip: S.six, tone: "system" });
  expect(sys.el.querySelector<HTMLElement>(".kp-banner-band")!.style.background).toBe("var(--system)");
  expect(sys.el.querySelector<HTMLElement>(".kp-banner-chip")!.style.background).toBe("var(--ink)");
  const amber = paper.banner(c, { x: 0, y: 0, name: S.now, tone: "auto" });
  expect((amber.el.querySelector(".kp-banner-band")!.firstElementChild as HTMLElement).style.color).toBe("var(--ink)");
  expect(amber.el.querySelector(".kp-banner-chip")).toBeNull();

  expect([b.el.style.visibility, b.el.style.clipPath]).toEqual(["hidden", "inset(-30% 110% -40% -10%)"]);
  const tl = settle(b.show, 0.1);
  expect(tl.duration()).toBeCloseTo(0.1 + RISE.dur, 6);
  tl.totalTime(0.1, true);
  expect(b.el.style.visibility).toBe("hidden");
  tl.totalTime(0.1 + RISE.dur, true);
  expect([b.el.style.visibility, b.el.style.opacity, b.el.style.clipPath]).toEqual(["inherit", "1", "inset(-30% 0% -40% -10%)"]);
});

test("billH adds the tuck, the room above and below the rows, and the torn foot", () => {
  expect(paper.billH(100)).toBe(134);
  expect(paper.billH(100, { tuck: 30, top: 16, under: 18 })).toBe(174);
});

/** The points of a path written as M/L/H/V commands with absolute numbers. */
function points(d: string): [number, number][] {
  const out: [number, number][] = [];
  let x = 0, y = 0;
  for (const m of d.matchAll(/([MLHVZ])([^MLHVZ]*)/g)) {
    const n = m[2]!.trim().split(/[\s,]+/).filter(Boolean).map(Number);
    if (m[1] === "M" || m[1] === "L") [x, y] = [n[0]!, n[1]!];
    else if (m[1] === "H") x = n[0]!;
    else if (m[1] === "V") y = n[0]!;
    else continue;
    out.push([x, y]);
  }
  return out;
}

test("a bill is as tall as billH makes it for its rows, tuck and room, and says so", () => {
  const b = paper.bill({ x: 0, y: 0, w: 300, content: 100, tuck: 30, top: 16, under: 18 });
  expect([b.h, b.el.style.height]).toEqual([174, "174px"]);
  expect(b.h).toBe(paper.billH(100, { tuck: 30, top: 16, under: 18 }));
  expect(b.el.querySelector("svg")!.getAttribute("height")).toBe("174");
  // the torn foot is drawn at the bottom of that height
  expect(Math.max(...points(b.el.querySelector(".kp-bill-paper")!.getAttribute("d")!).map(([, y]) => y))).toBe(172.5);
  expect(paper.bill({ x: 0, y: 0, w: 300, content: 100 }).h).toBe(134);
});

test("a bill's foot is torn from its right corner to its left, inside its box, into teeth of 22 px or more (three at least)", () => {
  const b = paper.bill({ x: 0, y: 0, w: 300, content: 166 }); // 200 px tall
  const paperPath = b.el.querySelector(".kp-bill-paper")!;
  const pts = points(paperPath.getAttribute("d")!);
  // the top and right side, then 13 teeth (297 px between the outlines' centres, 22 at least), two points each
  expect(pts.slice(0, 3)).toEqual([[1.5, 1.5], [298.5, 1.5], [298.5, 188.5]]);
  const foot = pts.slice(3);
  expect(foot).toHaveLength(26);
  expect(foot.map(([, y], i) => y)).toEqual(foot.map((_, i) => (i % 2 === 0 ? 198.5 : 188.5)));
  for (let i = 1; i < foot.length; i++) expect(foot[i]![0]).toBeLessThan(foot[i - 1]![0]);
  expect(foot[foot.length - 1]![0]).toBeCloseTo(1.5, 6);
  // every width: the teeth fill the foot and none is narrower than 22 px (287 used to make 13 teeth of 21.8 px)
  const toothOf = (w: number) => {
    const f = points(paper.bill({ x: 0, y: 0, w, content: 100 }).el.querySelector(".kp-bill-paper")!.getAttribute("d")!).slice(3);
    return { teeth: f.length / 2, w: (f[0]![0] - f[f.length - 1]![0]) / (f.length / 2 - 0.5) };
  };
  for (const w of [69, 70, 90, 286, 287, 288, 300, 521, 1000]) {
    const t = toothOf(w);
    expect({ w, ok: t.w >= 22 - 1e-9 && t.w < 44 }).toEqual({ w, ok: true });
  }
  expect(toothOf(287).teeth).toBe(12);
  expect(toothOf(300).teeth).toBe(13);
  // a bill too narrow for three such teeth still gets three
  expect(toothOf(40).teeth).toBe(3);

  // solid: the sheet itself is outlined; its shadow is the same shape, 6 px right and 7 px down
  expect((paperPath as SVGElement).style.stroke).toBe("var(--ink)");
  expect(b.el.querySelectorAll(".kp-bill-side")).toHaveLength(0);
  const shadow = b.el.querySelector<SVGElement>(".kp-bill-shadow")!;
  expect([shadow.getAttribute("d"), shadow.getAttribute("transform"), shadow.style.fill]).toEqual([paperPath.getAttribute("d"), "translate(6 7)", SHADOW]);
});

test("a dashed bill dashes its sides, from the torn end up to the middle of the top, and keeps its torn foot solid", () => {
  const b = paper.bill({ x: 0, y: 0, w: 300, content: 166, dashed: true });
  expect(b.el.querySelector<SVGElement>(".kp-bill-paper")!.style.stroke).toBe("none");
  const sides = [...b.el.querySelectorAll<SVGElement>(".kp-bill-side")];
  expect(sides.map((s) => points(s.getAttribute("d")!))).toEqual([
    [[1.5, 188.5], [1.5, 1.5], [150, 1.5]],
    [[298.5, 188.5], [298.5, 1.5], [150, 1.5]],
  ]);
  for (const s of sides) expect(s.style.strokeDasharray).toBe("12 9");
  const foot = b.el.querySelector<SVGElement>(".kp-bill-foot")!;
  expect(foot.style.strokeDasharray).toBe("");
  expect(foot.style.stroke).toBe("var(--ink)");
  expect(points(foot.getAttribute("d")!)).toEqual(points(b.el.querySelector(".kp-bill-paper")!.getAttribute("d")!).slice(2));
});

test("a bill's rows start under its tuck and the room above them", () => {
  expect(paper.bill({ x: 0, y: 0, w: 300, content: 100 }).inner.style.top).toBe("12px");
  expect(paper.bill({ x: 0, y: 0, w: 300, content: 100, tuck: 30, top: 16 }).inner.style.top).toBe("46px");
});

test("a row sets its parts on one baseline and lets them shrink; a rule's height counts its margins", () => {
  const c = ctx();
  const a = textLine(c, S.walk, TEXT.body);
  const b = textLine(c, S.week, TEXT.strong);
  const r = paper.row(42, a, b);
  expect([r.style.display, r.style.alignItems, r.style.height]).toEqual(["flex", "baseline", "42px"]);
  expect([...r.children]).toEqual([a, b]);
  expect([a.style.minWidth, b.style.minWidth]).toEqual(["0", "0"]);

  const thin = paper.rule();
  const strong = paper.rule({ strong: true, above: 10, below: 6 });
  expect([thin.h, strong.h]).toEqual([18, 19]);
  expect([thin.el.style.height, strong.el.style.height]).toEqual(["2px", "3px"]);
  expect(strong.el.style.background).toBe("var(--ink)");
  expect(gsap.getProperty(thin.el, "scaleX")).toBe(0);
  const tl = settle(thin.draw, 0.3);
  tl.totalTime(0.3, true);
  expect(gsap.getProperty(thin.el, "scaleX")).toBe(0);
  tl.totalTime(0.3 + RISE.dur, true);
  expect(gsap.getProperty(thin.el, "scaleX")).toBe(1);
});

test("rosterH and roster: a line box per line, 4 px between entries, each picture in its own column", () => {
  expect(paper.rosterH([1])).toBe(62);
  expect(paper.rosterH([1, 2])).toBe(150);
  expect(paper.rosterH([2, 1, 1])).toBe(196);
  const pics = [svgEl("svg", { width: 44, height: 44 }), svgEl("svg", { width: 44, height: 44 })];
  const r = paper.roster(ctx(), { x: 96, y: 500, w: 540, bar: "--system", rows: [{ pic: pics[0]!, lines: [S.duty] }, { pic: pics[1]!, lines: [S.msg, S.name] }] });
  expect([r.h, r.el.style.height, r.el.style.top]).toEqual([150, "150px", "500px"]);
  expect(r.rows.map((e) => e.style.height)).toEqual(["42px", "84px"]);
  expect(r.rows.map((e) => e.querySelector(".kp-roster-pic")!.firstElementChild)).toEqual(pics);
  expect(r.rows.map((e) => [...e.querySelector(".kp-roster-text")!.children].map((l) => l.textContent))).toEqual([[S.duty], [S.msg, S.name]]);
  expect(r.inner.style.gap).toBe("4px");
  expect(r.el.querySelector<HTMLElement>(".kp-bar")!.style.background).toBe("var(--system)");
  // the default picture column is as wide as a one-line entry is tall
  expect(r.el.querySelector<HTMLElement>(".kp-roster-pic")!.style.width).toBe("42px");
  expect(paper.roster(ctx(), { x: 0, y: 0, w: 400, bar: "--auto", picW: 60, rows: [{ pic: svgEl("svg"), lines: [S.duty] }] })
    .el.querySelector<HTMLElement>(".kp-roster-pic")!.style.width).toBe("60px");
});

test("every class a paper piece writes starts with kp- (the text helper's word spans aside)", () => {
  const c = ctx();
  const r = paper.rule();
  const b = paper.bill({ x: 0, y: 0, w: 300, content: 166, dashed: true });
  b.inner.append(paper.row(42, textLine(c, S.walk, TEXT.body)), r.el);
  const els = [
    paper.card({ x: 0, y: 0, w: 100, h: 100, bar: "--ink" }).el,
    paper.note(c, { x: 0, y: 0, w: 400, lines: [S.sense, S.compare], head: S.hand, nums: true, cols: 2 }).el,
    paper.pill(c, S.ten, { cx: 0, y: 0, tail: "up" }).el,
    paper.banner(c, { x: 0, y: 0, name: S.now, chip: S.six }).el,
    b.el,
    paper.roster(c, { x: 0, y: 0, w: 400, bar: "--ink", rows: [{ pic: svgEl("svg"), lines: [S.duty] }] }).el,
  ];
  const classes = new Set(els.flatMap((e) => [e, ...e.querySelectorAll("*")]).flatMap((e) => [...e.classList]));
  expect([...classes].filter((k) => !k.startsWith("kp-") && k !== "tw")).toEqual([]);
  expect(classes.size).toBeGreaterThan(15);
});

test("the pieces' entrances are deterministic", () => {
  const c = ctx();
  const times = [0, 0.1, 0.25, 0.4, 0.6, 0.9];
  expectDeterministic(() => {
    const n = paper.note(c, { x: 0, y: 0, w: 400, lines: [S.sense, S.compare], nums: true, bar: "--system" });
    root.append(n.el);
    return { el: n.el, tl: settle(n.show, 0.1) };
  }, times);
  expectDeterministic(() => {
    const b = paper.banner(c, { x: 0, y: 0, name: S.now, chip: S.six });
    root.append(b.el);
    return { el: b.el, tl: settle(b.show, 0.1) };
  }, times);
  expectDeterministic(() => {
    const p = paper.pill(c, S.ten, { cx: 400, y: 0, tone: "system", tail: "down" });
    root.append(p.el);
    return { el: p.el, tl: settle(p.show, 0.1) };
  }, times);
  expectDeterministic(() => {
    const b = paper.bill({ x: 0, y: 0, w: 300, content: 166, dashed: true });
    const r = paper.rule({ strong: true });
    b.inner.append(r.el);
    root.append(b.el);
    const tl = tl0();
    b.show(tl, 0.05);
    r.draw(tl, 0.3);
    preroll(tl);
    return { el: b.el, tl };
  }, times);
});
