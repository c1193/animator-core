// Builds the paused master timeline from sequence modules + captions.
// Knows nothing about the renderer: the generated entry (Task 11) registers `handle.master`.
import { gsap } from "gsap";
import { audit } from "./audit.ts";
import { createCamera } from "./camera.ts";
import { createCaptionsLayer } from "./captions-layer.ts";
import { createTextHelper } from "./thai-spans.ts";
import type { ComposedHandle, CompositionData, SequenceCtx, SequenceModule } from "./types.ts";

/** Bundled faces (core/fonts/fonts.css). Loaded explicitly: fonts.ready alone resolves before lazy faces load. */
export const FONT_FACES = [
  '400 16px "IBM Plex Sans Thai"',
  '600 16px "IBM Plex Sans Thai"',
  '700 16px "IBM Plex Sans Thai"',
  '600 16px "Anuphan"',
  '400 16px "Noto Sans Thai"',
];
/** Seconds a `fade` transition takes on each side of the cut. */
const FADE = 0.4;

type AnimtoolGlobal = { __animtool?: ComposedHandle | { error: string } };

async function fontsLoaded(doc: Document): Promise<void> {
  const fonts = doc.fonts as FontFaceSet | undefined;
  if (!fonts) throw new Error("document.fonts unavailable: cannot guarantee fonts are loaded before the first frame");
  if (typeof fonts.load === "function") await Promise.all(FONT_FACES.map((f) => fonts.load(f)));
  await fonts.ready;
}

/** Nested timelines must be unpaused before they are added, or their start time shifts. */
function nest(master: gsap.core.Timeline, tl: gsap.core.Timeline, at: number) {
  tl.paused(false);
  master.add(tl, at);
}

export async function startComposition(
  stage: HTMLElement,
  data: CompositionData,
  modules: SequenceModule[],
): Promise<ComposedHandle> {
  const g = window as unknown as AnimtoolGlobal;
  try {
    const doc = stage.ownerDocument;
    await fontsLoaded(doc);
    if (modules.length !== data.sequences.length) {
      throw new Error(`expected ${data.sequences.length} sequence modules, got ${modules.length}`);
    }
    const { w, h } = data.size;
    const text = createTextHelper(data.segments);
    const master = gsap.timeline({ paused: true });

    const roots = data.sequences.map((s, i) => {
      // Visibility, not display:none: hidden sequences keep layout for measurement and the audit.
      const root = doc.createElement("div");
      root.className = "seq";
      root.dataset.seq = s.id;
      root.style.cssText = `position:absolute;left:0;top:0;width:${w}px;height:${h}px;overflow:hidden;visibility:hidden`;
      const world = doc.createElement("div");
      world.className = "world";
      world.style.cssText = `position:absolute;left:0;top:0;width:${w}px;height:${h}px`;
      root.append(world);
      stage.append(root);

      const ctx: SequenceCtx = {
        duration: s.duration, cues: s.cues, beats: s.beats, aspect: data.aspect, size: data.size,
        text, camera: createCamera(world, data.size), gsap,
      };
      const tl = modules[i]!.mount(world, ctx);
      if (!tl || typeof tl.duration !== "function") throw new Error(`sequence ${s.id}: mount must return a GSAP timeline`);
      const got = tl.duration();
      if (Math.abs(got - s.duration) > 1 / data.fps + 1e-9) {
        throw new Error(`sequence ${s.id} duration ${got}s does not match planned ${s.duration}s (tolerance 1/${data.fps}s)`);
      }
      for (const [name, at] of Object.entries(s.cues)) tl.addLabel(`cue:${name}`, at);
      for (const b of s.beats) tl.addLabel(`beat:${b.id}`, b.start);
      nest(master, tl, s.start);
      return root;
    });

    // Sequence visibility and fades as a pure function of time (seek-correct both ways, events or not).
    const last = data.sequences.length - 1;
    const direct = (t: number) => {
      data.sequences.forEach((s, i) => {
        const end = s.start + s.duration;
        const on = t >= s.start && (t < end || (i === last && t <= end));
        let opacity = 1;
        if (s.transitionOut === "fade") opacity = Math.min(opacity, (end - t) / FADE);
        if (i > 0 && data.sequences[i - 1]!.transitionOut === "fade") opacity = Math.min(opacity, (t - s.start) / FADE);
        // Opacity 0 as well: a descendant with visibility:visible would show through a hidden root.
        const root = roots[i]!;
        root.style.visibility = on ? "visible" : "hidden";
        root.style.opacity = on ? String(Math.max(0, Math.min(1, opacity))) : "0";
      });
    };
    let time = 0;
    const director = { get t() { return time; }, set t(v: number) { time = v; direct(v); } };
    master.fromTo(director, { t: 0 }, { t: data.duration, duration: data.duration, ease: "none", immediateRender: false }, 0);

    const captions = createCaptionsLayer(doc, data.captions, { duration: data.duration, size: data.size });
    stage.append(captions.el);
    nest(master, captions.timeline, 0);

    // A fresh timeline does not render on seek(0): write the t=0 state explicitly.
    direct(0);
    captions.apply(0);

    const handle: ComposedHandle = {
      master,
      duration: data.duration,
      // Same call a HyperFrames render seek makes: totalTime(t) with events not suppressed.
      seek(t: number) { master.totalTime(t, false); },
      audit: (t: number) => audit(t, stage),
    };
    g.__animtool = handle;
    return handle;
  } catch (e) {
    g.__animtool = { error: e instanceof Error ? e.message : String(e) };
    throw e;
  }
}
