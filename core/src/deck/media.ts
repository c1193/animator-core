// Deck assets at build: the file-valued fields of a loaded deck become what the browser bundle needs.
// Node code. A picture becomes an ImageRef (the file is copied to media/<sha8>-<name>, its pixel size read with
// ffprobe); an .svg under an `icon` field becomes its markup (the kit draws it recoloured). Video slides wait for
// the video build (Task 14). The loaded deck is never changed: collectStrings reads it after this runs.
import { statSync } from "node:fs";
import { basename, extname } from "node:path";
import { run } from "../audio/probe.ts";
import type { DeckData, ImageRef, SlideData } from "./runtime/types.ts";
import { eachAt, LAYOUT_FILES, type LoadedDeck } from "./spec.ts";

export interface ResolvedAssets { slides: SlideData[]; brand?: DeckData["brand"]; copies: { from: string; to: string }[] }

/** Picture types the browser draws as an <image>. */
const IMAGE_EXTS = [".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"];

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

async function pixelSize(file: string): Promise<{ w: number; h: number }> {
  const { stdout } = await run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height",
    "-of", "csv=p=0", file]);
  const [w, h] = stdout.trim().split(",").map(Number);
  if (!(w! > 0 && h! > 0)) throw new Error("ffprobe found no picture size");
  return { w: w!, h: h! };
}

/** media/<first 8 hex of the sha256 of the bytes>-<file name>, the name cut down to characters safe in a relative URL. */
async function mediaName(file: string): Promise<string> {
  const sha = new Bun.CryptoHasher("sha256").update(await Bun.file(file).arrayBuffer()).digest("hex");
  return `media/${sha.slice(0, 8)}-${basename(file).replace(/[^A-Za-z0-9._-]+/g, "_")}`;
}

/** Replaces file-valued params: images → ImageRef (copied to media/<sha8>-<name>, size from ffprobe); .svg under an `icon` field → its markup. */
export async function resolveAssets(deck: LoadedDeck): Promise<ResolvedAssets> {
  const images = new Map<string, ImageRef>();
  const icons = new Map<string, string>();
  const copies = new Map<string, string>();

  /** `where` names the field in messages: `slide "fig": src`, `meta.brand.logo`. */
  async function image(file: string, where: string): Promise<ImageRef> {
    const seen = images.get(file);
    if (seen) return seen;
    if (!isFile(file)) throw new Error(`${where}: file not found: ${file}`);
    const ext = extname(file).toLowerCase();
    if (!IMAGE_EXTS.includes(ext)) throw new Error(`${where}: not a picture (${IMAGE_EXTS.join(" ")}): ${file}`);
    let size: { w: number; h: number };
    try {
      size = await pixelSize(file);
    } catch (e) {
      throw new Error(`${where}: cannot read the picture size of ${file}: ${message(e)}`, { cause: e });
    }
    const to = await mediaName(file);
    copies.set(to, file);
    const ref: ImageRef = { url: `./${to}`, ...size };
    images.set(file, ref);
    return ref;
  }

  async function icon(file: string, where: string): Promise<string> {
    const seen = icons.get(file);
    if (seen !== undefined) return seen;
    if (!isFile(file)) throw new Error(`${where}: file not found: ${file}`);
    if (extname(file).toLowerCase() !== ".svg") throw new Error(`${where}: an icon must be an .svg file, got ${file}`);
    const markup = await Bun.file(file).text();
    if (!/<svg[\s>]/i.test(markup)) throw new Error(`${where}: not an SVG (no <svg> element): ${file}`);
    icons.set(file, markup);
    return markup;
  }

  const slides: SlideData[] = [];
  for (const spec of deck.spec.slides) {
    const { scene: _scene, layout, params, ...common } = spec;
    if (layout === "video") throw new Error(`slide "${spec.id}": video slides need the video build (not available yet)`);
    const slide: SlideData = { ...common, layout: layout ?? "scene", params: structuredClone(params) };
    const fields: { holder: Record<string, unknown>; key: string; at: string }[] = [];
    for (const path of layout ? LAYOUT_FILES[layout] : []) {
      eachAt(slide.params, path, "", (holder, key, at) => fields.push({ holder, key, at }));
    }
    for (const { holder, key, at } of fields) {
      const file = holder[key] as string;
      const where = `slide "${spec.id}": ${at}`;
      holder[key] = key === "icon" ? await icon(file, where) : await image(file, where);
    }
    slides.push(slide);
  }

  let brand: DeckData["brand"];
  const b = deck.spec.meta.brand;
  if (b) {
    brand = {};
    if (b.logo !== undefined) brand.logo = await image(b.logo, "meta.brand.logo");
    if (b.footer !== undefined) brand.footer = b.footer;
  }
  return { slides, ...(brand ? { brand } : {}), copies: [...copies].map(([to, from]) => ({ from, to })) };
}
