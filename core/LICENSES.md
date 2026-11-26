# License register (core)

Every npm/Python dependency, font, icon and audio asset used by `core/` is listed here, one row per item.
Licenses were looked up at the source (npm registry JSON `license` field, PyPI `license_expression`, repo LICENSE files, Google Fonts `METADATA.pb` + `OFL.txt`, the Debian copyright file).
Versions are the ones resolved in the lockfiles on the check date.

Spec §6.6 rule: core may bundle only assets whose license allows redistribution. Restricted assets (unDraw) and trademarks (logos) stay in `project/`.

## npm (core/package.json)

| item | source URL | license | checked date |
|---|---|---|---|
| gsap 3.15.1 (dependency). Also covers the vendored copy `test/fixtures/skeleton/gsap.min.js` | https://www.npmjs.com/package/gsap · https://gsap.com/standard-license | GSAP Standard "No Charge" License (Webflow), not OSI. See note 1 | 2026-11-15 |
| hyperframes 0.9.48 (dependency) | https://www.npmjs.com/package/hyperframes · https://github.com/heygen-com/hyperframes/blob/main/LICENSE | Apache-2.0 | 2026-11-15 |
| yaml 2.9.1 (dependency, `^2.8.0`) | https://www.npmjs.com/package/yaml · https://github.com/eemeli/yaml | ISC | 2026-11-15 |
| happy-dom 20.14.6 (devDependency) | https://www.npmjs.com/package/happy-dom · https://github.com/capricorn86/happy-dom | MIT | 2026-11-15 |
| @happy-dom/global-registrator 20.14.6 (devDependency) | https://www.npmjs.com/package/@happy-dom/global-registrator · https://github.com/capricorn86/happy-dom | MIT | 2026-11-15 |
| @types/bun 1.4.4 (devDependency) | https://www.npmjs.com/package/@types/bun · https://github.com/DefinitelyTyped/DefinitelyTyped | MIT | 2026-11-15 |
| puppeteer-core 24.43.1 (devDependency) | https://www.npmjs.com/package/puppeteer-core · https://github.com/puppeteer/puppeteer/blob/main/LICENSE | Apache-2.0 | 2026-11-15 |

## Python (core/python/pyproject.toml)

| item | source URL | license | checked date |
|---|---|---|---|
| pythainlp 5.4.0 (project dependency) | https://pypi.org/project/pythainlp/5.4.0/ · https://github.com/PyThaiNLP/pythainlp/blob/dev/LICENSE | Apache-2.0 (PyPI `license` field empty; `license_expression` and repo LICENSE both Apache-2.0) | 2026-11-15 |
| pytest 9.2.0 (dev group, `>=8`) | https://pypi.org/project/pytest/9.2.0/ · https://github.com/pytest-dev/pytest | MIT | 2026-11-15 |

## Fonts (core/fonts, bundled)

Each family's OFL text sits next to its files as `fonts/OFL-<Family>.txt`. Bracketed upstream filenames were renamed (file content unchanged) to avoid glob/URL escaping in the composition writer and the HyperFrames HTTP server.

| item | source URL | license | checked date |
|---|---|---|---|
| Anuphan-wght.ttf: Anuphan variable, wght 100–700, display face. Upstream name `Anuphan[wght].ttf`. © 2019 The Anuphan Project Authors (Cadson Demak) | https://github.com/google/fonts/tree/main/ofl/anuphan (upstream https://github.com/cadsondemak/Anuphan) | OFL-1.1 (`fonts/OFL-Anuphan.txt`) | 2026-11-15 |
| IBMPlexSansThai-Regular.ttf: IBM Plex Sans Thai 400, body face. © IBM Corp. | https://github.com/google/fonts/tree/main/ofl/ibmplexsansthai | OFL-1.1 with Reserved Font Name "Plex" (`fonts/OFL-IBMPlexSansThai.txt`). See note 2 | 2026-11-15 |
| IBMPlexSansThai-SemiBold.ttf: IBM Plex Sans Thai 600, body face | https://github.com/google/fonts/tree/main/ofl/ibmplexsansthai | OFL-1.1 with Reserved Font Name "Plex". See note 2 | 2026-11-15 |
| IBMPlexSansThai-Bold.ttf: IBM Plex Sans Thai 700, body face | https://github.com/google/fonts/tree/main/ofl/ibmplexsansthai | OFL-1.1 with Reserved Font Name "Plex". See note 2 | 2026-11-15 |
| NotoSansThai-wdth-wght.ttf: Noto Sans Thai variable, wdth 62.5–100, wght 100–900, fallback face. Upstream name `NotoSansThai[wdth,wght].ttf`. © 2022 The Noto Project Authors | https://github.com/google/fonts/tree/main/ofl/notosansthai (upstream https://github.com/notofonts/thai) | OFL-1.1 (`fonts/OFL-NotoSansThai.txt`) | 2026-11-15 |
| Kanit-Regular.ttf, Kanit-Medium.ttf, Kanit-SemiBold.ttf, Kanit-Bold.ttf: Kanit 400, 500, 600, 700, the live deck face (`tokens/deck.css`). © 2020 The Kanit Project Authors (Cadson Demak) | https://github.com/google/fonts/tree/main/ofl/kanit (upstream https://github.com/cadsondemak/kanit) | OFL-1.1 (`fonts/OFL-Kanit.txt`) | 2026-11-22 |

## Test fixtures (not shipped in renders)

| item | source URL | license | checked date |
|---|---|---|---|
| NotoSansThai-wdth-wght.ttf copy (`test/fixtures/skeleton/`, Task 1B skeleton; replaced Loma.ttf on 2026-11-15) | same as core/fonts Noto Sans Thai row | OFL-1.1 | 2026-11-15 |

## Icons, SVG, audio

Add a row per set/file when one lands (spec §6.6).

| item | source URL | license | checked date |
|---|---|---|---|
| Fluent Emoji, flat style: 19 pictures under `test/fixtures/deck/gallery/assets/icons/` and the three that make up `test/fixtures/deck/gallery/assets/running-hot.svg` (gear, thermometer, warning). **Modified:** recoloured to the deck palette, and `running-hot.svg` is a composition of its three. © Microsoft Corporation | https://github.com/microsoft/fluentui-emoji (fetched as SVG from the Iconify set `fluent-emoji-flat`, https://icon-sets.iconify.design/fluent-emoji-flat/) | MIT (`test/fixtures/deck/gallery/assets/icons/LICENSE-fluent-emoji.txt`, the upstream LICENSE file unchanged) | 2026-11-23 |
| Fluent Emoji, flat style: the three figures of the kit's cast (`office-worker-medium`, `woman-office-worker-medium`, `man-office-worker-medium`), held as markup strings in `src/kit/pieces/figures.ts`. **Unmodified:** each string is the SVG the Iconify API served for its icon on 2026-11-26, byte for byte (`test/kit/pieces-cast.test.ts` pins their sha256); they are recoloured only when drawn. © Microsoft Corporation | https://github.com/microsoft/fluentui-emoji (fetched as SVG from the Iconify set `fluent-emoji-flat`, https://api.iconify.design/fluent-emoji-flat/office-worker-medium.svg and its two neighbours) | MIT (`kit/assets/LICENSE-fluent-emoji.txt`, the upstream LICENSE file unchanged) | 2026-11-26 |
| `test/fixtures/deck/gallery/assets/brand-mark.svg`, `test/fixtures/deck/gallery/assets/screen.svg`: drawn for the gallery fixture (an invented brand mark, a mock screen with no text) | original to this repo | no third-party rights | 2026-11-23 |
| `test/fixtures/deck/pieces/assets/phone-screen.svg`: drawn for the pieces fixture (a mock phone screen with no text, in the colours of the gallery's `screen.svg`) | original to this repo | no third-party rights | 2026-11-26 |

## Notes

1. **GSAP Standard License.** Free for commercial use. The restriction that matters, quoted from https://gsap.com/standard-license:
   > "Prohibited Uses" means any implementation and/or use of GSAP Products in tools that allow users to build visual animations without code that encourages, induces, or materially assists in creating a solution that competes with Webflow's visual animation building capabilities.

   Section III also says: "You may not: Use any GSAP Products for any Prohibited Uses without prior written consent; Reverse engineer any GSAP Products for the purpose of creating Competitive Products; Remove or alter any proprietary notices or branding from GSAP Products."

   Our reading (not legal advice): animationTool is a code-first pipeline. Agents write HTML/SVG + GSAP, the CLI renders MP4, and there is no visual or no-code builder for users, so it is not a Prohibited Use. **Re-check before building any visual or no-code animation editor on top of core.** Webflow can terminate the license on non-compliance (Section V).
2. **IBM Plex Reserved Font Name "Plex".** Under OFL §3, a Modified Version (including subsetting or format conversion) cannot keep the name "Plex". The files are bundled unmodified. If G3 wants subsets or WOFF2, they must be renamed or the static files kept as-is.
3. The Task 1B skeleton fixture originally used TLWG Loma (GPL-2.0-or-later with Font exception); it was replaced by the OFL Noto Sans Thai file so this register has no copyleft items.
