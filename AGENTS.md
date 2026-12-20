# AGENTS.md — birdweather-trmnl

Project-specific guide for coding agents working in `~/Projects/birdweather-trmnl`.

## Git & Editing Rules
- Leave edits uncommitted in the working tree for review in LazyVim/LazyGit unless Michelle explicitly asks to commit or push.
- Never commit `.env`, `data/`, or `node_modules/` (all gitignored).

## Key Technical Invariants
1. **TRMNL X Hardware Specs**:
   - Display is 10.3" **1872×1404**, **4-bit / 16-level grayscale** (`colorType = 0`, `bitDepth = 4`, encoded by `src/png4bit.js`).
   - Selective Floyd-Steinberg dithering is applied *only* inside `ditherRegions` (embedded bird/bat photos in `journal.js`), keeping typography, clock arcs, and vector marks crisp and undithered.
   - Pure Node.js stack (`express`, `@napi-rs/canvas`, `dotenv`) — do **not** introduce Chromium/Playwright or ImageMagick binary dependencies.
2. **BirdWeather GraphQL (`src/birdweather.js`)**:
   - Uses `https://app.birdweather.com/graphql` (`station`, `counts`, `topSpecies`, `timeOfDayDetectionCounts`, `detections`) — zero API keys required for public stations.
   - Always keep `stationIds` as an array on profiles so single-station and multi-station (e.g. `#7795` + `#31818`) aggregation both work seamlessly.
   - `timeOfDayDetectionCounts` provides 48 half-hour bins (`0.0, 0.5, ..., 23.5`) per species.
   - Preserve bat/non-avian detection tagging (`isBatSpecies`, `classification`) for Bat Edition PUCs.
3. **Visual Workbench (`public/`)**:
   - Zero build step (vanilla HTML/CSS/JS).
   - Never add `image-rendering: pixelated` on preview images so 1872×1404 text stays legible when scaled down in browser windows.

## Commands
- `npm run dev` — local dev server (`http://localhost:3010`)
- `npm test` — runs `node --test test/*.test.js`
