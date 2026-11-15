// Asset pipeline (Node side): fetch + cache icons/emoji into a project's assets/ dir with provenance.
// Task 14's CLI may wire `anim assets add <prefix:name>…` to addAssets.
export {
  addAssets, parseAssetId, fluent3dCandidates,
  ICONIFY_API, FLUENT_REPO_RAW, FLUENT_LICENSE_URL, LOCK_FILE, LICENSES_FILE, DEFAULT_ALLOWED,
  type AddAssetsOpts, type AddAssetsResult, type AssetsLock, type LockEntry, type LicenseCheck,
} from "./add.ts";
