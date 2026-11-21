// The default slide clock: GSAP moves the slide timeline between holds. Browser code.
// (A video slide brings its own Driver: the <video> element is its clock.)
import type { Timeline } from "../../kit/util.ts";
import type { Driver } from "./types.ts";

export function gsapDriver(tl: Timeline): Driver {
  let flight: { tween: ReturnType<Timeline["tweenTo"]>; done: () => void } | null = null;
  const stop = () => {
    const f = flight;
    flight = null;
    if (!f) return;
    f.tween.kill();
    f.done();
  };
  return {
    playTo(t) {
      stop();
      // tweenTo a time it is already at completes only on the next tick: answer at once
      if (Math.abs(tl.time() - t) < 1e-9) return Promise.resolve();
      return new Promise<void>((resolve) => {
        const tween = tl.tweenTo(t, {
          ease: "none",
          onComplete: () => {
            if (flight?.tween === tween) flight = null;
            resolve();
          },
        });
        flight = { tween, done: resolve };
      });
    },
    settle(t) {
      stop();
      tl.pause().time(t);
      return Promise.resolve();
    },
    cancel: stop,
  };
}
