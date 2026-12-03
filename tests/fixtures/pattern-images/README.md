# GEO-009 public image fixtures

These are publicly sourced **surface-photogrammetry color maps**, not images supplied by the project owner, not a manufacturer's numbered porcelain series, and not a verified physical single-tile face. They validate real image decoding and numerical feature extraction only. No physical tile size, allowed rotation or seamless product relationship is inferred from them.

- [Tiles138 official asset page](https://ambientcg.com/view?id=Tiles138): published as surface photogrammetry of square stone tiles.
- [Wood092 official asset page](https://ambientcg.com/view?id=Wood092): published as surface photogrammetry of wood. This is not claimed to be wood-effect porcelain.
- Both color JPEGs are the unmodified 1K-JPG Color members obtained from their official download ZIPs; other ZIP members were not imported. Exact source URLs, byte counts and SHA256 are in `sources.json`.
- [ambientCG license](https://docs.ambientcg.com/license/): CC0-1.0 for downloadable assets. No code from that service is included.

`probe.html` resizes each image to 256×256 with the browser canvas before passing RGBA to the DOM-free core. It compares measured rotated-image axes and RGB edges but always leaves continuity unknown. `browser-results.json` records an actual Chrome run, not expected/fabricated measurements. Reproduce using `npx vite --host 127.0.0.1 --port 5409` then `node tests/e2e/pattern-core-probe.mjs`.

Synthetic grayscale stripe/uniform/triangle fixtures in the automated unit suite are explicitly synthetic and do not constitute real porcelain-product accuracy validation. Real owner-supplied wood-effect, marble, geometric and manufacturer-numbered tile faces are still needed for complete P02–P05 product acceptance.
