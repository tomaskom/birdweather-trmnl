# BirdWeather · TRMNL X

A self-hosted Node.js acoustic soundscape visualizer, interactive web workbench, and **TRMNL X** (`1872×1404`, native **4-bit / 16-shade grayscale**) renderer powered by BirdWeather's public GraphQL API—with optional personal World Life List integration via `me-api`.

Built for single or multi-station **BirdWeather PUCs** (including **Bat Edition PUCs**), with zero external API keys required for public stations and zero browser/ImageMagick dependencies.

---

## Visual Views Included in the Workbench

Open `http://localhost:3010` to compare all **6 views** side-by-side in **Web Color**, **TRMNL X 16-Shade E-Ink**, or **Side-by-Side Compare** mode:

### 24-Hour / Daily Views
1. **24-Hour Orbital Soundscape (`orbital`)** — Concentric species rings around a 24h astronomical clock shaded by real local night/twilight/daylight, with count-proportional beads and outer acoustic corona.
2. **24-Hour Acoustic Rose (`rose`)** — Bold stacked polar burst clock with 48 half-hour petals, peak-species callouts, and a live field log.
3. **Dawn-to-Dusk Species Matrix (`matrix`)** — Full-width 24-hour bubble heatmap across 48 half-hour columns.
4. **Naturalist Field Journal (`journal`)** — Audubon-inspired featured visitor plate (**selectively 4-bit Floyd-Steinberg dithered** on e-ink, contain-fitted with zero cropping), compact 24h mini-dial, and full-column species ledger (up to 28 species) with 370px inline 24h sparklines.

### Rolling 12-Month Annual Views
5. **Annual Seasonal Ridgeline (`ridgeline`)** — Rolling 12-month overlapping Joyplot waves normalized to each species' own peak and sorted by seasonal peak (phenology cascade).
6. **Annual Acoustic River (`streamgraph`)** — Flowing inside-out streamgraph paired with a top true-weekly-volume bar strip and auto-contrasting inline species labels.

---

## Filtering, Rarity & `me-api` Life List Integration

- **Min Confidence Dial (`50%–95%`)**: Filters detections directly via BirdWeather GraphQL `confidenceGte` (with `probabilityGte: 0.0`) to weed out BirdNET false positives without hiding true rarities.
- **48-Week Probability & Yard Rarity Ladder**:
  - **`LIFER`** (`POTENTIAL LIFER` on featured plates) — Not on your personal life list (when `ME_API_URL` + `ME_API_TOKEN` are configured).
  - **`YARD 1ST`** — First time ever heard on your PUC (compared against all-time station history).
  - **`RARE`** — Weekly eBird/BirdNET probability `< 5%` for your location & week of year (or historically scarce in your yard).
  - **`UNCOMMON`** — Weekly probability `5%–15%`.
- **Annual Cast Selector**: Switch 12-month views between **Balanced Mix**, **Seasonal & Migrants** (surfaces short-season coastal migrants like *Rufous Hummingbird*, *Black-headed Grosbeak*, *Pacific-slope Flycatcher*), and **Top by Annual Volume**.

---

## Quick Start

```bash
cp .env.example .env
npm install
npm run dev
```

Open `http://localhost:3010`. Run tests with:

```bash
npm test
```

---

## TRMNL X Endpoints

- **TRMNL Cloud Redirect Plugin** *(recommended)*:
  `GET /api/trmnl/redirect/:profileId` (e.g. `/api/trmnl/redirect/delaveaga`)
- **Direct 1872×1404 4-Bit Grayscale PNG (Alias)**:
  `GET /api/render/:profileId.png?mode=eink`
- **Stateless Render**:
  `GET /api/render.png?stationIds=7795&view=journal&mode=eink&minConfidence=0.80`
- **Self-Hosted BYOS**:
  `GET /api/setup`, `GET /api/display`, `POST /api/log`

---

## Deployment (Railway + Cloudflare DNS)

- **Live URL:** `https://birdweather.michellestuff.com` (auto-deploys from `tomaskom/birdweather-trmnl` `main`; `railway.toml` configures `/health`).
- **Configured Stations:** `#7795` (*DeLaveaga*, active PUC) and `#31818` (*Bella Rose*, Bat Edition PUC).
- **DNS:** Managed on Cloudflare (`michellestuff.com`) using DNS-only (grey cloud) `CNAME` + `_railway-verify` `TXT` so Railway terminates TLS directly.
- **Persistent Volume & Env Vars:**
  - Mount a Railway Volume at `/data` and set `DATA_DIR=/data`.
  - `ME_API_URL=https://me.michellestuff.com` *(optional, for personal `LIFER` badges)*.
  - `ME_API_TOKEN=<ME_BIRDING_READ_TOKEN>` *(read-only `birding:read` token from `me-api`)*.
  - Do not hard-code `PORT` on Railway (it injects `PORT` automatically).
