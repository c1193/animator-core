// Asset imports in kit and sequence code. The composition bundle (render/write.ts) loads .svg as
// text (inline, recolourable markup) and .png/.webp/.jpg with the "file" loader (copied into the
// build dir; the import evaluates to a relative "./name-hash.ext" URL).
declare module "*.svg" {
  const markup: string;
  export default markup;
}
declare module "*.png" {
  const url: string;
  export default url;
}
declare module "*.webp" {
  const url: string;
  export default url;
}
declare module "*.jpg" {
  const url: string;
  export default url;
}
