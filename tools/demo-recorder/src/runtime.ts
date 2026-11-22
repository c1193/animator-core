// The in-page half of the recorder. `pageRuntime` is serialised by puppeteer (`evaluateOnNewDocument`) and runs in
// the top frame of every document the case opens, before the page's own scripts, so it must not reference anything
// outside its own body. It replaces the page's clocks with a virtual one that only moves when the recorder calls
// `step()`, draws the fake cursor, and reports what changed so the recorder can skip screenshots of unchanged frames.
//
// What moves with the virtual clock: setTimeout/setInterval, requestAnimationFrame, requestIdleCallback,
// performance.now(), Date (now and the no-argument constructor), and every Web Animation on the document timeline
// (CSS transitions, CSS animations, element.animate()). The recorder freezes the document timeline itself over CDP
// (Animation.setPlaybackRate 0), so an animation only advances when step() moves its currentTime.

export interface RuntimeConfig {
  /** Date.now() at virtual time 0 (ms since the Unix epoch). */
  epoch: number;
}

export interface CursorVisual {
  x: number;
  y: number;
  /** 0 hides the cursor. */
  opacity: number;
  /** Arrow scale; < 1 while pressed. */
  scale: number;
  /** The press ripple, or null when none is showing. */
  ring: { r: number; a: number } | null;
}

export interface StepReport {
  /** Something may have changed the picture since the last step: take a screenshot. */
  dirty: boolean;
  /** Finite animations still running after this step. */
  running: number;
  /** Animations that never end (infinite iterations). */
  infinite: number;
  /** A short description of up to 3 running animations, for error messages. */
  names: string[];
}

export interface HookReport {
  /** Elements the selector matches, shown or not. */
  matches: number;
  /**
   * Matches that can be seen: rendered (no display:none or content-visibility:hidden on them or a parent), not
   * visibility:hidden, not opacity 0 on them or a parent. Only these count: a one-page prototype may keep its other
   * screens, and their copies of a hook, in the document.
   */
  count: number;
  /** When something matches but nothing can be seen: why the first match cannot. */
  hidden: string | null;
  /** The visible match (or, when none is visible, the first match): its tag, with the type for an input (`input[type=date]`). */
  kind: string | null;
  box: { x: number; y: number; w: number; h: number } | null;
  /** For click targets: what the centre point hits when that is not the element or inside it. */
  covered: string | null;
  focused: boolean;
}

export interface PendingTimer {
  /** ms of page time until it fires. */
  inMs: number;
  interval: boolean;
}

export interface RecorderApi {
  step(timeMs: number, cursor: CursorVisual | null): Promise<StepReport>;
  /** Marks the next step dirty (the recorder sent input). */
  touch(): void;
  query(selector: string): HookReport;
  /** The index of the first selector that is not valid CSS, or -1. */
  badSelector(selectors: string[]): number;
  /** The page timer that fires next within `withinMs` of page time, if any. */
  pendingTimer(withinMs: number): PendingTimer | null;
  /** Lets real-time work the page queued (message tasks, promise chains after input) run, then one rendering frame. */
  yieldTasks(): Promise<void>;
  /** The virtual clock in ms. */
  now(): number;
  caretAnimationSupported: boolean;
}

export function pageRuntime(cfg: RuntimeConfig): void {
  if (window !== window.top) return; // iframes keep the real clock (see README, limits)
  const w = window as unknown as Record<string, unknown>;
  if (w.__demoRecorder) return;

  const nativeSetTimeout = window.setTimeout.bind(window);
  const nativeRaf = window.requestAnimationFrame.bind(window);
  const NativeDate = Date;

  let vnow = 0;
  let dirty = true;

  // ---- timers -------------------------------------------------------------------------------------------------
  interface Timer { id: number; due: number; fn: () => void; interval: number | null }
  const timers = new Map<number, Timer>();
  let timerSeq = 0;
  const toFn = (handler: unknown, args: unknown[]): (() => void) => {
    if (typeof handler === "function") return () => (handler as (...a: unknown[]) => void).apply(window, args);
    const code = String(handler);
    return () => (0, eval)(code);
  };
  const addTimer = (handler: unknown, delay: unknown, args: unknown[], repeat: boolean): number => {
    const id = ++timerSeq;
    const d = Math.max(0, Number(delay) || 0);
    timers.set(id, { id, due: vnow + d, fn: toFn(handler, args), interval: repeat ? Math.max(1, d) : null });
    return id;
  };
  const clear = (id: unknown) => { timers.delete(Number(id)); };
  const fire = (fn: () => void) => {
    try { fn(); } catch (e) { nativeSetTimeout(() => { throw e; }, 0); }
  };
  w.setTimeout = (h: unknown, d?: unknown, ...a: unknown[]) => addTimer(h, d, a, false);
  w.setInterval = (h: unknown, d?: unknown, ...a: unknown[]) => addTimer(h, d, a, true);
  w.clearTimeout = clear;
  w.clearInterval = clear;
  w.requestIdleCallback = (cb: (d: { didTimeout: boolean; timeRemaining(): number }) => void) =>
    addTimer(() => cb({ didTimeout: false, timeRemaining: () => 50 }), 0, [], false);
  w.cancelIdleCallback = clear;

  // ---- animation frames -----------------------------------------------------------------------------------------
  const rafs = new Map<number, FrameRequestCallback>();
  let rafSeq = 0;
  w.requestAnimationFrame = (cb: FrameRequestCallback) => { const id = ++rafSeq; rafs.set(id, cb); return id; };
  w.cancelAnimationFrame = (id: number) => { rafs.delete(id); };

  // ---- clocks ---------------------------------------------------------------------------------------------------
  Object.defineProperty(performance, "now", { value: () => vnow, configurable: true, writable: true });
  const VDate = function (this: unknown, ...args: unknown[]) {
    if (!new.target) return new NativeDate(cfg.epoch + vnow).toString();
    const a = args.length === 0 ? [cfg.epoch + vnow] : args;
    return Reflect.construct(NativeDate, a, new.target);
  } as unknown as DateConstructor;
  Object.setPrototypeOf(VDate, NativeDate);
  (VDate as unknown as { prototype: Date }).prototype = NativeDate.prototype;
  Object.defineProperty(VDate, "now", { value: () => cfg.epoch + vnow });
  w.Date = VDate;

  // ---- change detection -----------------------------------------------------------------------------------------
  const observer = new MutationObserver(() => { dirty = true; });
  observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  for (const type of ["load", "error", "transitionstart", "transitionend", "transitioncancel", "animationstart", "animationend", "animationiteration", "message", "input", "change", "focusin", "focusout"]) {
    window.addEventListener(type, () => { dirty = true; }, true);
  }
  const nativeFetch = window.fetch?.bind(window);
  if (nativeFetch) w.fetch = (...a: Parameters<typeof fetch>) => nativeFetch(...a).finally(() => { dirty = true; });
  const nativeSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (this: XMLHttpRequest, ...a: Parameters<XMLHttpRequest["send"]>) {
    this.addEventListener("loadend", () => { dirty = true; });
    return nativeSend.apply(this, a);
  };

  // ---- injected style: steady caret, no smooth scrolling (both run on the real clock) --------------------------
  const sheet = new CSSStyleSheet();
  sheet.replaceSync("*,*::before,*::after{caret-animation:manual!important;scroll-behavior:auto!important}");
  const ensureSheet = () => {
    if (!document.adoptedStyleSheets.includes(sheet)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  };
  ensureSheet();

  // ---- fake cursor ------------------------------------------------------------------------------------------------
  const host = document.createElement("demo-recorder-cursor");
  const shadow = host.attachShadow({ mode: "closed" });
  shadow.innerHTML =
    `<style>:host{all:initial;position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none;contain:layout style}` +
    `.c{position:absolute;left:0;top:0;width:0;height:0;opacity:0;will-change:transform}` +
    `.ring{position:absolute;left:0;top:0;width:2px;height:2px;margin:-1px 0 0 -1px;border-radius:50%;box-sizing:border-box;` +
    `border:3px solid rgba(24,24,27,.55);background:rgba(24,24,27,.12);opacity:0}` +
    // The arrow is drawn at 1.2x a desktop pointer (about 48 px tall) so it stays visible through a screen share.
    `svg{position:absolute;left:-3.6px;top:-2.4px;overflow:visible;transform-origin:3.6px 2.4px;filter:drop-shadow(0 2px 3px rgba(0,0,0,.35))}</style>` +
    `<div class="c"><div class="ring"></div><svg width="36" height="52.8" viewBox="0 0 30 44">` +
    `<path d="M3 2 L3 35 L11.2 27.4 L16.6 40 L22.2 37.6 L16.9 25.2 L27.5 25.2 Z" fill="#fff" stroke="#18181b" stroke-width="2.4" stroke-linejoin="round"/>` +
    `</svg></div>`;
  const cEl = shadow.querySelector(".c") as HTMLElement;
  const ringEl = shadow.querySelector(".ring") as HTMLElement;
  const arrowEl = shadow.querySelector("svg") as SVGElement;
  let lastCursor = "";
  const drawCursor = (c: CursorVisual | null): boolean => {
    if (!host.isConnected && document.documentElement) document.documentElement.appendChild(host);
    const key = c ? `${c.x},${c.y},${c.opacity},${c.scale},${c.ring ? `${c.ring.r},${c.ring.a}` : "-"}` : "none";
    if (key === lastCursor) return false;
    lastCursor = key;
    if (!c) { cEl.style.opacity = "0"; return true; }
    cEl.style.opacity = String(c.opacity);
    cEl.style.transform = `translate(${c.x}px,${c.y}px)`;
    arrowEl.style.transform = `scale(${c.scale})`;
    if (c.ring) {
      ringEl.style.opacity = String(c.ring.a);
      ringEl.style.width = ringEl.style.height = `${2 * c.ring.r}px`;
      ringEl.style.margin = `${-c.ring.r}px 0 0 ${-c.ring.r}px`;
    } else ringEl.style.opacity = "0";
    return true;
  };

  // ---- the step -------------------------------------------------------------------------------------------------
  /** Virtual time at which each animation was first seen; animations created during a step start from there. */
  const born = new WeakMap<Animation, number>();
  const ownTarget = (a: Animation) => {
    const t = (a.effect as KeyframeEffect | null)?.target;
    return !!t && (t === host || (t.getRootNode() as ShadowRoot | Document) === shadow);
  };
  const scan = () => {
    for (const a of document.getAnimations()) if (!born.has(a)) born.set(a, vnow);
  };
  const isInfinite = (a: Animation) => a.effect?.getComputedTiming().endTime === Infinity;
  const describe = (a: Animation) => {
    const t = (a.effect as KeyframeEffect | null)?.target as Element | null | undefined;
    const kind = a.constructor.name;
    const label = (a as Animation & { transitionProperty?: string; animationName?: string }).transitionProperty
      ?? (a as Animation & { animationName?: string }).animationName ?? a.id ?? "";
    const el = t ? `${t.tagName.toLowerCase()}${t.id ? `#${t.id}` : ""}${t.getAttribute("data-demo") ? `[data-demo="${t.getAttribute("data-demo")}"]` : ""}${t.classList.length ? `.${[...t.classList].join(".")}` : ""}` : "?";
    return `${kind}${label ? ` ${label}` : ""} on ${el}`;
  };

  const step = async (timeMs: number, cursor: CursorVisual | null): Promise<StepReport> => {
    ensureSheet();
    let changed = dirty;
    dirty = false;
    const from = vnow;
    scan(); // animations the last input created were born at `from`

    // 1. Timers due up to the target time, in due order, each at its own due time.
    let guard = 0;
    for (;;) {
      let next: Timer | null = null;
      for (const t of timers.values()) if (t.due <= timeMs && (!next || t.due < next.due || (t.due === next.due && t.id < next.id))) next = t;
      if (!next) break;
      if (++guard > 10000) throw new Error("demo-recorder: more than 10000 timers fired in one frame (a zero-delay loop?)");
      vnow = Math.max(vnow, next.due);
      if (next.interval === null) timers.delete(next.id);
      else next.due += next.interval;
      changed = true;
      fire(next.fn);
      scan();
    }
    vnow = timeMs;

    // 2. Advance every running animation on the document timeline to the target time.
    let running = 0;
    let infinite = 0;
    const names: string[] = [];
    for (const a of document.getAnimations()) {
      if (a.timeline !== document.timeline || ownTarget(a)) continue;
      if (!born.has(a)) born.set(a, from);
      if (a.playState !== "running") continue;
      const start = Math.max(born.get(a)!, from);
      a.currentTime = Number(a.currentTime ?? 0) + (timeMs - start) * a.playbackRate;
      changed = true;
      if (a.playState === "running") {
        if (isInfinite(a)) infinite++;
        else running++;
        if (names.length < 3) names.push(describe(a));
      }
    }

    // 3. Animation frame callbacks at the target time (callbacks they request wait for the next step).
    if (rafs.size) {
      const cbs = [...rafs.values()];
      rafs.clear();
      changed = true;
      for (const cb of cbs) fire(() => cb(vnow));
    }

    if (drawCursor(cursor)) changed = true;
    if (observer.takeRecords().length) changed = true;
    if (changed) {
      // One real rendering frame: transition/animation events and finished promises are delivered there.
      await new Promise<void>((r) => nativeRaf(() => r()));
      if (observer.takeRecords().length) changed = true;
    }
    if (dirty) changed = true;
    dirty = false;
    return { dirty: changed, running, infinite, names };
  };

  const seeable = (e: Element) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const whyHidden = (e: Element) =>
    !e.checkVisibility() ? "not rendered: display: none on it or a parent"
      : !e.checkVisibility({ visibilityProperty: true }) ? "visibility: hidden"
        : "opacity: 0 on it or a parent";
  const query = (selector: string): HookReport => {
    const all = [...document.querySelectorAll(selector)];
    const shown = all.filter(seeable);
    const kindOf = (e: Element) => (e instanceof HTMLInputElement ? `input[type=${e.type}]` : e.tagName.toLowerCase());
    if (shown.length !== 1) {
      const first = shown.length === 0 && all.length ? all[0]! : null;
      return { matches: all.length, count: shown.length, hidden: first && whyHidden(first), kind: first && kindOf(first), box: null, covered: null, focused: false };
    }
    const el = shown[0] as HTMLElement;
    const kind = kindOf(el);
    const r = el.getBoundingClientRect();
    const box = r.width > 0 && r.height > 0 ? { x: r.x, y: r.y, w: r.width, h: r.height } : null;
    let covered: string | null = null;
    if (box) {
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      if (hit && hit !== el && !el.contains(hit)) {
        covered = `${hit.tagName.toLowerCase()}${hit.id ? `#${hit.id}` : ""}${hit.getAttribute("data-demo") ? `[data-demo="${hit.getAttribute("data-demo")}"]` : ""}`;
      }
    }
    return { matches: all.length, count: 1, hidden: null, kind, box, covered, focused: document.activeElement === el };
  };

  const api: RecorderApi = {
    step,
    touch: () => { dirty = true; },
    query,
    badSelector: (selectors) => selectors.findIndex((s) => {
      try { document.querySelector(s); return false; } catch { return true; }
    }),
    pendingTimer: (withinMs) => {
      let next: Timer | null = null;
      for (const t of timers.values()) if (t.due - vnow <= withinMs && (!next || t.due < next.due)) next = t;
      return next ? { inMs: next.due - vnow, interval: next.interval !== null } : null;
    },
    yieldTasks: async () => {
      for (let i = 0; i < 2; i++) await new Promise<void>((r) => nativeSetTimeout(r, 0));
      await new Promise<void>((r) => nativeRaf(() => r()));
    },
    now: () => vnow,
    caretAnimationSupported: CSS.supports("caret-animation", "manual"),
  };
  Object.defineProperty(window, "__demoRecorder", { value: api, enumerable: false });
}
