// 2D camera over a sequence's world element.
// GSAP tweens a proxy {x, y, zoom}; the proxy's setters write the transform. Setters run on every
// render regardless of suppressEvents (GSAP's default seek(t) and some HyperFrames seek paths
// suppress onUpdate), so the transform is always a function of timeline time.
import type { gsap } from "gsap";
import type { Camera, Pose } from "./types.ts";

export function createCamera(world: HTMLElement, size: { w: number; h: number }): Camera {
  // Start at the identity view: world point at stage centre, zoom 1.
  const pose: Pose = { x: size.w / 2, y: size.h / 2, zoom: 1 };
  const write = () => {
    world.style.transform = `translate(${size.w / 2 - pose.x * pose.zoom}px, ${size.h / 2 - pose.y * pose.zoom}px) scale(${pose.zoom})`;
  };
  const proxy = {
    get x() { return pose.x; },
    set x(v: number) { pose.x = v; write(); },
    get y() { return pose.y; },
    set y(v: number) { pose.y = v; write(); },
    get zoom() { return pose.zoom; },
    set zoom(v: number) { pose.zoom = v; write(); },
  };
  world.style.transformOrigin = "0 0";
  write();
  return {
    to(tl: gsap.core.Timeline, at: number, to: Pose, duration: number, ease = "power2.inOut") {
      tl.to(proxy, { x: to.x, y: to.y, zoom: to.zoom, duration, ease }, at);
    },
    set(p: Pose) {
      pose.x = p.x;
      pose.y = p.y;
      pose.zoom = p.zoom;
      write();
    },
  };
}
