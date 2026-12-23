# AGENTS.md — birdweather-trmnl

Project-specific guide for coding agents working in `~/Projects/birdweather-trmnl`.

## Git & Editing Rules
- Leave edits uncommitted in the working tree for review in LazyVim/LazyGit unless Michelle explicitly asks to commit or push.
- Never commit `.env`, `data/`, or `node_modules/` (all gitignored).
- **Auto-deploy**: Pushing to `origin main` automatically deploys to Railway at `https://birdweather.michellestuff.com` (`startCommand = "node src/server.js"` with graceful `SIGTERM`/`SIGINT` exit 0).

## Key Technical Invariants
1. **TRMNL X & TRMNL OG Hardware Specs**:
   - **TRMNL X (`device: 'x'`)**: 10.3" **1872×1404**, **4-bit / 16-level grayscale** (`colorType = 0`, `bitDepth = 4`, encoded by `src/png4bit.js`).
   - **TRMNL OG (`device: 'og'`)**: 7.5" **800×480**, **2-bit / 4-level grayscale** (`colorType = 0`, `bitDepth = 2`, `< 90 KB`, encoded by `src/png2bit.js`), with dedicated native layouts for `journal` and `ridgeline` in `src/renderers/og.js` and contain-fitted adaptation for the other 4 views.
   - Selective Floyd-Steinberg dithering is applied *only* inside `ditherRegions` (embedded bird/bat photos in `journal.js` and `og.js`), keeping typography, clock arcs, sparklines, and vector marks crisp and undithered.
   - Pure Node.js stack (`express`, `@napi-rs/canvas`, `dotenv`) — do **not** introduce Chromium/Playwright or ImageMagick binary dependencies.
2. **BirdWeather GraphQL & Highlight Logic (`src/birdweather.js`)**:
   - Uses `https://app.birdweather.com/graphql` (`station`, `counts`, `topSpecies`, `timeOfDayDetectionCounts`, `detections`) — zero API keys required for public stations.
   - Always keep `stationIds` as an array on profiles so single-station and multi-station (e.g. `#7795` + `#31853`) aggregation both work seamlessly.
   - Detection filters pass `confidenceGte` (`minConfidence`) and `probabilityGte` (`minProbability`, default `0`) to `timeOfDayDetectionCounts` and `detections`.
   - Dial orientation is **always `noon_top`** across all stations and profiles (including Bat Edition PUCs).
   - `featuredMinDetections` (default `2+`) gates featured photo selection (`pickFeaturedSpecies`), Naturalist tail promotion (`selectJournalLedgerSpecies`, capped by `journalRarePromote`, default `4`), and header highlight pills (`getHeaderHighlightCounts`), while per-row ledger badges still label every rare/uncommon bird visible on the list.
   - Footer (`showSensors`, default `false`) is omitted completely unless checked, reclaiming vertical space to center charts and featured photos.
   - Preserve bat/non-avian detection tagging (`isBatSpecies`, `classification`) for Bat Edition PUCs.
3. **Visual Workbench (`public/`)**:
   - Zero build step (vanilla HTML/CSS/JS).
   - Chart order: `journal` (Naturalist) → `ridgeline` (Annual Ridgeline) → `orbital` → `rose` → `matrix` → `streamgraph`.
   - Every view card provides a one-click `Copy X URL` / `Copy OG URL` button generating `/api/trmnl/redirect/:profileId?device=...&view=...` so one station profile can serve multiple TRMNL X & OG screens simultaneously.
   - Save button shows muted grey `Saved` (disabled) when clean and green `Save Profile` when form state differs from the loaded profile.
   - Never add `image-rendering: pixelated` on preview images so text stays legible when scaled down in browser windows.

## Commands
- `npm run dev` — local dev server (`http://localhost:3010`)
- `npm test` — runs `node --test test/*.test.js` (13 tests; always run before finishing edits)
