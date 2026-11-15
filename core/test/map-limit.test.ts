import { test, expect } from "bun:test";
import { mapLimit, settleAll } from "../src/util/map-limit.ts";

test("mapLimit: results in input order, at most `limit` in flight", async () => {
  let inFlight = 0, max = 0;
  const r = await mapLimit([30, 10, 20, 5, 15], 2, async (ms) => {
    max = Math.max(max, ++inFlight);
    await Bun.sleep(ms);
    inFlight--;
    return ms * 2;
  });
  expect(r).toEqual([60, 20, 40, 10, 30]);
  expect(max).toBe(2);
});

test("mapLimit: after a failure no new item starts, in-flight items settle, then it rejects with the first error", async () => {
  const started: number[] = [], finished: number[] = [];
  const p = mapLimit([0, 1, 2, 3, 4], 3, async (i) => {
    started.push(i);
    if (i === 0) { await Bun.sleep(5); throw new Error("boom 0"); }
    if (i === 1) { await Bun.sleep(15); throw new Error("boom 1"); }
    await Bun.sleep(40);
    finished.push(i);
    return i;
  });
  await expect(p).rejects.toThrow("boom 0");
  expect(started).toEqual([0, 1, 2]); // 3 and 4 never start
  expect(finished).toEqual([2]); // the in-flight item finished before the rejection
});

test("settleAll: like Promise.all, but waits for every promise to settle before rejecting with the first failure", async () => {
  expect(await settleAll([Promise.resolve(1), Promise.resolve("a")])).toEqual([1, "a"]);
  let slowDone = false;
  const slow = Bun.sleep(30).then(() => { slowDone = true; return 1; });
  await expect(settleAll([slow, Promise.reject(new Error("fast fail"))])).rejects.toThrow("fast fail");
  expect(slowDone).toBe(true);
});
