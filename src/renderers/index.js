'use strict';

const crypto = require('crypto');
const { WIDTH, HEIGHT } = require('./common');
const { encode4BitGrayscalePng } = require('../png4bit');
const { encode2BitGrayscalePng } = require('../png2bit');
const {
  fetchBirdWeatherSnapshot,
  fetchAnnualSnapshot,
  fetchCachedImageBuffer,
  applyYardModeToSnapshot,
} = require('../birdweather');
const { fetchMeLifeList } = require('../meApi');
const { renderOrbitalView } = require('./orbital');
const { renderRoseView } = require('./rose');
const { renderMatrixView } = require('./matrix');
const { renderJournalView } = require('./journal');
const { renderRidgelineView } = require('./ridgeline');
const { renderStreamgraphView } = require('./streamgraph');
const {
  OG_WIDTH,
  OG_HEIGHT,
  renderOgJournalView,
  renderOgRidgelineView,
  adaptLargeCanvasToOg,
} = require('./og');

function getDisplaySpec(device = 'x') {
  if (device === 'og') {
    return { device: 'og', width: OG_WIDTH, height: OG_HEIGHT, bitDepth: 2, shades: 4, label: 'TRMNL OG' };
  }
  return { device: 'x', width: WIDTH, height: HEIGHT, bitDepth: 4, shades: 16, label: 'TRMNL X' };
}

const ANNUAL_VIEWS = new Set(['ridgeline', 'streamgraph']);

const VIEW_META = [
  {
    id: 'journal',
    name: 'Naturalist Field Journal',
    shortName: 'Field Journal',
    description: 'Audubon-inspired featured visitor portrait (16-shade dithered on e-ink) with mini dial and full-column 24h sparklines.',
  },
  {
    id: 'ridgeline',
    name: 'Annual Seasonal Ridgeline',
    shortName: 'Year Ridgeline',
    description: 'Rolling 12-month Joyplot calendar (normalized to each species\' own peak) cascading by seasonal peak.',
  },
  {
    id: 'orbital',
    name: '24-Hour Orbital Soundscape',
    shortName: 'Orbital Clock',
    description: 'Concentric 24h species rings around an astronomical twilight dial with count-proportional beads.',
  },
  {
    id: 'rose',
    name: '24-Hour Acoustic Rose',
    shortName: 'Acoustic Rose',
    description: 'Bold radial burst clock with stacked 30-min petals and peak species callouts — crisp from across a room.',
  },
  {
    id: 'matrix',
    name: 'Dawn-to-Dusk Species Matrix',
    shortName: 'Species Matrix',
    description: 'Full-width 24-hour bubble heatmap showing exact dawn chorus & nocturnal handoffs across species.',
  },
  {
    id: 'streamgraph',
    name: 'Annual Acoustic River',
    shortName: 'Year Streamgraph',
    description: 'Rolling 12-month flowing streamgraph (normalized to own peak) paired with a true weekly volume bar strip.',
  },
];

async function renderViewToCanvas(snapshot, config = {}, options = {}) {
  const view = config.view || 'orbital';
  const device = config.device === 'og' ? 'og' : 'x';

  if (device === 'og') {
    if (view === 'journal') {
      let featuredImageBuffer = options.featuredImageBuffer || null;
      const feat = snapshot.featuredSpecies || snapshot.species[0];
      if (!featuredImageBuffer && feat && (feat.imageUrl || feat.thumbnailUrl)) {
        featuredImageBuffer = await fetchCachedImageBuffer(feat.imageUrl || feat.thumbnailUrl);
      }
      return renderOgJournalView(snapshot, config, { featuredImageBuffer });
    }
    if (view === 'ridgeline') {
      return renderOgRidgelineView(snapshot, config);
    }
    const large = await renderViewToCanvas(snapshot, { ...config, device: 'x' }, options);
    return adaptLargeCanvasToOg(large.canvas, large.ditherRegions, config.mode);
  }

  switch (view) {
    case 'rose':
      return renderRoseView(snapshot, config);
    case 'matrix':
      return renderMatrixView(snapshot, config);
    case 'ridgeline':
      return renderRidgelineView(snapshot, config);
    case 'streamgraph':
      return renderStreamgraphView(snapshot, config);
    case 'journal': {
      let featuredImageBuffer = options.featuredImageBuffer || null;
      const feat = snapshot.featuredSpecies || snapshot.species[0];
      if (!featuredImageBuffer && feat && (feat.imageUrl || feat.thumbnailUrl)) {
        featuredImageBuffer = await fetchCachedImageBuffer(feat.imageUrl || feat.thumbnailUrl);
      }
      return renderJournalView(snapshot, config, { featuredImageBuffer });
    }
    case 'orbital':
    default:
      return renderOrbitalView(snapshot, config);
  }
}

async function renderSnapshotToPng(snapshot, config = {}, options = {}) {
  const mode = config.mode === 'color' ? 'color' : 'eink';
  const device = config.device === 'og' ? 'og' : 'x';
  const spec = getDisplaySpec(device);
  const { canvas, ditherRegions } = await renderViewToCanvas(snapshot, { ...config, mode, device }, options);

  let pngBuffer;
  if (mode === 'color') {
    pngBuffer = canvas.toBuffer('image/png');
  } else {
    const ctx = canvas.getContext('2d');
    const imgData = ctx.getImageData(0, 0, spec.width, spec.height);
    pngBuffer =
      device === 'og'
        ? encode2BitGrayscalePng(imgData.data, spec.width, spec.height, { ditherRegions })
        : encode4BitGrayscalePng(imgData.data, spec.width, spec.height, { ditherRegions });
  }

  const hash = crypto.createHash('sha1').update(pngBuffer).digest('hex').slice(0, 12);
  return {
    pngBuffer,
    hash,
    bytes: pngBuffer.length,
    width: spec.width,
    height: spec.height,
    bitDepth: mode === 'color' ? 8 : spec.bitDepth,
    device,
    mode,
    view: config.view || 'orbital',
  };
}

async function renderForConfig(config = {}, options = {}) {
  const isAnnual = ANNUAL_VIEWS.has(config.view);
  const [baseSnapshot, lifeListIndex] = await Promise.all([
    options.snapshot ||
      (isAnnual
        ? fetchAnnualSnapshot({
            stationIds: config.stationIds || ['7795'],
            classification: config.classification || 'all',
            limit: 75,
            forceRefresh: Boolean(options.forceRefresh),
          })
        : fetchBirdWeatherSnapshot({
            stationIds: config.stationIds || ['7795'],
            periodHours: config.periodHours || 24,
            classification: config.classification || 'all',
            minConfidence: config.minConfidence,
            minProbability: config.minProbability,
            forceRefresh: Boolean(options.forceRefresh),
          })),
    options.lifeListIndex !== undefined
      ? options.lifeListIndex
      : fetchMeLifeList({ forceRefresh: Boolean(options.forceRefresh) }),
  ]);

  let snapshot = baseSnapshot;
  if (isAnnual) {
    if (lifeListIndex?.active) {
      snapshot = {
        ...baseSnapshot,
        lifeListConnected: true,
        species: baseSnapshot.species.map((s) => {
          if (!s.isAvian) return s;
          const isWorldLifer = !lifeListIndex.match(s);
          return { ...s, isWorldLifer, yardTier: isWorldLifer ? 4 : 0 };
        }),
      };
    }
  } else {
    snapshot = applyYardModeToSnapshot(baseSnapshot, config.yardMode || 'highlight', lifeListIndex, {
      featuredMinDetections: config.featuredMinDetections,
    });
  }

  const result = await renderSnapshotToPng(snapshot, config, options);
  return { ...result, snapshot };
}

module.exports = {
  VIEW_META,
  ANNUAL_VIEWS,
  WIDTH,
  HEIGHT,
  OG_WIDTH,
  OG_HEIGHT,
  getDisplaySpec,
  renderViewToCanvas,
  renderSnapshotToPng,
  renderForConfig,
};
