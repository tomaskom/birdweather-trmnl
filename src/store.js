'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULT_PROFILES = {
  delaveaga: {
    id: 'delaveaga',
    name: 'DeLaveaga Yard',
    stationIds: ['7795'],
    device: 'x',
    view: 'orbital',
    mode: 'eink',
    periodHours: 24,
    maxSpecies: 24,
    minConfidence: 0.7,
    minProbability: 0,
    featuredMinDetections: 2,
    journalRarePromote: 4,
    classification: 'all',
    yardMode: 'highlight',
    annualCast: 'balanced',
    dialOrientation: 'noon_top',
    tempUnit: 'F',
    showSensors: false,
    refreshRateSec: 900,
    bedtimeStart: 22,
    bedtimeEnd: 6,
    timezone: 'America/Los_Angeles',
  },
  'bella-rose': {
    id: 'bella-rose',
    name: 'Bella Rose (Bat PUC)',
    stationIds: ['31818'],
    device: 'x',
    view: 'orbital',
    mode: 'eink',
    periodHours: 24,
    maxSpecies: 24,
    minConfidence: 0.7,
    minProbability: 0,
    featuredMinDetections: 2,
    journalRarePromote: 4,
    classification: 'all',
    yardMode: 'highlight',
    annualCast: 'balanced',
    dialOrientation: 'noon_top',
    tempUnit: 'F',
    showSensors: false,
    refreshRateSec: 900,
    bedtimeStart: 22,
    bedtimeEnd: 6,
    timezone: 'America/Los_Angeles',
  },
  'all-pucs': {
    id: 'all-pucs',
    name: 'All PUCs Combined',
    stationIds: ['7795', '31818'],
    device: 'x',
    view: 'orbital',
    mode: 'eink',
    periodHours: 24,
    maxSpecies: 24,
    minConfidence: 0.7,
    minProbability: 0,
    featuredMinDetections: 2,
    journalRarePromote: 4,
    classification: 'all',
    yardMode: 'highlight',
    annualCast: 'balanced',
    dialOrientation: 'noon_top',
    tempUnit: 'F',
    showSensors: false,
    refreshRateSec: 900,
    bedtimeStart: 22,
    bedtimeEnd: 6,
    timezone: 'America/Los_Angeles',
  },
};

function sanitizeProfileId(raw) {
  return String(raw || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

function normalizeStationIds(input) {
  if (Array.isArray(input)) {
    return input
      .map((s) => extractStationId(s))
      .filter(Boolean)
      .filter((v, i, arr) => arr.indexOf(v) === i);
  }
  if (typeof input === 'string') {
    return input
      .split(/[\s,]+/)
      .map((s) => extractStationId(s))
      .filter(Boolean)
      .filter((v, i, arr) => arr.indexOf(v) === i);
  }
  return [];
}

function extractStationId(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  // Accept "https://app.birdweather.com/stations/7795" or "#7795" or "7795"
  const urlMatch = s.match(/stations\/(\d+)/i);
  if (urlMatch) return urlMatch[1];
  const digits = s.replace(/^#/, '').trim();
  return /^\d+$/.test(digits) ? digits : '';
}

function normalizeProfile(id, raw = {}) {
  const cleanId = sanitizeProfileId(id || raw.id || raw.name || 'station');
  const stationIds = normalizeStationIds(raw.stationIds ?? raw.stationId ?? '7795');
  const validViews = ['orbital', 'rose', 'matrix', 'journal', 'ridgeline', 'streamgraph'];
  const validModes = ['eink', 'color'];
  const validClasses = ['all', 'avian', 'non_avian'];
  const validYardModes = ['highlight', 'prioritize', 'rare_only', 'off'];
  const validAnnualCasts = ['balanced', 'seasonal', 'volume'];

  return {
    id: cleanId || 'delaveaga',
    name: String(raw.name || (cleanId && cleanId !== 'custom' ? cleanId : '')).trim().slice(0, 60),
    stationIds: stationIds.length ? stationIds : ['7795'],
    device: raw.device === 'og' ? 'og' : 'x',
    view: validViews.includes(raw.view) ? raw.view : 'orbital',
    mode: validModes.includes(raw.mode) ? raw.mode : 'eink',
    periodHours: Math.max(6, Math.min(720, Number(raw.periodHours) || 24)),
    maxSpecies: Math.max(4, Math.min(30, Number(raw.maxSpecies) || 24)),
    minConfidence: (() => {
      const n = Number(raw.minConfidence);
      if (!Number.isFinite(n)) return 0.5;
      // Accept either 0..1 (e.g. 0.75) or 50..95 percentage
      const norm = n > 1 ? n / 100 : n;
      return Math.max(0, Math.min(0.95, Math.round(norm * 100) / 100));
    })(),
    minProbability: (() => {
      const n = Number(raw.minProbability);
      if (!Number.isFinite(n) || n <= 0) return 0;
      // Accept either 0..1 (e.g. 0.15) or 1..95 percentage
      const norm = n > 1 ? n / 100 : n;
      return Math.max(0, Math.min(0.95, Math.round(norm * 100) / 100));
    })(),
    featuredMinDetections: (() => {
      const n = Number(raw.featuredMinDetections);
      if (!Number.isFinite(n) || n < 1) return 2;
      return Math.max(1, Math.min(50, Math.round(n)));
    })(),
    journalRarePromote: (() => {
      if (raw.journalRarePromote === undefined || raw.journalRarePromote === null || raw.journalRarePromote === '') {
        return 4;
      }
      const n = Number(raw.journalRarePromote);
      if (!Number.isFinite(n)) return 4;
      return Math.max(0, Math.min(10, Math.round(n)));
    })(),
    classification: validClasses.includes(raw.classification) ? raw.classification : 'all',
    yardMode: validYardModes.includes(raw.yardMode) ? raw.yardMode : 'highlight',
    annualCast: validAnnualCasts.includes(raw.annualCast) ? raw.annualCast : 'balanced',
    dialOrientation: 'noon_top',
    tempUnit: raw.tempUnit === 'C' ? 'C' : 'F',
    showSensors: raw.showSensors === true || raw.showSensors === 'true' || raw.showSensors === '1',
    refreshRateSec: Math.max(60, Math.min(86400, Number(raw.refreshRateSec) || 900)),
    bedtimeStart: Number.isFinite(Number(raw.bedtimeStart)) ? Number(raw.bedtimeStart) : 22,
    bedtimeEnd: Number.isFinite(Number(raw.bedtimeEnd)) ? Number(raw.bedtimeEnd) : 6,
    timezone: String(raw.timezone || 'America/Los_Angeles').trim(),
    updatedAt: new Date().toISOString(),
  };
}

class Store {
  constructor(dataDir = process.env.DATA_DIR || path.join(__dirname, '..', 'data')) {
    this.dataDir = path.resolve(dataDir);
    this.profilesPath = path.join(this.dataDir, 'profiles.json');
    this.devicesPath = path.join(this.dataDir, 'devices.json');
    fs.mkdirSync(this.dataDir, { recursive: true });
    this._ensureInitialData();
  }

  _ensureInitialData() {
    if (!fs.existsSync(this.profilesPath)) {
      this._atomicWrite(this.profilesPath, DEFAULT_PROFILES);
    }
    if (!fs.existsSync(this.devicesPath)) {
      this._atomicWrite(this.devicesPath, {});
    }
  }

  _readJson(filePath, fallback) {
    try {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch {
      return fallback;
    }
  }

  _atomicWrite(filePath, obj) {
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
    fs.renameSync(tmp, filePath);
  }

  listProfiles() {
    const all = this._readJson(this.profilesPath, DEFAULT_PROFILES);
    return Object.values(all).map((p) => ({
      ...p,
      device: p.device === 'og' ? 'og' : 'x',
      minProbability: Number.isFinite(Number(p.minProbability)) ? Number(p.minProbability) : 0,
      featuredMinDetections: Number.isFinite(Number(p.featuredMinDetections)) && Number(p.featuredMinDetections) >= 1
        ? Math.round(Number(p.featuredMinDetections))
        : 2,
      journalRarePromote: p.journalRarePromote != null && Number.isFinite(Number(p.journalRarePromote))
        ? Math.max(0, Math.min(10, Math.round(Number(p.journalRarePromote))))
        : 4,
      dialOrientation: 'noon_top',
    }));
  }

  getProfile(id) {
    const all = this._readJson(this.profilesPath, DEFAULT_PROFILES);
    const p = all[id];
    if (!p) return null;
    return {
      ...p,
      device: p.device === 'og' ? 'og' : 'x',
      minProbability: Number.isFinite(Number(p.minProbability)) ? Number(p.minProbability) : 0,
      featuredMinDetections: Number.isFinite(Number(p.featuredMinDetections)) && Number(p.featuredMinDetections) >= 1
        ? Math.round(Number(p.featuredMinDetections))
        : 2,
      journalRarePromote: p.journalRarePromote != null && Number.isFinite(Number(p.journalRarePromote))
        ? Math.max(0, Math.min(10, Math.round(Number(p.journalRarePromote))))
        : 4,
      dialOrientation: 'noon_top',
    };
  }

  saveProfile(id, data) {
    const all = this._readJson(this.profilesPath, DEFAULT_PROFILES);
    const normalized = normalizeProfile(id, data);
    all[normalized.id] = normalized;
    this._atomicWrite(this.profilesPath, all);
    return normalized;
  }

  deleteProfile(id) {
    const all = this._readJson(this.profilesPath, DEFAULT_PROFILES);
    if (!all[id]) return false;
    delete all[id];
    this._atomicWrite(this.profilesPath, all);
    return true;
  }

  listDevices() {
    const all = this._readJson(this.devicesPath, {});
    return Object.values(all);
  }

  upsertDevice(mac, patch) {
    const all = this._readJson(this.devicesPath, {});
    const key = String(mac || '').toUpperCase().trim();
    if (!key) return null;
    all[key] = {
      mac: key,
      profileId: 'delaveaga',
      ...all[key],
      ...patch,
      lastSeenAt: new Date().toISOString(),
    };
    this._atomicWrite(this.devicesPath, all);
    return all[key];
  }
}

module.exports = {
  Store,
  DEFAULT_PROFILES,
  sanitizeProfileId,
  normalizeStationIds,
  extractStationId,
  normalizeProfile,
};
