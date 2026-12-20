'use strict';

const CACHE_TTL_MS = Math.max(30, Number(process.env.ME_API_CACHE_TTL_SEC || 300)) * 1000;

let cachedIndex = null;
let cachedAt = 0;

function normalizeScientificBinomial(raw) {
  const s = String(raw || '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .trim()
    .toLowerCase();
  if (!s) return '';
  const parts = s.split(/\s+/).filter(Boolean);
  return parts.length >= 2 ? `${parts[0]} ${parts[1]}` : '';
}

function normalizeCommonName(raw) {
  return String(raw || '')
    .replace(/\([^)]*\)/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildCompactLifeListIndex(payload) {
  if (!payload) return null;
  const sciSet = new Set((payload.scientific || []).map((s) => String(s).toLowerCase()));
  const comSet = new Set((payload.common || []).map((s) => String(s).toLowerCase()));
  const codeSet = new Set((payload.ebirdCodes || []).map((s) => String(s).toLowerCase()));

  return {
    active: true,
    count: Number(payload.count) || Math.max(sciSet.size, comSet.size),
    updatedAt: payload.updatedAt || null,
    match(sp) {
      if (!sp) return false;
      const code = String(sp.ebirdCode || '').trim().toLowerCase();
      if (code && codeSet.has(code)) return true;
      const sci = normalizeScientificBinomial(sp.scientificName);
      if (sci && sciSet.has(sci)) return true;
      const com = normalizeCommonName(sp.commonName);
      if (com && comSet.has(com)) return true;
      return false;
    },
  };
}

/**
 * Fetch personal birding life list from me-api (`GET /v1/birding/lifelist?format=compact`).
 * Returns null gracefully if ME_API_URL is not configured.
 */
async function fetchMeLifeList(options = {}) {
  const baseUrl = String(options.baseUrl ?? process.env.ME_API_URL ?? '').trim().replace(/\/+$/, '');
  const token = String(options.token ?? process.env.ME_API_TOKEN ?? '').trim();
  if (!baseUrl) return null;

  const now = Date.now();
  if (!options.forceRefresh && cachedIndex && now - cachedAt < CACHE_TTL_MS) {
    return cachedIndex;
  }

  try {
    const headers = { Accept: 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}/v1/birding/lifelist?format=compact`, {
      headers,
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) throw new Error(`me-api HTTP ${res.status}`);
    const payload = await res.json();
    cachedIndex = buildCompactLifeListIndex(payload);
    cachedAt = now;
    return cachedIndex;
  } catch {
    // Fall back to stale cache if me-api is temporarily unreachable
    return cachedIndex;
  }
}

module.exports = {
  buildCompactLifeListIndex,
  fetchMeLifeList,
};
