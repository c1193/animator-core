// A sequence whose mount throws: the render must fail loudly, never produce a video.
export function mount(): never {
  throw new Error("render-broken fixture: mount exploded");
}
