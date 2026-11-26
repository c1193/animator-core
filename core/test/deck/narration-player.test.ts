// The narration player (core/src/deck/narration/runtime/player.ts) on the fake clock and fake audio elements of
// ./narration/fakes.ts: one clip at a time, how a clip ends, what play() reports, fades, the sentence being said,
// preloading, the volume and where it is kept, and the refusal of clips voiced from other words than the build's
// script.
import { beforeEach, describe, expect, test } from "bun:test";
import { createMaster, createNarration, storeOf, VOLUME_KEY, type Narration } from "../../src/deck/narration/runtime/player.ts";
import type { Manifest } from "../../src/deck/narration/script.ts";
import { FakeAudio, fakeClock, flush, manifestOf, memoryStore, type FakeClock } from "./narration/fakes.ts";

let clock: FakeClock;
let n: Narration;
const { manifest, lengths, sent } = manifestOf({
  "open/1": { len: 3, sentences: 3 },
  "open/2": { len: 2 },
  "steps/3": { len: 4, sentences: 2 },
});

function make(o: { load?: () => Promise<unknown>; vol?: number; sent?: Record<string, string> } = {}): Narration {
  return createNarration({
    load: (o.load ?? (() => Promise.resolve(manifest))) as () => Promise<Manifest>,
    base: "http://127.0.0.1:4173/voice/",
    audio: () => new FakeAudio(clock, lengths),
    timers: clock,
    master: createMaster(null, o.vol ?? 0.5),
    sent: o.sent ?? sent,
  });
}

beforeEach(async () => {
  clock = fakeClock();
  FakeAudio.all = [];
  FakeAudio.refuse = null;
  n = make();
  expect(await n.ready()).toBe(true);
});

describe("play", () => {
  test("a clip plays at the set volume until its element fires ended", async () => {
    const r = n.play("open/1");
    await clock.advance(10);
    expect(FakeAudio.sounding()).toHaveLength(1);
    expect(FakeAudio.sounding()[0]!.src).toBe("http://127.0.0.1:4173/voice/open-1.mp3");
    expect(FakeAudio.sounding()[0]!.volume).toBe(0.5);
    await clock.advance(3000);
    expect(await r).toBe("ended");
    expect(n.playing()).toBe(false);
    expect(n.position()).toBeNull();
  });

  test("a key with no clip in the manifest comes back missing and makes no element", async () => {
    expect(await n.play("nope/1")).toBe("missing");
    expect(FakeAudio.all).toHaveLength(0);
  });

  test("a play the browser refuses is blocked; any other failure to start is missing", async () => {
    FakeAudio.refuse = "NotAllowedError";
    const r = n.play("open/1");
    await clock.advance(1);
    expect(await r).toBe("blocked");
    expect(n.playing()).toBe(false);
    FakeAudio.refuse = "NotSupportedError";
    const r2 = n.play("open/2");
    await clock.advance(1);
    expect(await r2).toBe("missing");
  });

  test("an error event while a clip plays makes it missing", async () => {
    const r = n.play("open/1");
    await clock.advance(500);
    FakeAudio.sounding()[0]!.fire("error");
    expect(await r).toBe("missing");
  });

  test("a clip that is short of data and stops moving is missing after 6 s", async () => {
    const r = n.play("open/1");
    await clock.advance(5);
    const a = FakeAudio.sounding()[0]!;
    a.starved = true;
    a.pause(); // frozen from here on: no movement, no end
    await clock.advance(6100);
    expect(await r).toBe("missing");
  });

  test("a clip that has its data but whose time stands still (a slow sound device) is left alone", async () => {
    const r = n.play("open/1");
    await clock.advance(5);
    const a = FakeAudio.sounding()[0]!;
    a.pause();
    let out: string | null = null;
    r.then((x) => { out = x; });
    await clock.advance(20_000);
    expect(out).toBeNull();
    expect(n.playing()).toBe(true);
  });

  test("a second play fades the first out over 40 ms before it starts, so the two never overlap", async () => {
    const r1 = n.play("open/1");
    await clock.advance(500);
    const r2 = n.play("open/2");
    expect(await r1).toBe("stopped");
    let most = 0;
    for (let i = 0; i < 10; i++) {
      await clock.advance(10);
      most = Math.max(most, FakeAudio.sounding().length);
    }
    expect(most).toBe(1);
    expect(FakeAudio.sounding()[0]!.src).toEndWith("open-2.mp3");
    await clock.advance(3000);
    expect(await r2).toBe("ended");
  });

  test("three plays at once: only the last is heard", async () => {
    const a = n.play("open/1");
    const b = n.play("open/2");
    const c = n.play("steps/3");
    expect(await a).toBe("stopped");
    expect(await b).toBe("stopped");
    await clock.advance(100);
    expect(FakeAudio.sounding().map((x) => x.src.split("/").pop())).toEqual(["steps-3.mp3"]);
    await clock.advance(5000);
    expect(await c).toBe("ended");
  });

  test("a play from sentence k starts at the time that sentence begins", async () => {
    const r = n.play("open/1", 2);
    await clock.advance(1);
    expect(n.position()).toEqual({ key: "open/1", sentence: 2 });
    expect(FakeAudio.sounding()[0]!.currentTime).toBeCloseTo(manifest["open/1"]!.sentences[2]!.t, 2);
    await clock.advance(2000);
    expect(await r).toBe("ended");
  });
});

describe("stop", () => {
  test("turns the clip down over the given time, then lets the element go", async () => {
    n.play("open/1");
    await clock.advance(500);
    const a = FakeAudio.sounding()[0]!;
    n.stop(150);
    expect(n.playing()).toBe(false);
    await clock.advance(70);
    expect(a.paused).toBe(false);
    expect(a.volume).toBeGreaterThan(0);
    expect(a.volume).toBeLessThan(0.5);
    await clock.advance(100);
    expect(a.paused).toBe(true);
    expect(a.src).toBe("");
  });

  test("in silence it is harmless", () => {
    expect(() => n.stop()).not.toThrow();
  });
});

describe("position", () => {
  test("moves from sentence to sentence and tells every listener", async () => {
    const seen: (string | null)[] = [];
    n.on((p) => seen.push(p ? `${p.key}#${p.sentence}` : null));
    n.play("open/1");
    await clock.advance(3500);
    expect(seen).toEqual(["open/1#0", "open/1#1", "open/1#2", null]);
  });
});

describe("preload", () => {
  test("the element made by a preload is the one that then plays", async () => {
    n.preload("open/2");
    expect(FakeAudio.all).toHaveLength(1);
    const pre = FakeAudio.all[0]!;
    expect(pre.preload).toBe("auto");
    n.play("open/2");
    await clock.advance(10);
    expect(FakeAudio.sounding()).toEqual([pre]);
  });

  test("no more than three wait at a time: a fourth lets the oldest go", async () => {
    const four = manifestOf({ "a/1": { len: 1 }, "b/1": { len: 1 }, "c/1": { len: 1 }, "d/1": { len: 1 } });
    const m = make({ load: () => Promise.resolve(four.manifest), sent: four.sent });
    await m.ready();
    for (const k of ["a/1", "b/1", "c/1"]) m.preload(k);
    const first = FakeAudio.all[0]!;
    expect(first.src).not.toBe("");
    m.preload("d/1");
    expect(first.src).toBe("");
    expect(FakeAudio.all.filter((a) => a.src !== "")).toHaveLength(3);
  });
});

describe("volume", () => {
  test("setVolume reaches the clip that plays, and a fade scales with it", async () => {
    n.play("open/1");
    await clock.advance(10);
    const a = FakeAudio.sounding()[0]!;
    n.setVolume(0.8);
    expect(n.volume()).toBe(0.8);
    expect(a.volume).toBe(0.8);
    n.stop(100);
    await clock.advance(50);
    expect(a.volume).toBeGreaterThan(0.3);
    expect(a.volume).toBeLessThan(0.5);
    n.setVolume(0.4);
    expect(a.volume).toBeLessThan(0.25);
  });

  test("the volume is saved in its store and kept between 0 and 1; a store that throws is treated as none", () => {
    const s = memoryStore("0.3");
    const m = createMaster(s);
    expect(m.value()).toBe(0.3);
    m.set(2);
    expect(m.value()).toBe(1);
    expect(s.v).toBe("1");
    expect(createMaster(memoryStore(null)).value()).toBe(0.5);
    expect(createMaster(memoryStore("loud")).value()).toBe(0.5);
    const broken = { get(): string { throw new Error("SecurityError"); }, set() { throw new Error("SecurityError"); } };
    const b = createMaster(broken);
    expect(b.value()).toBe(0.5);
    expect(() => b.set(0.2)).not.toThrow();
    expect(b.value()).toBe(0.2);
  });

  test("storeOf keeps the volume in the given window's localStorage under its own key", () => {
    const data = new Map<string, string>();
    const ls = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } } as unknown as Storage;
    const win = { localStorage: ls };
    expect(VOLUME_KEY).toBe("deck-narration.volume");
    const m = createMaster(storeOf(win));
    expect(m.value()).toBe(0.5);
    m.set(0.7);
    expect([...data]).toEqual([[VOLUME_KEY, "0.7"]]);
    expect(createMaster(storeOf(win)).value()).toBe(0.7);
  });

  test("storeOf is null for a window that refuses its localStorage, or has none", () => {
    const refusing = Object.defineProperty({}, "localStorage", { get() { throw new Error("SecurityError"); } }) as Pick<Window, "localStorage">;
    expect(storeOf(refusing)).toBeNull();
    expect(storeOf({ localStorage: null } as unknown as Pick<Window, "localStorage">)).toBeNull();
  });

  test("a narration given no volume has its own: two such narrations never share one", async () => {
    const a = createNarration({ load: null, base: "", audio: () => new FakeAudio(clock, {}), timers: clock, sent: {} });
    const b = createNarration({ load: null, base: "", audio: () => new FakeAudio(clock, {}), timers: clock, sent: {} });
    a.setVolume(0.9);
    expect(a.volume()).toBe(0.9);
    expect(b.volume()).toBe(0.5);
  });
});

describe("ready", () => {
  test("with no loader (a page opened from a file) it is false and nothing plays", async () => {
    const off = createNarration({ load: null, base: "", audio: () => new FakeAudio(clock, {}), timers: clock, sent: sent });
    expect(await off.ready()).toBe(false);
    expect(await off.play("open/1")).toBe("missing");
  });

  test("a failed fetch is tried again on the next call; once one works there are no more", async () => {
    let calls = 0;
    let ok = false;
    const m = make({ load: () => { calls++; return ok ? Promise.resolve(manifest) : Promise.reject(new Error("offline")); } });
    expect(await m.ready()).toBe(false);
    ok = true;
    expect(await m.ready()).toBe(true);
    expect(await m.ready()).toBe(true);
    expect(calls).toBe(2);
    expect(m.has("open/1")).toBe(true);
  });

  test("a body that is not a manifest counts as none", async () => {
    expect(await make({ load: () => Promise.resolve([1, 2]) }).ready()).toBe(false);
    expect(await make({ load: () => Promise.resolve({ a: { nope: 1 } }) }).ready()).toBe(false);
    await flush();
  });
});

describe("stale clips: voiced from other words than the build's script", () => {
  test("a clip whose sent hash is not the script's today is refused: no element, no preload, play says stale", async () => {
    const m = make({ sent: { ...sent, "open/2": "sent:reworded" } });
    expect(await m.ready()).toBe(true);
    expect(m.has("open/2")).toBe(false);
    expect(m.clip("open/2")).toBeUndefined();
    expect(m.keys().sort()).toEqual(["open/1", "steps/3"]);
    expect(m.stale()).toEqual(["open/2"]);
    m.preload("open/2");
    expect(FakeAudio.all).toHaveLength(0);
    expect(await m.play("open/2")).toBe("stale");
    await clock.advance(100);
    expect(FakeAudio.all).toHaveLength(0);
    // the rest of the manifest still plays
    const r = m.play("open/1");
    await clock.advance(10);
    expect(FakeAudio.sounding()).toHaveLength(1);
    await clock.advance(3000);
    expect(await r).toBe("ended");
  });

  test("an entry with no sent hash, and one whose key the script no longer has, are stale too", async () => {
    const { sent: _drop, ...noHash } = manifest["open/1"]!;
    const body: Manifest = { ...manifest, "open/1": noHash, "gone/1": { ...manifest["open/2"]!, sent: "sent:gone/1" } };
    const m = make({ load: () => Promise.resolve(body) });
    expect(await m.ready()).toBe(true);
    expect(m.stale()).toEqual(["gone/1", "open/1"]);
    expect(m.keys().sort()).toEqual(["open/2", "steps/3"]);
    expect(await m.play("gone/1")).toBe("stale");
    // a key that is in neither list is still just missing
    expect(await m.play("nope/1")).toBe("missing");
  });

  test("a manifest whose every clip is stale still loads: the page has narration, with nothing it may play", async () => {
    const m = make({ sent: {} });
    expect(await m.ready()).toBe(true);
    expect(m.loaded()).toBe(true);
    expect(m.keys()).toEqual([]);
    expect(m.stale()).toEqual(["open/1", "open/2", "steps/3"]);
  });

  test("a key named like an Object property is not a clip", async () => {
    expect(n.has("constructor")).toBe(false);
    expect(n.clip("toString")).toBeUndefined();
    expect(await n.play("constructor")).toBe("missing");
  });
});
