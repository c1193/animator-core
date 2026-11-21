import { test, expect } from "bun:test";
import { gsapDriver } from "../../src/deck/runtime/driver.ts";
import { gsap } from "../../src/kit/util.ts";

const timeline = () => {
  const tl = gsap.timeline({ paused: true });
  tl.to({}, { duration: 3 });
  return tl;
};

test("settle pauses the timeline and shows that time at once", async () => {
  const tl = timeline();
  tl.paused(false);
  await gsapDriver(tl).settle(1.5);
  expect(tl.paused()).toBe(true);
  expect(tl.time()).toBe(1.5);
});

test("playTo the time the timeline is already at resolves at once", async () => {
  const tl = timeline();
  tl.time(2);
  let done = false;
  const p = gsapDriver(tl).playTo(2).then(() => { done = true; });
  await Promise.resolve();
  expect(done).toBe(true);
  await p;
});

/** The tweens driving `tl` (tweenTo targets the timeline itself); a killed tween leaves the list. */
const drivers = (tl: ReturnType<typeof timeline>) => gsap.getTweensOf(tl);

test("cancel stops a playTo where it is and resolves it", async () => {
  const tl = timeline();
  const d = gsapDriver(tl);
  const p = d.playTo(2);
  expect(drivers(tl)).toHaveLength(1);
  const at = tl.time();
  d.cancel();
  await p;                                  // resolved by cancel, not by the ticker
  expect(drivers(tl)).toHaveLength(0);      // killed: no later tick can move the timeline on
  expect(tl.time()).toBe(at);
  expect(tl.paused()).toBe(true);
});

test("settle during a playTo cancels it first", async () => {
  const tl = timeline();
  const d = gsapDriver(tl);
  const p = d.playTo(2);
  expect(drivers(tl)).toHaveLength(1);
  await d.settle(0.5);
  await p;
  expect(drivers(tl)).toHaveLength(0);      // the settled frame cannot drift toward 2
  expect(tl.time()).toBe(0.5);
});
