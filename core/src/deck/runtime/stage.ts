// Live deck stage: a fixed 1920×1080 #stage scaled to fit the window, the shared background, and one
// .seq > .world per mounted slide. Browser code. The player decides which slide is visible.

/** Scale and offset that show the whole stage inside `win`, centred (letterbox or pillarbox). Never 0 or NaN. */
export function fit(win: { w: number; h: number }, stage: { w: number; h: number } = { w: 1920, h: 1080 }): { scale: number; x: number; y: number } {
  const s = Math.min(win.w / stage.w, win.h / stage.h);
  const scale = Number.isFinite(s) && s > 0 ? s : MIN_SCALE;
  const off = (room: number, len: number) => (Number.isFinite(room) ? Math.round((room - len * scale) / 2) : 0);
  return { scale, x: off(win.w, stage.w), y: off(win.h, stage.h) };
}
/** Used when the window has no size (minimised, not laid out yet). */
const MIN_SCALE = 0.01;

export interface Stage {
  el: HTMLElement;
  /** Appends a hidden `.seq[data-seq=id]` with its `.world`. */
  addSlide(id: string): { root: HTMLElement; world: HTMLElement };
  removeSlide(id: string): void;
  /** Black screen over everything (B or .). */
  setBlank(on: boolean): void;
  /** Re-fits the stage to the window (also runs on every window resize). */
  relayout(): void;
}

export function createStage(host: HTMLElement, size: { w: number; h: number }): Stage {
  const doc = host.ownerDocument;
  const win = doc.defaultView!;
  host.classList.add("deck-host");

  const el = doc.createElement("div");
  el.id = "stage";
  el.style.width = `${size.w}px`;
  el.style.height = `${size.h}px`;
  const bg = doc.createElement("div");
  bg.className = "deck-bg";
  el.append(bg);
  // outside #stage: covers the letterbox too
  const blank = doc.createElement("div");
  blank.className = "deck-blank";
  blank.style.display = "none";
  host.append(el, blank);

  const relayout = () => {
    const f = fit({ w: win.innerWidth, h: win.innerHeight }, size);
    el.style.transform = `translate(${f.x}px, ${f.y}px) scale(${f.scale})`;
  };
  win.addEventListener("resize", relayout);
  relayout();

  const slideEl = (id: string) => [...el.querySelectorAll<HTMLElement>(":scope > .seq")].find((s) => s.dataset.seq === id);
  return {
    el,
    addSlide(id) {
      const root = doc.createElement("div");
      root.className = "seq";
      root.dataset.seq = id;
      root.style.cssText = `width:${size.w}px;height:${size.h}px;visibility:hidden;opacity:0`;
      const world = doc.createElement("div");
      world.className = "world";
      world.style.cssText = `width:${size.w}px;height:${size.h}px`;
      root.append(world);
      el.append(root);
      return { root, world };
    },
    removeSlide(id) {
      slideEl(id)?.remove();
    },
    setBlank(on) {
      blank.style.display = on ? "block" : "none";
    },
    relayout,
  };
}
