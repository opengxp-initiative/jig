# Jig mark candidates

Three candidate marks for **Jig**, OpenGxP's second product (AI-built software held to the approved requirement, with the result made checkable). The owner chose **Cradle** on 9 November 2026 (see "Adoption status" at the end); Stop and Gauge are kept as the rejected candidates. All three are drawn on the Pin Needle's grid: a 128-unit canvas, 24-unit stroke, top at y 16, x from 24 to 104, rounded outer corners (radius 24), square inner corners, flat single colour. Each folder holds the 128-unit master (`jig-<name>.svg` teal for light surfaces, `-dark` mint for Ink, `-mono` with `currentColor`) and a pixel-fitted 16-unit version (`jig-<name>-small{,-dark,-mono}.svg`), drawn the same way as `icons/pin-small.svg`. `preview.html` / `preview.png` (1600 × 2779) compare all three with the production Pin and Strata marks at 16, 24, 56 and 256 px on light and Ink, as 20 px product-bar pairs, as signatures, and in a ×8 pixel view of the 16 px versions.

Prototypes I tried and rejected (not delivered): a J with a top jaw closing over the workpiece (read as "a" / "G"), a J whose head carries a square guide bushing (read as "9" / "g"), and a J with a separate pointed locating pin over the lip (read as the Arabic letter nūn, and the point turned it into a hook).

## The three concepts

**Cradle** (`cradle/`). A capital J whose cup is a fixture: the stem and the raised lip are the jaws, and a solid 16-unit square, the workpiece, floats in the cup with equal clearance. Pin's square is an empty counter; Jig's is a solid part held in place. That is the strongest Pin/Jig pairing and the clearest "a jig holds the work" story. It is crisp at 16 px (2×2 workpiece, 1 px clearance) and at 56 px and above. At 20–24 px, where the master is used, the clearance is about 1.25 px and the square softens. It can also read as a U with a dot, or as Arabic nūn.

**Stop** (`stop/`). A capital J cut like a stencil: rail plus a separate square-cut end stop, divided by a square gap. A stencil is itself a jig (a template that guides the tool). It is the plainest, most legible J at every size. Below about 24 px the gap closes and it becomes an ordinary J, so its idea disappears exactly where the Needle keeps its point. Stencil lettering is also generic and carries military and crate associations.

**Gauge** (`gauge/`). A lowercase j whose dot is a full stroke-width square, set at a fixed gap: a gauge block. The descender reaches Pin's needle depth (116), so the pair shares one height. It grows directly out of the square bullet that stands in for Jig on the site today, and it echoes the square i-dot of the Pin wordmark and the nav's square marker. It is the most robust at 16–24 px. On the other hand, it is lowercase beside a capital P, its jig meaning is the least obvious, and the form is generic.

## Ranking

1. **Cradle.** The best brand fit: same capital-letter-plus-mechanical-detail logic as the Needle, the square-inside rule made literal, a positive/negative pairing with Pin's counter, and a meaning that matches the product sentence ("holds the work to the approved requirement"). It is first on the condition that a 24 px optical version is drawn (see below). Without one, the product bar renders it slightly soft.
2. **Gauge.** The safest at small sizes, and continuous with what the site already shows. If small-size crispness matters more than strict sibling logic, choose this. Its weakness is the lowercase letter and a weaker jig story.
3. **Stop.** The cleanest letter, but its distinguishing detail vanishes at product-bar and favicon sizes, and stencil is the least ownable idea.

None of the three reads as a fishing hook: none has a point or a barb, and the only pointed element in the family stays Pin's needle. No trademark search has been done.

## What adoption would take

The website's README says that logos come from the brand system and that the site never redraws them. Adoption therefore starts in the brand source, which lives in the Pin repository (`pin/assets/brand/`, next to this repository under `~/Projects/opengxp/`; the website's `scripts/build_logos.py` finds it through `BRAND_DIR`), not in the website:

1. **Brand source.** Add the chosen geometry to `scripts/build_vectors.py` next to `PIN`, then generate `logos/jig-{mark,wordmark,logo}-{light,dark,mono-black,mono-white}.svg` (the wordmark outlined from the bundled Archivo 600 at 112 units, baseline 95, with the same 54.512-unit visible gap as Pin), `masters/jig-mark.svg`, `icons/jig-small{,-dark}.svg` from the 16-unit file here, and `icons/jig-mark-{light,dark}-256.png`. Record them in `manifest.json` and run `validate.py`. Add a "Jig" section to `docs/brand-system.md`.
2. **Optical sizes.** Use the small SVG at 16–23 px, as Pin does. For Cradle, also draw a 24-unit optical version (whole-pixel stem, 2 px workpiece, 1–2 px clearance) and use it at 20–31 px, which includes the product bar. Stop and Gauge can use the master from 24 px.
3. **Website.** `npm run logos` would then copy `jig-*` into `public/brand/` (extend the `for name in ("opengxp", "pin")` loop in `scripts/build_logos.py`) and add `jigMark` (and `jigWord`) to `src/generated/brand.json`. `Mark.astro` and `Logo.astro` need a `'jig'` variant. `ProductNav.astro` replaces the `product-nav__bullet` square with `<Mark variant="jig" size={20} />` (and below 24 px could render the small geometry, which `Mark` does not do for Pin today either).
4. **Favicon.** The site favicon stays Strata. If Jig ever needs its own tab icon or app tile, follow the Pin tile rules: a teal rounded tile with a Paper mark at the approved padding, plus a dedicated pixel-fitted 16 px frame (the `-small` geometry here, re-centred on the tile).
5. **Media kit.** Add `jig-logo`, `jig-mark` and `jig-wordmark` to the `Asset` union and the download rows in `src/content/mediakit.ts` (EN and DE), add a "Jig" construction card (for example, "A J with a square-inside cup, rounded outside; a square workpiece held in it at 8-unit clearance"), and update the media kit lede and meta description, which currently name only OpenGxP and Pin.

## Adoption status (9 November 2026, updated 16 November 2026)

The owner chose **Cradle**. Steps 1 and 2 were prepared as a single commit for the brand source (a patch against the Pin repository's `main` at 3b2c0df, built and validated on an isolated copy with the recorded tooling). The patch and its check sheet (`adoption/`) were not carried over when this folder moved into the Jig repository, so they are not in this repository. On 16 November 2026 the brand branch was merged into Pin's `main`: `pin/assets/brand/logos/` now holds the `jig-*` files (step 1), and the light and dark logos are copied into this folder for the README. Check steps 2 to 5 above against Pin's brand system before relying on them. The final 24 px optical version uses a 3 px workpiece at 2 px clearance, not 2 px: the 2 px workpiece read as a dot.
