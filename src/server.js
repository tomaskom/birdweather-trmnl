'use strict';

require('dotenv').config();

const path = require('path');
const express = require('express');
const { Store, normalizeStationIds, normalizeProfile, sanitizeProfileId } = require('./store');
const { fetchBirdWeatherSnapshot, applyYardModeToSnapshot } = require('./birdweather');
const { fetchMeLifeList } = require('./meApi');
const { renderForConfig, VIEW_META, WIDTH, HEIGHT, getDisplaySpec } = require('./renderers');
const { getLocalTimeParts } = require('./solar');

const PORT = Number(process.env.PORT || 3010);

function getPublicBaseUrl(req) {
  if (process.env.PUBLIC_BASE_URL) {
    return process.env.PUBLIC_BASE_URL.replace(/\/+$/, '');
  }
  const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = (req.headers['x-forwarded-host'] || req.get('host') || `localhost:${PORT}`).split(',')[0].trim();
  return `${proto}://${host}`;
}

function parseConfigFromQuery(query = {}, baseProfile = {}) {
  const merged = { ...baseProfile };
  if (query.stationIds || query.stationId || query.stations) {
    const ids = normalizeStationIds(query.stationIds || query.stationId || query.stations);
    if (ids.length) merged.stationIds = ids;
  }
  if (query.name) merged.name = String(query.name);
  if (query.device) merged.device = String(query.device).toLowerCase();
  if (query.view) merged.view = String(query.view);
  if (query.mode) merged.mode = String(query.mode);
  if (query.periodHours != null) merged.periodHours = Number(query.periodHours);
  if (query.maxSpecies != null) merged.maxSpecies = Number(query.maxSpecies);
  if (query.minConfidence != null) merged.minConfidence = Number(query.minConfidence);
  if (query.minProbability != null) merged.minProbability = Number(query.minProbability);
  if (query.featuredMinDetections != null) merged.featuredMinDetections = Number(query.featuredMinDetections);
  if (query.journalRarePromote != null) merged.journalRarePromote = Number(query.journalRarePromote);
  if (query.classification) merged.classification = String(query.classification);
  if (query.yardMode) merged.yardMode = String(query.yardMode);
  if (query.annualCast) merged.annualCast = String(query.annualCast);
  merged.dialOrientation = 'noon_top';
  if (query.tempUnit) merged.tempUnit = String(query.tempUnit).toUpperCase();
  if (query.showSensors != null) merged.showSensors = query.showSensors !== 'false' && query.showSensors !== '0';
  if (query.refreshRateSec != null) merged.refreshRateSec = Number(query.refreshRateSec);
  return normalizeProfile(merged.id || 'custom', merged);
}

function computeSmartRefreshRateSec(config, now = new Date()) {
  const baseSec = Math.max(60, Number(config.refreshRateSec) || 900);
  const start = Number(config.bedtimeStart);
  const end = Number(config.bedtimeEnd);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start === end) return baseSec;

  const local = getLocalTimeParts(now, config.timezone || 'America/Los_Angeles');
  const h = local.decimalHour;
  const inBedtime = start > end ? h >= start || h < end : h >= start && h < end;
  if (!inBedtime) return baseSec;

  const hoursUntilWake = h < end ? end - h : 24 - h + end;
  return Math.max(baseSec, Math.round(hoursUntilWake * 3600));
}

function createApp(store = new Store(), deps = {}) {
  const renderFn = deps.renderForConfig || renderForConfig;
  const fetchSnapshotFn = deps.fetchBirdWeatherSnapshot || fetchBirdWeatherSnapshot;
  const fetchLifeListFn = deps.fetchMeLifeList || fetchMeLifeList;

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));
  app.use(express.static(path.join(__dirname, '..', 'public')));

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'birdweather-trmnl', display: { width: WIDTH, height: HEIGHT, bitDepth: 4 } });
  });

  app.get('/api/config-info', (req, res) => {
    res.json({
      publicBaseUrl: getPublicBaseUrl(req),
      display: { width: WIDTH, height: HEIGHT, bitDepth: 4, device: 'TRMNL X' },
      devices: {
        x: getDisplaySpec('x'),
        og: getDisplaySpec('og'),
      },
      views: VIEW_META,
    });
  });

  // ---------------------------------------------------------------------------
  // Profiles CRUD
  // ---------------------------------------------------------------------------
  app.get('/api/profiles', (_req, res) => {
    res.json({ profiles: store.listProfiles() });
  });

  app.get('/api/profiles/:id', (req, res) => {
    const profile = store.getProfile(req.params.id);
    if (!profile) return res.status(404).json({ error: 'Profile not found' });
    res.json({ profile });
  });

  app.put('/api/profiles/:id', (req, res) => {
    const cleanId = sanitizeProfileId(req.params.id);
    if (!cleanId) return res.status(400).json({ error: 'Invalid profile ID' });
    const saved = store.saveProfile(cleanId, req.body || {});
    res.json({ profile: saved });
  });

  app.delete('/api/profiles/:id', (req, res) => {
    const deleted = store.deleteProfile(req.params.id);
    if (!deleted) return res.status(404).json({ error: 'Profile not found' });
    res.json({ deleted: true });
  });

  // ---------------------------------------------------------------------------
  // Live BirdWeather Snapshot JSON
  // ---------------------------------------------------------------------------
  async function getEnrichedSnapshot(config, forceRefresh) {
    const [base, lifeListIndex] = await Promise.all([
      fetchSnapshotFn({
        stationIds: config.stationIds,
        periodHours: config.periodHours,
        classification: config.classification,
        minConfidence: config.minConfidence,
        minProbability: config.minProbability,
        forceRefresh,
      }),
      fetchLifeListFn({ forceRefresh }),
    ]);
    return applyYardModeToSnapshot(base, config.yardMode, lifeListIndex, {
      featuredMinDetections: config.featuredMinDetections,
    });
  }

  app.get('/api/snapshot', async (req, res) => {
    try {
      const config = parseConfigFromQuery(req.query);
      const snapshot = await getEnrichedSnapshot(
        config,
        req.query.refresh === '1' || req.query.refresh === 'true'
      );
      res.json({ snapshot, config });
    } catch (err) {
      res.status(502).json({ error: err.message || 'Failed to fetch BirdWeather data' });
    }
  });

  app.get('/api/snapshot/:profileId', async (req, res) => {
    const profile = store.getProfile(req.params.profileId);
    if (!profile) return res.status(404).json({ error: 'Profile not found' });
    try {
      const config = parseConfigFromQuery(req.query, profile);
      const snapshot = await getEnrichedSnapshot(
        config,
        req.query.refresh === '1' || req.query.refresh === 'true'
      );
      res.json({ snapshot, config });
    } catch (err) {
      res.status(502).json({ error: err.message || 'Failed to fetch BirdWeather data' });
    }
  });

  // ---------------------------------------------------------------------------
  // PNG Rendering (Stateless + Profile-based / TRMNL Alias)
  // ---------------------------------------------------------------------------
  async function handleRenderPng(req, res, baseProfile = {}) {
    try {
      const config = parseConfigFromQuery(req.query, baseProfile);
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const result = await renderFn(config, { forceRefresh });

      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Content-Length', String(result.bytes));
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-TRMNL-Hash', result.hash);
      res.setHeader('X-TRMNL-Bytes', String(result.bytes));
      res.setHeader('X-TRMNL-Device', result.device || 'x');
      res.setHeader('X-TRMNL-Width', String(result.width));
      res.setHeader('X-TRMNL-Height', String(result.height));
      res.setHeader('X-TRMNL-BitDepth', String(result.bitDepth));
      res.setHeader('X-TRMNL-View', result.view);
      res.setHeader('X-TRMNL-Mode', result.mode);
      res.setHeader('X-BW-Detections', String(result.snapshot?.totals?.detections ?? 0));
      res.setHeader('X-BW-Species', String(result.snapshot?.totals?.species ?? 0));
      res.setHeader('X-BW-Yard-Lifers', String(result.snapshot?.totals?.yardLiferCount ?? 0));
      res.send(result.pngBuffer);
    } catch (err) {
      res.status(502).json({ error: err.message || 'Render failed' });
    }
  }

  app.get('/api/render.png', (req, res) => handleRenderPng(req, res, {}));

  app.get('/api/render/:profileId.png', (req, res) => {
    const profile = store.getProfile(req.params.profileId);
    if (!profile) return res.status(404).json({ error: 'Profile not found' });
    return handleRenderPng(req, res, profile);
  });

  // ---------------------------------------------------------------------------
  // TRMNL Cloud Redirect Plugin (forces crisp 4-bit e-ink PNG)
  // ---------------------------------------------------------------------------
  app.get('/api/trmnl/redirect', async (req, res) => {
    try {
      const config = parseConfigFromQuery({ ...req.query, mode: 'eink' });
      const result = await renderFn(config, { forceRefresh: false });
      const base = getPublicBaseUrl(req);
      const qs = new URLSearchParams({
        stationIds: config.stationIds.join(','),
        device: config.device,
        view: config.view,
        mode: 'eink',
        periodHours: String(config.periodHours),
        maxSpecies: String(config.maxSpecies),
        minConfidence: String(config.minConfidence),
        minProbability: String(config.minProbability),
        featuredMinDetections: String(config.featuredMinDetections),
        journalRarePromote: String(config.journalRarePromote),
        classification: config.classification,
        yardMode: config.yardMode,
        annualCast: config.annualCast,
        dialOrientation: config.dialOrientation,
        tempUnit: config.tempUnit,
        showSensors: String(config.showSensors),
        v: result.hash,
      });
      if (config.name) qs.set('name', config.name);
      res.json({
        filename: `bw-${config.device}-${config.view}-${result.hash}`,
        url: `${base}/api/render.png?${qs.toString()}`,
        refresh_rate: config.refreshRateSec,
      });
    } catch (err) {
      res.status(502).json({ error: err.message || 'Redirect render failed' });
    }
  });

  app.get('/api/trmnl/redirect/:profileId', async (req, res) => {
    const profile = store.getProfile(req.params.profileId);
    if (!profile) return res.status(404).json({ error: 'Profile not found' });
    try {
      const config = parseConfigFromQuery({ ...req.query, mode: 'eink' }, profile);
      const result = await renderFn(config, { forceRefresh: false });
      const base = getPublicBaseUrl(req);
      const qs = new URLSearchParams({ mode: 'eink', v: result.hash });
      if (req.query.view) qs.set('view', config.view);
      if (req.query.device) qs.set('device', config.device);
      res.json({
        filename: `bw-${profile.id}-${config.device}-${config.view}-${result.hash}`,
        url: `${base}/api/render/${encodeURIComponent(profile.id)}.png?${qs.toString()}`,
        refresh_rate: config.refreshRateSec,
      });
    } catch (err) {
      res.status(502).json({ error: err.message || 'Redirect render failed' });
    }
  });

  // ---------------------------------------------------------------------------
  // Self-Hosted BYOS Endpoints (TRMNL X Custom Server)
  // ---------------------------------------------------------------------------
  app.get('/api/setup', (req, res) => {
    const mac = String(req.headers.id || req.query.mac || 'UNKNOWN').toUpperCase();
    const device = store.upsertDevice(mac, {
      firmware: req.headers['fw-version'] || null,
      model: req.headers['model'] || 'trmnl_x',
    });
    res.json({
      status: 200,
      api_key: `bw-${mac.replace(/[^A-Z0-9]/g, '').slice(-8) || 'device'}`,
      friendly_id: `BW-${mac.replace(/[^A-Z0-9]/g, '').slice(-4) || 'X001'}`,
      image_url: `${getPublicBaseUrl(req)}/api/render/${encodeURIComponent(device?.profileId || 'delaveaga')}.png?mode=eink`,
      message: 'Connected to birdweather-trmnl',
    });
  });

  app.get('/api/display', async (req, res) => {
    const mac = String(req.headers.id || req.query.mac || 'UNKNOWN').toUpperCase();
    const existing = store.listDevices().find((d) => d.mac === mac);
    const profileId = String(req.query.profile || existing?.profileId || 'delaveaga');
    const profile = store.getProfile(profileId) || store.listProfiles()[0];

    store.upsertDevice(mac, {
      profileId: profile.id,
      batteryVoltage: req.headers['battery-voltage'] ? Number(req.headers['battery-voltage']) : existing?.batteryVoltage ?? null,
      rssi: req.headers.rssi ? Number(req.headers.rssi) : existing?.rssi ?? null,
      firmware: req.headers['fw-version'] || existing?.firmware || null,
    });

    try {
      const config = { ...profile, mode: 'eink' };
      const result = await renderFn(config, { forceRefresh: false });
      const base = getPublicBaseUrl(req);
      const refreshRate = computeSmartRefreshRateSec(config);
      res.json({
        status: 0,
        image_url: `${base}/api/render/${encodeURIComponent(profile.id)}.png?mode=eink&v=${result.hash}`,
        filename: `bw-${profile.id}-${result.hash}.png`,
        refresh_rate: refreshRate,
        reset_firmware: false,
        update_firmware: false,
        special_function: 'none',
      });
    } catch (err) {
      res.status(502).json({ status: 500, error: err.message });
    }
  });

  app.post('/api/log', (req, res) => {
    const mac = String(req.headers.id || 'UNKNOWN').toUpperCase();
    store.upsertDevice(mac, { lastLogAt: new Date().toISOString() });
    res.json({ status: 200 });
  });

  app.get('/api/devices', (_req, res) => {
    res.json({ devices: store.listDevices() });
  });

  return app;
}

if (require.main === module) {
  const app = createApp();
  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`birdweather-trmnl listening on http://0.0.0.0:${PORT}`);
  });

  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, shutting down gracefully...`);
    server.close(() => process.exit(0));
    // Force clean exit if keep-alive sockets linger past 5s
    setTimeout(() => process.exit(0), 5000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

module.exports = {
  createApp,
  parseConfigFromQuery,
  computeSmartRefreshRateSec,
};
