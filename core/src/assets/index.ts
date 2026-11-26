// Asset pipeline (Node side): fetch + cache icons/emoji into a project's assets/ dir with provenance.
// No `anim` command calls addAssets yet; `anim deck icons` uses its fetch, cache, lock and register helpers, and
// palette.ts for the deck's colours.
export {
  addAssets, parseAssetId, fluent3dCandidates,
  cachedGet, cachePath, iconifySet, iconifySvg, iconifySvgUrl, readLock, lockText, licensesHeader, licenseRow,
  ICONIFY_API, FLUENT_REPO_RAW, FLUENT_LICENSE_URL, LOCK_FILE, LICENSES_FILE, DEFAULT_ALLOWED,
  type AddAssetsOpts, type AddAssetsResult, type AssetsLock, type LockEntry, type LicenseCheck, type IconifySetInfo,
} from "./add.ts";
export {
  readPalette, resolveColor, nearestColor, hexToOklab, oklabToHex, mixOklab, normHex, refText,
  STAGE_SELECTOR, type Palette, type PaletteEntry, type ColorRef,
} from "./palette.ts";
