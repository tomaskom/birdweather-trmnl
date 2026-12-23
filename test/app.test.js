'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { encode4BitGrayscalePng, quantize4Bit } = require('../src/png4bit');
const { encode2BitGrayscalePng, quantize2Bit } = require('../src/png2bit');
const { computeSolarTimes, formatDecimalHour } = require('../src/solar');
const { Store, DEFAULT_PROFILES, normalizeStationIds, extractStationId, normalizeProfile } = require('../src/store');
const { buildSnapshotQuery, buildSnapshotFromGraphql, buildAnnualSnapshotFromGraphql, selectAnnualSpecies, selectJournalLedgerSpecies, applyYardModeToSnapshot, isBatSpecies } = require('../src/birdweather');
const { buildCompactLifeListIndex } = require('../src/meApi');
const { renderSnapshotToPng, WIDTH, HEIGHT, OG_WIDTH, OG_HEIGHT } = require('../src/renderers');
const { getHeaderHighlightCounts, getYardBadge } = require('../src/renderers/common');
const { createApp, parseConfigFromQuery } = require('../src/server');

function makeSampleRawGraphql() {
  return {
    st_0: {
      id: '7795',
      name: 'DeLaveaga',
      location: 'Santa Cruz, CA',
      type: 'puc',
      edition: 'standard',
      timezone: 'America/Los_Angeles',
      earliestDetectionAt: '2024-09-24T13:52:19-07:00',
      latestDetectionAt: new Date().toISOString(),
      coords: { lat: 36.993, lon: -122.0066 },
      sensors: {
        environment: {
          timestamp: new Date().toISOString(),
          temperature: 18.5,
          humidity: 55,
          barometricPressure: 1028,
          aqi: 32,
          eco2: 500,
          voc: 0.12,
          soundPressureLevel: 48.2,
        },
        light: { timestamp: new Date().toISOString(), clear: 1900 },
      },
    },
    counts: { detections: 245, species: 5 },
    allTimeCounts: { detections: 500000, species: 191 },
    topSpecies: [
      {
        count: 140,
        speciesId: '305',
        species: { id: '305', commonName: 'Chestnut-backed Chickadee', scientificName: 'Poecile rufescens', classification: 'avian', color: '#f8319e', alpha: 'CBCH' },
      },
      {
        count: 80,
        speciesId: '414',
        species: { id: '414', commonName: "Anna's Hummingbird", scientificName: 'Calypte anna', classification: 'avian', color: '#ffa449', alpha: 'ANHU' },
      },
      {
        count: 20,
        speciesId: '9999',
        species: { id: '9999', commonName: 'Mexican Free-tailed Bat', scientificName: 'Tadarida brasiliensis', classification: 'bat', color: '#5544aa', alpha: 'TABR' },
      },
      {
        count: 3,
        speciesId: '100',
        species: { id: '100', commonName: 'Canada Goose', scientificName: 'Branta canadensis', classification: 'avian', color: '#bc0071', alpha: 'CANG' },
      },
      {
        count: 2,
        speciesId: '777',
        species: { id: '777', commonName: 'Varied Thrush', scientificName: 'Ixoreus naevius', classification: 'avian', color: '#cc6622', alpha: 'VATH' },
      },
    ],
    monthSpecies: [
      { count: 2500, speciesId: '305' },
      { count: 1200, speciesId: '414' },
      { count: 40, speciesId: '9999' },
      { count: 12, speciesId: '100' },
      { count: 2, speciesId: '777' },
    ],
    allTimeSpecies: [
      { count: 120000, speciesId: '305' },
      { count: 80000, speciesId: '414' },
      { count: 400, speciesId: '9999' },
      { count: 95, speciesId: '100' },
      { count: 2, speciesId: '777' }, // First time ever heard on station! (Yard Lifer)
    ],
    timeOfDayDetectionCounts: [
      { speciesId: '305', species: { id: '305', commonName: 'Chestnut-backed Chickadee', classification: 'avian' }, bins: [{ key: 7.5, count: 60 }, { key: 8, count: 50 }, { key: 9.5, count: 30 }] },
      { speciesId: '414', species: { id: '414', commonName: "Anna's Hummingbird", classification: 'avian' }, bins: [{ key: 8.5, count: 35 }, { key: 12, count: 25 }, { key: 16, count: 20 }] },
      { speciesId: '9999', species: { id: '9999', commonName: 'Mexican Free-tailed Bat', classification: 'bat' }, bins: [{ key: 20.5, count: 12 }, { key: 21, count: 8 }] },
      { speciesId: '100', species: { id: '100', commonName: 'Canada Goose', classification: 'avian' }, bins: [{ key: 1, count: 3 }] },
      { speciesId: '777', species: { id: '777', commonName: 'Varied Thrush', classification: 'avian' }, bins: [{ key: 7, count: 2 }] },
    ],
    detections: {
      nodes: [
        { id: '1', timestamp: new Date().toISOString(), confidence: 0.91, certainty: 'almost_certain', species: { id: '305', commonName: 'Chestnut-backed Chickadee', classification: 'avian' } },
        { id: '2', timestamp: new Date().toISOString(), confidence: 0.84, certainty: 'almost_certain', species: { id: '9999', commonName: 'Mexican Free-tailed Bat', classification: 'bat' } },
      ],
    },
  };
}

test('quantize4Bit maps [0..255] cleanly to 16 grayscale levels [0..15]', () => {
  assert.equal(quantize4Bit(0), 0);
  assert.equal(quantize4Bit(255), 15);
  assert.equal(quantize4Bit(128), 8);
});

test('encode4BitGrayscalePng produces valid 4-bit grayscale PNG (colorType=0, bitDepth=4) with selective dithering', () => {
  const w = 32;
  const h = 16;
  const rgba = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const v = Math.floor((i / (w * h)) * 255);
    rgba[i * 4] = v;
    rgba[i * 4 + 1] = v;
    rgba[i * 4 + 2] = v;
    rgba[i * 4 + 3] = 255;
  }
  const png = encode4BitGrayscalePng(rgba, w, h, { ditherRegions: [{ x: 4, y: 2, w: 12, h: 10 }] });
  assert.deepEqual(png.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  assert.equal(png.readUInt32BE(16), w);
  assert.equal(png.readUInt32BE(20), h);
  assert.equal(png[24], 4);
  assert.equal(png[25], 0);
});

test('encode2BitGrayscalePng produces valid 2-bit grayscale PNG (colorType=0, bitDepth=2) with selective dithering', () => {
  assert.equal(quantize2Bit(0), 0);
  assert.equal(quantize2Bit(85), 1);
  assert.equal(quantize2Bit(170), 2);
  assert.equal(quantize2Bit(255), 3);

  const w = 32;
  const h = 16;
  const rgba = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const v = Math.floor((i / (w * h)) * 255);
    rgba[i * 4] = v;
    rgba[i * 4 + 1] = v;
    rgba[i * 4 + 2] = v;
    rgba[i * 4 + 3] = 255;
  }
  const png = encode2BitGrayscalePng(rgba, w, h, { ditherRegions: [{ x: 4, y: 2, w: 12, h: 10 }] });
  assert.deepEqual(png.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  assert.equal(png.readUInt32BE(16), w);
  assert.equal(png.readUInt32BE(20), h);
  assert.equal(png[24], 2);
  assert.equal(png[25], 0);
});

test('computeSolarTimes returns realistic Santa Cruz winter sunrise & sunset', () => {
  const dec19 = new Date('2026-12-19T18:00:00Z');
  const solar = computeSolarTimes(36.993, -122.0066, dec19, 'America/Los_Angeles');
  assert.ok(solar.sunrise > 6.8 && solar.sunrise < 7.6, `Unexpected sunrise: ${solar.sunrise}`);
  assert.ok(solar.sunset > 16.5 && solar.sunset < 17.3, `Unexpected sunset: ${solar.sunset}`);
  assert.ok(solar.civilDawn < solar.sunrise);
  assert.ok(solar.civilDusk > solar.sunset);
  assert.equal(formatDecimalHour(7.25), '7:15a');
  assert.equal(formatDecimalHour(17.5), '5:30p');
});

test('extractStationId & normalizeStationIds accept URLs, #hashes, and CSV lists', () => {
  assert.equal(extractStationId('https://app.birdweather.com/stations/7795'), '7795');
  assert.equal(extractStationId('#31818'), '31818');
  assert.deepEqual(normalizeStationIds('7795, #31818, https://app.birdweather.com/stations/7795'), ['7795', '31818']);
});

test('buildSnapshotFromGraphql detects Yard Lifers, Yard Rare, bats, and 48 half-hour bins', () => {
  const snap = buildSnapshotFromGraphql(makeSampleRawGraphql(), { stationIds: ['7795'], periodHours: 24 });
  assert.equal(snap.title, 'DeLaveaga');
  assert.equal(snap.totals.detections, 245);
  assert.equal(snap.totals.batCount, 20);
  assert.equal(snap.totals.yardLiferCount, 1);
  assert.equal(snap.hourlyTotals.length, 48);
  assert.equal(snap.hourlyTotals[15], 60); // 7.5 * 2 = 15
  assert.equal(snap.hourlyTotals[41], 12); // 20.5 * 2 = 41

  const thrush = snap.species.find((s) => s.id === '777');
  assert.equal(thrush.isYardLifer, true);
  assert.equal(thrush.yardTier, 3);
  assert.equal(snap.featuredSpecies.commonName, 'Varied Thrush');

  const goose = snap.species.find((s) => s.id === '100');
  assert.equal(goose.isYardRare, true);
  assert.equal(goose.yardTier, 2);

  const bat = snap.species.find((s) => s.id === '9999');
  assert.equal(bat.isBat, true);
  assert.equal(isBatSpecies({ classification: 'mammal', commonName: 'Big Brown Bat' }), true);

  // Weekly probability classification: <5% = RARE (tier 2), 5-15% = UNCOMMON (tier 1)
  const probRaw = makeSampleRawGraphql();
  probRaw.st_0.probabilities = [
    { speciesId: '305', weeks: new Array(48).fill(0.45) }, // Common
    { speciesId: '414', weeks: new Array(48).fill(0.10) }, // Uncommon (10%)
  ];
  const probSnap = buildSnapshotFromGraphql(probRaw, { stationIds: ['7795'], periodHours: 24 });
  const anna = probSnap.species.find((s) => s.id === '414');
  assert.equal(anna.isProbUncommon, true);
  assert.equal(anna.yardTier, 1);

  // When minConfidence > 0, species and counts derive strictly from confidence-filtered bins
  const filteredRaw = makeSampleRawGraphql();
  filteredRaw.timeOfDayDetectionCounts = filteredRaw.timeOfDayDetectionCounts.slice(0, 2);
  const confSnap = buildSnapshotFromGraphql(filteredRaw, {
    stationIds: ['7795'],
    periodHours: 24,
    minConfidence: 0.75,
  });
  assert.equal(confSnap.minConfidence, 0.75);
  assert.equal(confSnap.minProbability, 0);
  assert.equal(confSnap.totals.species, 2);
  assert.equal(confSnap.totals.detections, 220);

  // When minProbability > 0 (even with minConfidence = 0), derive counts from filtered bins
  const probFilteredSnap = buildSnapshotFromGraphql(filteredRaw, {
    stationIds: ['7795'],
    periodHours: 24,
    minConfidence: 0,
    minProbability: 0.15,
  });
  assert.equal(probFilteredSnap.minProbability, 0.15);
  assert.equal(probFilteredSnap.totals.species, 2);
  assert.equal(probFilteredSnap.totals.detections, 220);

  // GraphQL query builder emits probabilityGte when confidence and/or probability filtering is active
  const qBoth = buildSnapshotQuery(['7795'], true, true);
  assert.ok(qBoth.includes('confidenceGte: $minConfidence'));
  assert.ok(qBoth.includes('probabilityGte: $minProbability'));
  const qProbOnly = buildSnapshotQuery(['7795'], false, true);
  assert.ok(!qProbOnly.includes('confidenceGte'));
  assert.ok(qProbOnly.includes('probabilityGte: $minProbability'));
});

test('dialOrientation is always noon_top and minProbability normalizes cleanly', () => {
  assert.equal(DEFAULT_PROFILES['bella-rose'].dialOrientation, 'noon_top');
  assert.equal(DEFAULT_PROFILES['bella-rose'].minProbability, 0);

  const norm = normalizeProfile('bella-rose', {
    stationIds: ['31818'],
    dialOrientation: 'midnight_top',
    minProbability: 15,
  });
  assert.equal(norm.dialOrientation, 'noon_top');
  assert.equal(norm.minProbability, 0.15);

  const parsed = parseConfigFromQuery({ dialOrientation: 'midnight_top', minProbability: '0.25' });
  assert.equal(parsed.dialOrientation, 'noon_top');
  assert.equal(parsed.minProbability, 0.25);
  assert.equal(parsed.name, '');
  assert.equal(parsed.featuredMinDetections, 2);
  assert.equal(parsed.journalRarePromote, 4);
  assert.equal(parsed.showSensors, false);

  const named = parseConfigFromQuery({ name: 'DeLaveaga Yard', featuredMinDetections: '4', journalRarePromote: '0', showSensors: 'true' });
  assert.equal(named.name, 'DeLaveaga Yard');
  assert.equal(named.featuredMinDetections, 4);
  assert.equal(named.journalRarePromote, 0);
  assert.equal(named.showSensors, true);

  // Even legacy saved profiles on disk with midnight_top normalize to noon_top when read
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-orient-test-'));
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'profiles.json'),
      JSON.stringify({
        'bella-rose': { id: 'bella-rose', name: 'Bella Rose', stationIds: ['31818'], dialOrientation: 'midnight_top' },
      })
    );
    const store = new Store(tmpDir);
    assert.equal(store.getProfile('bella-rose').dialOrientation, 'noon_top');
    assert.equal(store.getProfile('bella-rose').minProbability, 0);
    assert.equal(store.listProfiles()[0].dialOrientation, 'noon_top');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('applyYardModeToSnapshot supports highlight, prioritize, rare_only, and off modes', () => {
  const snap = buildSnapshotFromGraphql(makeSampleRawGraphql(), { stationIds: ['7795'], periodHours: 24 });

  const prioritized = applyYardModeToSnapshot(snap, 'prioritize');
  assert.equal(prioritized.species[0].commonName, 'Varied Thrush');
  assert.equal(prioritized.species[1].commonName, 'Canada Goose');

  const rareOnly = applyYardModeToSnapshot(snap, 'rare_only');
  assert.equal(rareOnly.species.length, 2); // Varied Thrush (Yard Lifer) + Canada Goose (Yard Rare)

  const off = applyYardModeToSnapshot(snap, 'off');
  assert.equal(off.totals.yardLiferCount, 0);
  assert.equal(off.species[0].commonName, 'Chestnut-backed Chickadee');

  // With me-api World Life List connected: World Lifer (Tier 4) outranks Yard Lifer (Tier 3)
  const llIdx = buildCompactLifeListIndex({
    count: 3,
    scientific: ['poecile rufescens', 'ixoreus naevius', 'branta canadensis'],
    common: ['chestnut backed chickadee', 'varied thrush', 'canada goose'],
    ebirdCodes: [],
  });
  const withWorld = applyYardModeToSnapshot(snap, 'prioritize', llIdx);
  assert.equal(withWorld.lifeListConnected, true);
  // Anna's Hummingbird is NOT in llIdx -> World Lifer (Tier 4), Bat is NOT flagged as bird lifer!
  assert.equal(withWorld.totals.worldLiferCount, 1);
  assert.equal(withWorld.species[0].commonName, "Anna's Hummingbird");
  assert.equal(withWorld.species[0].isWorldLifer, true);
  assert.equal(withWorld.species[1].commonName, 'Varied Thrush'); // Yard Lifer (Tier 3)
  assert.equal(withWorld.featuredSpecies.commonName, "Anna's Hummingbird");

  // featuredMinDetections skips 1-detection flukes by default (2+) and honors custom thresholds
  const flukeRaw = makeSampleRawGraphql();
  const thrushTop = flukeRaw.topSpecies.find((r) => r.speciesId === '777');
  thrushTop.count = 1;
  flukeRaw.monthSpecies.find((r) => r.speciesId === '777').count = 1;
  flukeRaw.allTimeSpecies.find((r) => r.speciesId === '777').count = 1;
  flukeRaw.timeOfDayDetectionCounts.find((r) => r.speciesId === '777').bins = [{ key: 7, count: 1 }];
  const flukeSnap = buildSnapshotFromGraphql(flukeRaw, { stationIds: ['7795'], periodHours: 24 });
  const defFeat = applyYardModeToSnapshot(flukeSnap, 'highlight', null, { featuredMinDetections: 2 });
  assert.equal(defFeat.featuredSpecies.commonName, 'Canada Goose'); // 3 detections beats 1-detection fluke
  const oneDetFeat = applyYardModeToSnapshot(flukeSnap, 'highlight', null, { featuredMinDetections: 1 });
  assert.equal(oneDetFeat.featuredSpecies.commonName, 'Varied Thrush'); // 1+ allows the 1-detection lifer
  const highDetFeat = applyYardModeToSnapshot(flukeSnap, 'highlight', null, { featuredMinDetections: 50 });
  assert.equal(highDetFeat.featuredSpecies.commonName, 'Chestnut-backed Chickadee'); // 140 detections
});

test('selectJournalLedgerSpecies promotes rare/uncommon birds meeting minDetections up to cap', () => {
  const species = [
    // Top 6 (row #6 is already RARE)
    { id: 'c1', commonName: 'Common 1', count: 100, yardTier: 0, allTimeCount: 50000 },
    { id: 'c2', commonName: 'Common 2', count: 90, yardTier: 0, allTimeCount: 40000 },
    { id: 'c3', commonName: 'Common 3', count: 80, yardTier: 0, allTimeCount: 30000 },
    { id: 'c4', commonName: 'Common 4', count: 70, yardTier: 0, allTimeCount: 20000 },
    { id: 'c5', commonName: 'Common 5', count: 60, yardTier: 0, allTimeCount: 15000 },
    { id: 'rTop', commonName: 'Top Rare', count: 50, yardTier: 2, allTimeCount: 40 },
    // Tail below ledgerMax=6: 5 eligible rare/uncommon (>=2 det) + 1 single-call fluke + 1 common
    { id: 'cTail', commonName: 'Common Tail', count: 20, yardTier: 0, allTimeCount: 10000 },
    { id: 'u1', commonName: 'Uncommon 1', count: 8, yardTier: 1, allTimeCount: 500 },
    { id: 'r1', commonName: 'Rare 1', count: 6, yardTier: 2, allTimeCount: 25 },
    { id: 'r2', commonName: 'Rare 2', count: 5, yardTier: 2, allTimeCount: 12 },
    { id: 'l1', commonName: 'Lifer 1', count: 3, yardTier: 4, allTimeCount: 3 },
    { id: 'u2', commonName: 'Uncommon 2', count: 2, yardTier: 1, allTimeCount: 400 },
    { id: 'fluke', commonName: 'Single Fluke', count: 1, yardTier: 4, allTimeCount: 1 },
  ];

  // Default cap 4: promotes Lifer 1, Rare 2, Rare 1, Uncommon 2 (lower allTime than Uncommon 1), preserves rTop, skips Single Fluke
  const res = selectJournalLedgerSpecies(species, 6, { minDetections: 2, maxPromoted: 4, yardMode: 'highlight' });
  assert.equal(res.ledgerList.length, 6);
  assert.equal(res.promotedCount, 4);
  const ids = res.ledgerList.map((s) => s.id);
  assert.ok(ids.includes('c1'));
  assert.ok(ids.includes('rTop'), 'must not evict highlight already in top rows');
  assert.ok(ids.includes('l1'));
  assert.ok(ids.includes('r2'));
  assert.ok(ids.includes('r1'));
  assert.ok(ids.includes('u2'));
  assert.ok(!ids.includes('fluke'), 'must skip highlights below minDetections');
  assert.equal(res.ledgerList.length + res.overflowList.length, species.length);

  // Custom cap 2
  const cap2 = selectJournalLedgerSpecies(species, 6, { minDetections: 2, maxPromoted: 2, yardMode: 'highlight' });
  assert.equal(cap2.promotedCount, 2);
  assert.deepEqual(
    cap2.ledgerList.map((s) => s.id),
    ['c1', 'c2', 'c3', 'rTop', 'l1', 'r2']
  );

  // Cap 0 disables promotion
  const cap0 = selectJournalLedgerSpecies(species, 6, { minDetections: 2, maxPromoted: 0, yardMode: 'highlight' });
  assert.equal(cap0.promotedCount, 0);
  assert.deepEqual(
    cap0.ledgerList.map((s) => s.id),
    ['c1', 'c2', 'c3', 'c4', 'c5', 'rTop']
  );

  // Header highlight counts only include species meeting featuredMinDetections,
  // while ledger row badges still label 1-detection rare birds
  const oneCallRare = { id: 'gad', commonName: 'Gadwall', count: 1, isYardRare: true, yardTier: 2 };
  const twoCallRare = { id: 'egret', commonName: 'Great Egret', count: 2, isYardRare: true, yardTier: 2 };
  const hdrSnap = { species: [oneCallRare, twoCallRare], featuredMinDetections: 2 };
  assert.equal(getHeaderHighlightCounts(hdrSnap, { featuredMinDetections: 2 }).yr, 1);
  assert.equal(getHeaderHighlightCounts(hdrSnap, { featuredMinDetections: 3 }).yr, 0);
  assert.equal(getHeaderHighlightCounts(hdrSnap, { featuredMinDetections: 1 }).yr, 2);
  assert.equal(getYardBadge(oneCallRare).compact, 'RARE');
});

test('all 4 views render valid 1872x1404 PNGs in both E-Ink (4-bit) and Color modes', async () => {
  const snap = applyYardModeToSnapshot(
    buildSnapshotFromGraphql(makeSampleRawGraphql(), { stationIds: ['7795'], periodHours: 24 }),
    'prioritize'
  );
  for (const view of ['orbital', 'rose', 'matrix', 'journal']) {
    const eink = await renderSnapshotToPng(snap, { view, mode: 'eink', maxSpecies: 12 });
    assert.equal(eink.width, WIDTH);
    assert.equal(eink.height, HEIGHT);
    assert.equal(eink.pngBuffer.readUInt32BE(16), WIDTH);
    assert.equal(eink.pngBuffer.readUInt32BE(20), HEIGHT);
    assert.equal(eink.pngBuffer[24], 4);
    assert.equal(eink.pngBuffer[25], 0);

    const color = await renderSnapshotToPng(snap, { view, mode: 'color', maxSpecies: 12 });
    assert.equal(color.pngBuffer.readUInt32BE(16), WIDTH);
    assert.equal(color.pngBuffer.readUInt32BE(20), HEIGHT);
  }
});

test('annual ridgeline and streamgraph views render valid 1872x1404 PNGs in both E-Ink and Color', async () => {
  const now = new Date('2026-12-19T18:00:00Z');
  const dailyData = [];
  for (let d = 0; d < 364; d++) {
    const dt = new Date(Date.UTC(2025, 11, 21) + d * 86400000);
    const iso = dt.toISOString().slice(0, 10);
    const springWave = Math.round(50 * Math.exp(-Math.pow((d - 140) / 35, 2)));
    const winterWave = Math.round(40 * (d < 90 || d > 290 ? 1 : 0.05));
    dailyData.push({
      date: iso,
      total: springWave + winterWave + 20,
      counts: [
        { speciesId: '1', count: springWave },
        { speciesId: '2', count: winterWave },
      ],
    });
  }
  const annualSnap = buildAnnualSnapshotFromGraphql(
    {
      stationData: { st_0: makeSampleRawGraphql().st_0 },
      topSpeciesData: [
        { count: 12000, speciesId: '1', species: { id: '1', commonName: 'Violet-green Swallow', scientificName: 'Tachycineta thalassina', classification: 'avian' } },
        { count: 22000, speciesId: '2', species: { id: '2', commonName: 'Golden-crowned Sparrow', scientificName: 'Zonotrichia atricapilla', classification: 'avian' } },
      ],
      dailyData,
      countsData: { detections: 34000, species: 2 },
    },
    { stationIds: ['7795'], now }
  );

  assert.equal(annualSnap.isAnnual, true);
  assert.equal(annualSnap.species.length, 2);
  assert.equal(annualSnap.species[0].weeklyNorm.length, 52);

  // Seasonal cast prioritizes sharply peaked migrants over flat residents
  const seasonalPick = selectAnnualSpecies(annualSnap.species, 1, 'seasonal');
  assert.equal(seasonalPick[0].commonName, 'Violet-green Swallow');
  const volumePick = selectAnnualSpecies(annualSnap.species, 1, 'volume');
  assert.equal(volumePick[0].commonName, 'Golden-crowned Sparrow');

  for (const view of ['ridgeline', 'streamgraph']) {
    const eink = await renderSnapshotToPng(annualSnap, { view, mode: 'eink', maxSpecies: 14, annualCast: 'balanced' });
    assert.equal(eink.pngBuffer.readUInt32BE(16), WIDTH);
    assert.equal(eink.pngBuffer.readUInt32BE(20), HEIGHT);
    assert.equal(eink.pngBuffer[24], 4);

    const color = await renderSnapshotToPng(annualSnap, { view, mode: 'color', maxSpecies: 14 });
    assert.equal(color.pngBuffer.readUInt32BE(16), WIDTH);
  }

  // Native 800x480 2-bit TRMNL OG rendering for Journal, Ridgeline, and adapted views (<90 KB)
  const dailySnap = applyYardModeToSnapshot(
    buildSnapshotFromGraphql(makeSampleRawGraphql(), { stationIds: ['7795'], periodHours: 24 }),
    'highlight'
  );
  for (const view of ['journal', 'orbital']) {
    const ogEink = await renderSnapshotToPng(dailySnap, { device: 'og', view, mode: 'eink', maxSpecies: 14 });
    assert.equal(ogEink.device, 'og');
    assert.equal(ogEink.width, OG_WIDTH);
    assert.equal(ogEink.height, OG_HEIGHT);
    assert.equal(ogEink.pngBuffer.readUInt32BE(16), 800);
    assert.equal(ogEink.pngBuffer.readUInt32BE(20), 480);
    assert.equal(ogEink.pngBuffer[24], 2);
    assert.equal(ogEink.pngBuffer[25], 0);
    assert.ok(ogEink.bytes < 90000, `OG ${view} PNG too large: ${ogEink.bytes} bytes`);
  }

  const ogRidge = await renderSnapshotToPng(annualSnap, { device: 'og', view: 'ridgeline', mode: 'eink', maxSpecies: 14 });
  assert.equal(ogRidge.width, 800);
  assert.equal(ogRidge.height, 480);
  assert.equal(ogRidge.pngBuffer[24], 2);
  assert.equal(ogRidge.pngBuffer[25], 0);
  assert.ok(ogRidge.bytes < 90000, `OG ridgeline PNG too large: ${ogRidge.bytes} bytes`);
});

test('Express routes serve profiles, PNGs, TRMNL Redirect JSON, and BYOS display JSON', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-trmnl-test-'));
  const store = new Store(tmpDir);
  const sampleSnap = buildSnapshotFromGraphql(makeSampleRawGraphql(), { stationIds: ['7795'], periodHours: 24 });

  const app = createApp(store, {
    fetchBirdWeatherSnapshot: async () => sampleSnap,
    renderForConfig: async (cfg) => {
      const enriched = applyYardModeToSnapshot(sampleSnap, cfg.yardMode);
      const rendered = await renderSnapshotToPng(enriched, cfg);
      return { ...rendered, snapshot: enriched };
    },
  });

  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  try {
    const health = await fetch(`${base}/health`).then((r) => r.json());
    assert.equal(health.status, 'ok');
    assert.equal(health.display.width, 1872);

    const profs = await fetch(`${base}/api/profiles`).then((r) => r.json());
    assert.ok(profs.profiles.some((p) => p.id === 'delaveaga'));

    const snapRes = await fetch(`${base}/api/snapshot/delaveaga?yardMode=prioritize`).then((r) => r.json());
    assert.equal(snapRes.snapshot.totals.yardLiferCount, 1);
    assert.equal(snapRes.snapshot.species[0].commonName, 'Varied Thrush');

    const redirect = await fetch(`${base}/api/trmnl/redirect/delaveaga`).then((r) => r.json());
    assert.ok(redirect.filename.startsWith('bw-delaveaga-'));
    assert.ok(redirect.url.includes('/api/render/delaveaga.png'));
    assert.equal(redirect.refresh_rate, 900);

    const pngRes = await fetch(`${base}/api/render/delaveaga.png?view=orbital&mode=eink`);
    assert.equal(pngRes.status, 200);
    assert.equal(pngRes.headers.get('content-type'), 'image/png');
    assert.equal(pngRes.headers.get('x-bw-yard-lifers'), '1');
    const buf = Buffer.from(await pngRes.arrayBuffer());
    assert.equal(buf.readUInt32BE(16), 1872);
    assert.equal(buf[24], 4);

    // TRMNL OG override on redirect & render endpoints
    const ogRedirect = await fetch(`${base}/api/trmnl/redirect/delaveaga?device=og&view=journal`).then((r) => r.json());
    assert.ok(ogRedirect.url.includes('device=og'));
    const ogPngRes = await fetch(`${base}/api/render/delaveaga.png?device=og&view=journal&mode=eink`);
    assert.equal(ogPngRes.status, 200);
    assert.equal(ogPngRes.headers.get('x-trmnl-device'), 'og');
    assert.equal(ogPngRes.headers.get('x-trmnl-bitdepth'), '2');
    const ogBuf = Buffer.from(await ogPngRes.arrayBuffer());
    assert.equal(ogBuf.readUInt32BE(16), 800);
    assert.equal(ogBuf.readUInt32BE(20), 480);
    assert.equal(ogBuf[24], 2);
    assert.ok(ogBuf.length < 90000);

    const byos = await fetch(`${base}/api/display`, { headers: { id: 'AA:BB:CC:DD:EE:FF' } }).then((r) => r.json());
    assert.equal(byos.status, 0);
    assert.ok(byos.image_url.includes('/api/render/delaveaga.png'));
  } finally {
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('bundled fonts exist in assets/fonts and register with @napi-rs/canvas', () => {
  const { GlobalFonts } = require('@napi-rs/canvas');
  const { registerFonts } = require('../src/renderers/common');
  const fontsDir = path.join(__dirname, '..', 'assets', 'fonts');
  const expectedFiles = [
    'LiberationSans-Regular.ttf',
    'LiberationSans-Bold.ttf',
    'LiberationSerif-Regular.ttf',
    'LiberationSerif-Bold.ttf',
    'LiberationSerif-Italic.ttf',
    'LiberationMono-Regular.ttf',
    'LiberationMono-Bold.ttf',
  ];
  for (const file of expectedFiles) {
    assert.ok(fs.existsSync(path.join(fontsDir, file)), `missing bundled font ${file}`);
  }
  registerFonts();
  const families = new Set(GlobalFonts.families.map((f) => f.family));
  for (const family of ['BWSans', 'BWSansBold', 'BWSerif', 'BWSerifBold', 'BWSerifItalic', 'BWMono', 'BWMonoBold']) {
    assert.ok(families.has(family), `font family ${family} not registered`);
  }
});
