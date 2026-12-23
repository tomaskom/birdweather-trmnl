'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { computeSolarTimes, getLocalTimeParts, formatDecimalHour } = require('./solar');

const GRAPHQL_URL = 'https://app.birdweather.com/graphql';
const USER_AGENT = 'birdweather-trmnl/1.0 (+https://github.com/tomaskom/birdweather-trmnl)';
const DEFAULT_CACHE_TTL_MS = Math.max(30, Number(process.env.BW_CACHE_TTL_SEC || 300)) * 1000;
const ANNUAL_CACHE_TTL_MS = Math.max(300, Number(process.env.BW_ANNUAL_CACHE_TTL_SEC || 1800)) * 1000;

const snapshotCache = new Map();
const annualCache = new Map();
const imageMemoryCache = new Map();

function periodInputFromHours(periodHours) {
  const hrs = Math.max(6, Math.min(720, Number(periodHours) || 24));
  if (hrs % 24 === 0 && hrs > 48) {
    return { count: Math.round(hrs / 24), unit: 'day' };
  }
  return { count: Math.round(hrs), unit: 'hour' };
}

function isBatSpecies(sp) {
  const cls = String(sp?.classification || '').toLowerCase();
  const name = String(sp?.commonName || '').toLowerCase();
  const sci = String(sp?.scientificName || '').toLowerCase();
  if (cls === 'bat' || cls === 'chiroptera') return true;
  if (cls === 'mammal' && (name.includes('bat') || name.includes('myotis') || name.includes('pipistrelle') || sci.includes('myotis'))) {
    return true;
  }
  if (name.endsWith(' bat') || name.includes('bat ')) return true;
  return false;
}

function isAvianSpecies(sp) {
  const cls = String(sp?.classification || '').toLowerCase();
  return cls === 'avian' || cls === 'bird' || (!cls && !isBatSpecies(sp));
}

function classifySpeciesBucket(sp) {
  if (isBatSpecies(sp)) return 'bat';
  if (isAvianSpecies(sp)) return 'avian';
  const cls = String(sp?.classification || '').toLowerCase();
  return cls || 'other';
}

function binKeyToIndex(key) {
  const n = Number(key);
  if (!Number.isFinite(n)) return -1;
  return Math.round(((n % 24 + 24) % 24) * 2) % 48;
}

async function graphqlRequest(query, variables = {}) {
  const res = await fetch(GRAPHQL_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': USER_AGENT,
      Accept: 'application/json',
    },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) {
    throw new Error(`BirdWeather GraphQL HTTP ${res.status}`);
  }
  const json = await res.json();
  if (json.errors && !json.data) {
    throw new Error(`BirdWeather GraphQL error: ${json.errors.map((e) => e.message).join('; ')}`);
  }
  return json.data || {};
}

function buildSnapshotQuery(stationIds, useConfidenceFilter = false, useProbabilityFilter = false) {
  const stationAliases = stationIds
    .map(
      (id, idx) => `
      st_${idx}: station(id: "${String(id).replace(/[^0-9]/g, '')}") {
        id
        name
        location
        type
        edition
        timezone
        minConfidence
        earliestDetectionAt
        latestDetectionAt
        coords { lat lon }
        ${idx === 0 ? 'probabilities { speciesId weeks }' : ''}
        sensors {
          environment {
            timestamp
            temperature
            humidity
            barometricPressure
            aqi
            eco2
            voc
            soundPressureLevel
          }
          light {
            timestamp
            clear
          }
        }
      }`
    )
    .join('\n');

  const filterDecls = [];
  const filterUses = [];
  if (useConfidenceFilter) {
    filterDecls.push('$minConfidence: Float');
    filterUses.push('confidenceGte: $minConfidence');
  }
  if (useConfidenceFilter || useProbabilityFilter) {
    filterDecls.push('$minProbability: Float');
    filterUses.push('probabilityGte: $minProbability');
  }
  const confArgDecl = filterDecls.length ? `\n      ${filterDecls.join('\n      ')}` : '';
  const confArgUse = filterUses.length ? `, ${filterUses.join(', ')}` : '';

  return `
    query BirdWeatherSnapshot(
      $stationIds: [ID!]
      $period: InputDuration
      $monthPeriod: InputDuration
      $allTimePeriod: InputDuration${confArgDecl}
    ) {
      ${stationAliases}
      counts(stationIds: $stationIds, period: $period) {
        detections
        species
      }
      allTimeCounts: counts(stationIds: $stationIds, period: $allTimePeriod) {
        detections
        species
      }
      topSpecies(stationIds: $stationIds, period: $period, limit: 60) {
        count
        speciesId
        species {
          id
          commonName
          scientificName
          classification
          color
          alpha
          ebirdCode
          thumbnailUrl
          imageUrl
        }
      }
      monthSpecies: topSpecies(stationIds: $stationIds, period: $monthPeriod, limit: 250) {
        count
        speciesId
      }
      allTimeSpecies: topSpecies(stationIds: $stationIds, period: $allTimePeriod, limit: 500) {
        count
        speciesId
      }
      timeOfDayDetectionCounts(stationIds: $stationIds, period: $period${confArgUse}) {
        speciesId
        species {
          id
          commonName
          scientificName
          classification
          color
          alpha
          ebirdCode
          thumbnailUrl
          imageUrl
        }
        bins {
          key
          count
        }
      }
      detections(stationIds: $stationIds, period: $period${confArgUse}, first: 30) {
        nodes {
          id
          timestamp
          confidence
          probability
          score
          certainty
          species {
            id
            commonName
            scientificName
            classification
            color
            alpha
            thumbnailUrl
            imageUrl
          }
        }
      }
    }
  `;
}

function buildSnapshotFromGraphql(rawData, opts) {
  const {
    stationIds,
    periodHours = 24,
    classification = 'all',
    minConfidence = 0,
    minProbability = 0,
    now = new Date(),
  } = opts;
  const hasCustomFilter = Number(minConfidence) > 0 || Number(minProbability) > 0;

  const stations = [];
  for (let i = 0; i < stationIds.length; i++) {
    const st = rawData[`st_${i}`];
    if (st) {
      const latestMs = st.latestDetectionAt ? Date.parse(st.latestDetectionAt) : 0;
      const isOnline = latestMs > 0 && now.getTime() - latestMs < 6 * 3600 * 1000;
      stations.push({
        id: String(st.id),
        name: st.name || `Station #${st.id}`,
        location: st.location || null,
        type: st.type || 'puc',
        edition: st.edition || 'standard',
        timezone: st.timezone || 'America/Los_Angeles',
        earliestDetectionAt: st.earliestDetectionAt || null,
        latestDetectionAt: st.latestDetectionAt || null,
        isOnline,
        coords: st.coords || null,
        sensors: st.sensors || null,
      });
    }
  }

  const primaryStation = stations.find((s) => s.isOnline) || stations[0] || {
    id: stationIds[0] || '7795',
    name: `Station #${stationIds[0] || '7795'}`,
    timezone: 'America/Los_Angeles',
    coords: { lat: 36.993, lon: -122.0066 },
    isOnline: false,
    sensors: null,
  };

  const timezone = primaryStation.timezone || 'America/Los_Angeles';
  const coords = primaryStation.coords || { lat: 36.993, lon: -122.0066 };
  const solar = computeSolarTimes(coords.lat, coords.lon, now, timezone);
  const localNow = getLocalTimeParts(now, timezone);

  // Earliest detection timestamp across all selected stations
  const earliestDates = stations
    .map((s) => s.earliestDetectionAt)
    .filter(Boolean)
    .sort();
  const earliestDetectionAt = earliestDates[0] || null;

  // Build 30-day & all-time baseline maps for Yard Lifer & Yard Rarity scoring
  const monthMap = new Map();
  for (const row of rawData.monthSpecies || []) {
    monthMap.set(String(row.speciesId), Number(row.count) || 0);
  }
  const allTimeMap = new Map();
  for (const row of rawData.allTimeSpecies || []) {
    allTimeMap.set(String(row.speciesId), Number(row.count) || 0);
  }
  const hasAllTimeHistory = allTimeMap.size > 0;
  const allTimeTotalDetections = Number(rawData.allTimeCounts?.detections) || 0;
  const allTimeTotalSpecies = Math.max(Number(rawData.allTimeCounts?.species) || 0, allTimeMap.size);

  // Build 48-week eBird/BirdNET seasonal probability map for current week at station location
  const weekIdx = Math.max(
    0,
    Math.min(47, (localNow.month - 1) * 4 + Math.min(3, Math.floor((localNow.day - 1) / 7.75)))
  );
  const probMap = new Map();
  for (const p of rawData.st_0?.probabilities || []) {
    if (Array.isArray(p.weeks) && p.weeks[weekIdx] != null) {
      probMap.set(String(p.speciesId), Number(p.weeks[weekIdx]));
    }
  }

  // Merge topSpecies + timeOfDayDetectionCounts by speciesId
  const speciesMap = new Map();

  function ensureSpecies(spObj, spId) {
    const id = String(spId || spObj?.id || '');
    if (!id) return null;
    if (!speciesMap.has(id)) {
      const bucket = classifySpeciesBucket(spObj);
      speciesMap.set(id, {
        id,
        commonName: spObj?.commonName || `Species #${id}`,
        scientificName: spObj?.scientificName || '',
        classification: spObj?.classification || 'avian',
        bucket,
        isBat: bucket === 'bat',
        isAvian: bucket === 'avian',
        color: spObj?.color || '#4a6b5d',
        alpha: spObj?.alpha || '',
        ebirdCode: spObj?.ebirdCode || '',
        thumbnailUrl: spObj?.thumbnailUrl || null,
        imageUrl: spObj?.imageUrl || null,
        count: 0,
        monthCount: monthMap.get(id) || 0,
        allTimeCount: allTimeMap.has(id) ? allTimeMap.get(id) : null,
        weekProbability: probMap.has(id) ? probMap.get(id) : null,
        bins: new Array(48).fill(0),
      });
    } else if (spObj) {
      const existing = speciesMap.get(id);
      if (!existing.imageUrl && spObj.imageUrl) existing.imageUrl = spObj.imageUrl;
      if (!existing.thumbnailUrl && spObj.thumbnailUrl) existing.thumbnailUrl = spObj.thumbnailUrl;
      if (!existing.alpha && spObj.alpha) existing.alpha = spObj.alpha;
    }
    return speciesMap.get(id);
  }

  // When a custom confidence or probability threshold is active, derive species & counts strictly from
  // filtered timeOfDayDetectionCounts (topSpecies ignores confidenceGte/probabilityGte).
  if (!hasCustomFilter) {
    for (const row of rawData.topSpecies || []) {
      const entry = ensureSpecies(row.species, row.speciesId);
      if (entry) {
        entry.count = Math.max(entry.count, Number(row.count) || 0);
      }
    }
  }

  for (const row of rawData.timeOfDayDetectionCounts || []) {
    const entry = ensureSpecies(row.species, row.speciesId);
    if (!entry) continue;
    let binSum = 0;
    for (const b of row.bins || []) {
      const idx = binKeyToIndex(b.key);
      const cnt = Number(b.count) || 0;
      if (idx >= 0 && cnt > 0) {
        entry.bins[idx] += cnt;
        binSum += cnt;
      }
    }
    if (hasCustomFilter) {
      entry.count = binSum;
    } else if (entry.count === 0 && binSum > 0) {
      entry.count = binSum;
    }
  }

  // Filter by classification mode if requested
  const speciesList = Array.from(speciesMap.values()).filter((sp) => {
    if (sp.count <= 0) return false;
    if (classification === 'avian') return sp.isAvian;
    if (classification === 'non_avian') return !sp.isAvian;
    return true;
  });

  // Compute per-species temporal stats and Yard Lifer / Yard Rarity tiers
  const hourlyTotals = new Array(48).fill(0);
  const hourlyAvian = new Array(48).fill(0);
  const hourlyNonAvian = new Array(48).fill(0);

  let avianCount = 0;
  let nonAvianCount = 0;
  let batCount = 0;
  let totalFilteredDetections = 0;

  // Dynamic rarity threshold scaled to station maturity:
  // For a veteran PUC with 1.9M detections, <0.03% (~570 detections) or <=500 all-time is genuinely scarce.
  // For a brand-new PUC with <5000 detections, <=15 all-time is scarce.
  const rareAllTimeCutoff =
    allTimeTotalDetections > 20000
      ? Math.max(25, Math.min(600, Math.round(allTimeTotalDetections * 0.0003)))
      : 15;

  for (const sp of speciesList) {
    totalFilteredDetections += sp.count;
    if (sp.isAvian) avianCount += sp.count;
    else nonAvianCount += sp.count;
    if (sp.isBat) batCount += sp.count;

    let peakIdx = -1;
    let peakVal = 0;
    let activeBinsCount = 0;
    const activeBins = [];
    for (let i = 0; i < 48; i++) {
      const c = sp.bins[i];
      if (c > 0) {
        hourlyTotals[i] += c;
        if (sp.isAvian) hourlyAvian[i] += c;
        else hourlyNonAvian[i] += c;
        activeBinsCount++;
        activeBins.push({ index: i, hour: i / 2, count: c });
        if (c > peakVal) {
          peakVal = c;
          peakIdx = i;
        }
      }
    }

    sp.activeBins = activeBins;
    sp.activeBinCount = activeBinsCount;
    sp.peakBinIndex = peakIdx;
    sp.peakHour = peakIdx >= 0 ? peakIdx / 2 : null;
    sp.peakBinCount = peakVal;

    // Yard Lifer & Yard Rarity scoring
    const allTime = sp.allTimeCount != null ? Math.max(sp.allTimeCount, sp.count) : sp.count;
    const priorAllTime = hasAllTimeHistory ? Math.max(0, allTime - sp.count) : null;
    const monthTotal = Math.max(sp.monthCount || 0, sp.count);
    const priorMonth = Math.max(0, monthTotal - sp.count);

    sp.allTimeCount = hasAllTimeHistory ? allTime : null;
    sp.priorAllTimeCount = priorAllTime;
    sp.monthCount = monthTotal;

    // 1. True Yard Lifer: zero prior detections in station's entire history!
    const stationHasOlderHistory =
      hasAllTimeHistory && allTimeTotalDetections > Math.max(totalFilteredDetections, sp.count) * 1.25;
    sp.isYardLifer = Boolean(stationHasOlderHistory && priorAllTime === 0);

    // 2. First in 30 days: returning seasonal/migratory arrival (not heard in prior 30d)
    sp.isFirstIn30d = Boolean(
      !sp.isYardLifer && periodHours <= 48 && monthMap.size > 0 && priorMonth === 0 && sp.count <= 15
    );

    // 3. Weekly eBird/BirdNET seasonal probability rarity (avian species)
    const wp = sp.isAvian ? sp.weekProbability : null;
    sp.isProbRare = Boolean(wp != null && wp < 0.05);
    sp.isProbUncommon = Boolean(wp != null && wp >= 0.05 && wp < 0.15);

    // 4. Yard Rare: historically scarce on this station
    sp.isYardRare = Boolean(
      !sp.isYardLifer &&
        !sp.isFirstIn30d &&
        hasAllTimeHistory &&
        allTime <= rareAllTimeCutoff
    );

    // Combined tier (3 = Yard Lifer, 2 = Rare [prob <5% / 1st in 30d / yard rare], 1 = Uncommon [prob 5-15%], 0 = Common)
    sp.yardTier = sp.isYardLifer
      ? 3
      : sp.isProbRare || sp.isFirstIn30d || sp.isYardRare
        ? 2
        : sp.isProbUncommon
          ? 1
          : 0;
    sp.isUnusual = sp.yardTier > 0;

    sp.nocturnalRatio = (() => {
      if (sp.count <= 0) return 0;
      let night = 0;
      let sum = 0;
      for (const b of activeBins) {
        sum += b.count;
        if (b.hour < solar.civilDawn || b.hour >= solar.civilDusk) night += b.count;
      }
      return sum > 0 ? night / sum : 0;
    })();
  }

  speciesList.sort((a, b) => b.count - a.count || a.commonName.localeCompare(b.commonName));

  // Yard highlights sorted by rarity tier (Yard Lifer -> 1st in 30d -> Yard Rare -> lowest allTimeCount)
  const yardHighlights = speciesList
    .filter((s) => s.yardTier > 0)
    .sort(
      (a, b) =>
        b.yardTier - a.yardTier ||
        (a.allTimeCount ?? 999999) - (b.allTimeCount ?? 999999) ||
        b.count - a.count
    );

  const yardLiferCount = speciesList.filter((s) => s.isYardLifer).length;
  const firstIn30dCount = speciesList.filter((s) => s.isFirstIn30d).length;
  const rareCount = speciesList.filter((s) => !s.isYardLifer && (s.isProbRare || s.isYardRare)).length;
  const uncommonCount = speciesList.filter((s) => s.yardTier === 1 && s.isProbUncommon).length;

  // Find peak half-hour bin
  let peakBin = 0;
  let peakBinCount = 0;
  for (let i = 0; i < 48; i++) {
    if (hourlyTotals[i] > peakBinCount) {
      peakBinCount = hourlyTotals[i];
      peakBin = i;
    }
  }

  // Recent detections
  const speciesById = new Map(speciesList.map((s) => [s.id, s]));
  const recentDetections = [];
  for (const node of rawData.detections?.nodes || []) {
    if (!node?.species) continue;
    const bucket = classifySpeciesBucket(node.species);
    if (classification === 'avian' && bucket !== 'avian') continue;
    if (classification === 'non_avian' && bucket === 'avian') continue;

    const dt = node.timestamp ? new Date(node.timestamp) : null;
    const localDt = dt && !Number.isNaN(dt.getTime()) ? getLocalTimeParts(dt, timezone) : null;
    const spMeta = speciesById.get(String(node.species.id));
    recentDetections.push({
      id: String(node.id),
      timestamp: node.timestamp,
      localTimeStr: localDt ? formatDecimalHour(localDt.decimalHour) : '',
      decimalHour: localDt ? localDt.decimalHour : null,
      confidence: Number(node.confidence) || 0,
      certainty: node.certainty || 'unknown',
      speciesId: String(node.species.id),
      commonName: node.species.commonName,
      scientificName: node.species.scientificName || '',
      classification: node.species.classification || 'avian',
      bucket,
      yardTier: spMeta?.yardTier || 0,
      color: node.species.color || '#4a6b5d',
      imageUrl: node.species.imageUrl || null,
      thumbnailUrl: node.species.thumbnailUrl || null,
    });
  }

  // Pick featured species for Field Journal:
  // Prefer Yard Lifer -> 1st in 30d -> Yard Rare (with photo), else recent high-certainty, else top
  const highlightWithPhoto = yardHighlights.find((s) => s.imageUrl || s.thumbnailUrl);
  const recentWithPhoto = recentDetections.find(
    (d) => (d.certainty === 'almost_certain' || d.confidence >= 0.7) && (d.imageUrl || d.thumbnailUrl)
  );
  let featuredSpecies = highlightWithPhoto || yardHighlights[0] || null;
  if (!featuredSpecies && recentWithPhoto) {
    featuredSpecies = speciesList.find((s) => s.id === recentWithPhoto.speciesId) || null;
  }
  if (!featuredSpecies) {
    featuredSpecies = speciesList.find((s) => s.imageUrl || s.thumbnailUrl) || speciesList[0] || null;
  }

  // Pick freshest PUC environmental sensor readings across the profile's stations
  let sensors = null;
  for (const st of stations) {
    const env = st.sensors?.environment;
    if (env && (env.temperature != null || env.humidity != null || env.barometricPressure != null)) {
      const tempC = env.temperature != null ? Number(env.temperature) : null;
      sensors = {
        stationId: st.id,
        stationName: st.name,
        timestamp: env.timestamp || null,
        tempC,
        tempF: tempC != null ? (tempC * 9) / 5 + 32 : null,
        humidity: env.humidity != null ? Number(env.humidity) : null,
        pressureHpa: env.barometricPressure != null ? Number(env.barometricPressure) : null,
        aqi: env.aqi != null ? Number(env.aqi) : null,
        eco2: env.eco2 != null ? Number(env.eco2) : null,
        voc: env.voc != null ? Number(env.voc) : null,
        soundDb: env.soundPressureLevel != null ? Number(env.soundPressureLevel) : null,
        lightClear: st.sensors?.light?.clear != null ? Number(st.sensors.light.clear) : null,
      };
      break;
    }
  }

  const totalDetections =
    !hasCustomFilter && classification === 'all' && rawData.counts?.detections != null
      ? Number(rawData.counts.detections)
      : totalFilteredDetections;
  const totalSpecies =
    !hasCustomFilter && classification === 'all' && rawData.counts?.species != null
      ? Math.max(Number(rawData.counts.species), speciesList.length)
      : speciesList.length;

  return {
    stationIds,
    stations,
    primaryStation,
    title:
      stations.length > 1
        ? stations.map((s) => s.name).join(' + ')
        : primaryStation.name,
    timezone,
    coords,
    solar,
    localNow,
    periodHours,
    classification,
    minConfidence: Number(minConfidence) || 0,
    minProbability: Number(minProbability) || 0,
    yardMode: 'highlight',
    allTime: {
      detections: allTimeTotalDetections,
      species: allTimeTotalSpecies,
      earliestDetectionAt,
      rareCutoff: rareAllTimeCutoff,
    },
    totals: {
      detections: totalDetections,
      species: totalSpecies,
      avianCount,
      nonAvianCount,
      batCount,
      yardLiferCount,
      firstIn30dCount,
      yardRareCount: rareCount,
      uncommonCount,
      yardHighlightCount: yardHighlights.length,
      peakBin,
      peakHour: peakBin / 2,
      peakHourLabel: formatDecimalHour(peakBin / 2),
      peakBinCount,
    },
    hourlyTotals,
    hourlyAvian,
    hourlyNonAvian,
    species: speciesList,
    yardHighlights,
    featuredSpecies,
    recentDetections,
    sensors,
    fetchedAt: now.toISOString(),
  };
}

function selectJournalLedgerSpecies(speciesList, ledgerMax, options = {}) {
  const all = Array.isArray(speciesList) ? speciesList : [];
  const cap = Math.max(1, Number(ledgerMax) || 14);
  if (all.length <= cap) {
    return { ledgerList: all, overflowList: [], promotedCount: 0 };
  }

  const yardMode = options.yardMode || 'highlight';
  const rawMax = Number(options.maxPromoted);
  const maxPromoted = Number.isFinite(rawMax) ? Math.max(0, Math.min(cap, Math.round(rawMax))) : 4;
  const minDetections = Math.max(1, Math.round(Number(options.minDetections) || 2));

  if (yardMode === 'off' || maxPromoted === 0) {
    return {
      ledgerList: all.slice(0, cap),
      overflowList: all.slice(cap),
      promotedCount: 0,
    };
  }

  const base = all.slice(0, cap);
  const tail = all.slice(cap);

  const eligibleTail = tail
    .filter((s) => (s.yardTier || 0) > 0 && (s.count || 0) >= minDetections)
    .sort(
      (a, b) =>
        (b.yardTier || 0) - (a.yardTier || 0) ||
        (a.allTimeCount ?? 999999) - (b.allTimeCount ?? 999999) ||
        (b.count || 0) - (a.count || 0)
    );

  if (eligibleTail.length === 0) {
    return {
      ledgerList: base,
      overflowList: tail,
      promotedCount: 0,
    };
  }

  const keptBase = [...base];
  const evicted = [];
  const promoted = [];

  for (const cand of eligibleTail) {
    if (promoted.length >= maxPromoted) break;
    let evictIdx = -1;
    for (let i = keptBase.length - 1; i >= 0; i--) {
      if ((keptBase[i].yardTier || 0) === 0) {
        evictIdx = i;
        break;
      }
    }
    if (evictIdx === -1) break;
    evicted.push(keptBase.splice(evictIdx, 1)[0]);
    promoted.push(cand);
  }

  if (promoted.length === 0) {
    return {
      ledgerList: base,
      overflowList: tail,
      promotedCount: 0,
    };
  }

  const promotedIds = new Set(promoted.map((s) => s.id));
  const ledgerList = [...keptBase, ...promoted];
  const remainingTail = tail.filter((s) => !promotedIds.has(s.id));
  const overflowList = [...evicted, ...remainingTail].sort((a, b) => (b.count || 0) - (a.count || 0));

  return {
    ledgerList,
    overflowList,
    promotedCount: promoted.length,
  };
}

function pickFeaturedSpecies(yardHighlights, speciesList, minDetections = 2) {
  const minDet = Math.max(1, Math.round(Number(minDetections) || 2));
  const hi = Array.isArray(yardHighlights) ? yardHighlights : [];
  const all = Array.isArray(speciesList) ? speciesList : [];

  const eligibleHi = hi.filter((s) => (s.count || 0) >= minDet);
  const eligibleAll = all.filter((s) => (s.count || 0) >= minDet);

  return (
    eligibleHi.find((s) => s.imageUrl || s.thumbnailUrl) ||
    eligibleHi[0] ||
    eligibleAll.find((s) => s.imageUrl || s.thumbnailUrl) ||
    eligibleAll[0] ||
    hi.find((s) => s.imageUrl || s.thumbnailUrl) ||
    all.find((s) => s.imageUrl || s.thumbnailUrl) ||
    all[0] ||
    null
  );
}

/**
 * Apply World Life List (from me-api) + Yard Lifer / Yard Rarity sorting/filtering
 * without mutating the cached snapshot.
 *
 * Tier hierarchy:
 *   4 = World Lifer (not on your personal me-api life list — avian only)
 *   3 = Yard Lifer (first time ever heard on this PUC)
 *   2 = First in 30d (returning seasonal arrival)
 *   1 = Yard Rare (historically scarce on this PUC)
 *   0 = Regular yard resident
 */
function applyYardModeToSnapshot(snapshot, yardMode = 'highlight', lifeListIndex = null, options = {}) {
  if (!snapshot) return snapshot;
  const mode = ['highlight', 'prioritize', 'rare_only', 'off'].includes(yardMode) ? yardMode : 'highlight';
  const featuredMinDetections = Math.max(
    1,
    Math.round(Number(options.featuredMinDetections ?? snapshot.featuredMinDetections) || 2)
  );

  if (mode === 'off') {
    const plainSpecies = snapshot.species.map((s) => ({
      ...s,
      isWorldLifer: false,
      onLifeList: null,
      isYardLifer: false,
      isFirstIn30d: false,
      isYardRare: false,
      yardTier: 0,
    }));
    const featured = pickFeaturedSpecies([], plainSpecies, featuredMinDetections);
    return {
      ...snapshot,
      yardMode: 'off',
      featuredMinDetections,
      lifeListConnected: Boolean(lifeListIndex?.active),
      lifeListCount: lifeListIndex?.count || 0,
      species: plainSpecies,
      yardHighlights: [],
      featuredSpecies: featured,
      totals: {
        ...snapshot.totals,
        worldLiferCount: 0,
        yardLiferCount: 0,
        firstIn30dCount: 0,
        yardRareCount: 0,
        yardHighlightCount: 0,
      },
    };
  }

  // Enrich species with personal World Life List status from me-api if connected
  const hasLifeList = Boolean(lifeListIndex?.active);
  const annotated = snapshot.species.map((s) => {
    if (!hasLifeList || !s.isAvian) {
      return { ...s, isWorldLifer: false, onLifeList: null };
    }
    const seen = lifeListIndex.match(s);
    const isWorldLifer = !seen;
    return {
      ...s,
      onLifeList: seen,
      isWorldLifer,
      yardTier: isWorldLifer ? 4 : s.yardTier,
    };
  });

  const yardHighlights = annotated
    .filter((s) => s.yardTier > 0)
    .sort(
      (a, b) =>
        b.yardTier - a.yardTier ||
        (a.allTimeCount ?? 999999) - (b.allTimeCount ?? 999999) ||
        b.count - a.count
    );

  const worldLiferCount = annotated.filter((s) => s.isWorldLifer).length;
  const yardLiferCount = annotated.filter((s) => s.isYardLifer && !s.isWorldLifer).length;
  const firstIn30dCount = annotated.filter((s) => s.isFirstIn30d && !s.isWorldLifer).length;
  const yardRareCount = annotated.filter((s) => !s.isWorldLifer && !s.isYardLifer && (s.isProbRare || s.isYardRare)).length;
  const uncommonCount = annotated.filter((s) => !s.isWorldLifer && s.yardTier === 1 && s.isProbUncommon).length;

  let nextSpecies = annotated;
  if (mode === 'prioritize') {
    nextSpecies = [...annotated].sort(
      (a, b) =>
        b.yardTier - a.yardTier ||
        (b.yardTier >= 2
          ? (a.weekProbability ?? 1) - (b.weekProbability ?? 1) || (a.allTimeCount ?? 999999) - (b.allTimeCount ?? 999999)
          : b.count - a.count) ||
        b.count - a.count ||
        a.commonName.localeCompare(b.commonName)
    );
  } else if (mode === 'rare_only') {
    nextSpecies = [...yardHighlights];
  }

  let hourlyTotals = snapshot.hourlyTotals;
  let peakBin = snapshot.totals.peakBin;
  let peakBinCount = snapshot.totals.peakBinCount;
  if (mode === 'rare_only') {
    hourlyTotals = new Array(48).fill(0);
    for (const sp of nextSpecies) {
      for (let i = 0; i < 48; i++) hourlyTotals[i] += sp.bins[i] || 0;
    }
    peakBin = 0;
    peakBinCount = 0;
    for (let i = 0; i < 48; i++) {
      if (hourlyTotals[i] > peakBinCount) {
        peakBinCount = hourlyTotals[i];
        peakBin = i;
      }
    }
  }

  // Promote top eligible highlight (requiring >= featuredMinDetections) to Field Journal portrait
  const featuredSpecies = pickFeaturedSpecies(yardHighlights, nextSpecies, featuredMinDetections);

  return {
    ...snapshot,
    yardMode: mode,
    featuredMinDetections,
    lifeListConnected: hasLifeList,
    lifeListCount: lifeListIndex?.count || 0,
    species: nextSpecies,
    yardHighlights,
    featuredSpecies,
    hourlyTotals,
    totals: {
      ...snapshot.totals,
      worldLiferCount,
      yardLiferCount,
      firstIn30dCount,
      yardRareCount,
      uncommonCount,
      yardHighlightCount: yardHighlights.length,
      peakBin,
      peakHour: peakBin / 2,
      peakHourLabel: formatDecimalHour(peakBin / 2),
      peakBinCount,
    },
  };
}

async function fetchBirdWeatherSnapshot(options = {}) {
  const stationIds = (options.stationIds || ['7795']).map(String).filter(Boolean);
  const periodHours = Math.max(6, Math.min(720, Number(options.periodHours) || 24));
  const classification = options.classification || 'all';
  const rawConf = Number(options.minConfidence);
  const minConfidence = Number.isFinite(rawConf) && rawConf > 0 ? Math.min(0.95, rawConf > 1 ? rawConf / 100 : rawConf) : 0;
  const rawProb = Number(options.minProbability);
  const minProbability = Number.isFinite(rawProb) && rawProb > 0 ? Math.min(0.95, rawProb > 1 ? rawProb / 100 : rawProb) : 0;
  const forceRefresh = Boolean(options.forceRefresh);

  const cacheKey = `${stationIds.join(',')}|${periodHours}|${classification}|${minConfidence.toFixed(2)}|${minProbability.toFixed(2)}`;
  const cached = snapshotCache.get(cacheKey);
  const nowMs = Date.now();
  if (!forceRefresh && cached && nowMs - cached.ts < DEFAULT_CACHE_TTL_MS) {
    return { ...cached.data, cacheHit: true };
  }

  const tomorrow = new Date(nowMs + 2 * 86400000).toISOString().slice(0, 10);
  const useConf = minConfidence > 0;
  const useProb = minProbability > 0;
  const query = buildSnapshotQuery(stationIds, useConf, useProb);
  const variables = {
    stationIds,
    period: periodInputFromHours(periodHours),
    monthPeriod: { count: 30, unit: 'day' },
    allTimePeriod: { from: '2020-01-01', to: tomorrow },
    ...(useConf ? { minConfidence } : {}),
    ...(useConf || useProb ? { minProbability } : {}),
  };

  try {
    const rawData = await graphqlRequest(query, variables);
    const snapshot = buildSnapshotFromGraphql(rawData, {
      stationIds,
      periodHours,
      classification,
      minConfidence,
      minProbability,
      now: new Date(),
    });
    snapshotCache.set(cacheKey, { ts: nowMs, data: snapshot });
    return { ...snapshot, cacheHit: false };
  } catch (err) {
    if (cached) {
      return { ...cached.data, cacheHit: true, stale: true, error: err.message };
    }
    throw err;
  }
}

/**
 * Fetch and cache a species image Buffer (in memory + DATA_DIR/image-cache).
 */
async function fetchCachedImageBuffer(url, dataDir = process.env.DATA_DIR || path.join(__dirname, '..', 'data')) {
  if (!url) return null;
  if (imageMemoryCache.has(url)) return imageMemoryCache.get(url);

  const cacheDir = path.resolve(dataDir, 'image-cache');
  const hash = crypto.createHash('sha1').update(url).digest('hex');
  const ext = url.toLowerCase().includes('.png') ? '.png' : '.jpg';
  const diskPath = path.join(cacheDir, `${hash}${ext}`);

  try {
    if (fs.existsSync(diskPath)) {
      const buf = fs.readFileSync(diskPath);
      imageMemoryCache.set(url, buf);
      return buf;
    }
  } catch {
    // ignore disk read errors
  }

  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const arrBuf = await res.arrayBuffer();
    const buf = Buffer.from(arrBuf);
    imageMemoryCache.set(url, buf);
    try {
      fs.mkdirSync(cacheDir, { recursive: true });
      fs.writeFileSync(diskPath, buf);
    } catch {
      // ignore disk write errors
    }
    return buf;
  } catch {
    return null;
  }
}

/**
 * Build a 52-week rolling annual snapshot ending today from BirdWeather
 * `topSpecies` + `dailyDetectionCounts` over 365 days.
 */
function buildAnnualSnapshotFromGraphql({ stationData, topSpeciesData, dailyData, countsData }, opts = {}) {
  const {
    stationIds = ['7795'],
    classification = 'all',
    now = new Date(),
  } = opts;

  const stations = [];
  for (let i = 0; i < stationIds.length; i++) {
    const st = stationData?.[`st_${i}`];
    if (st) {
      const latestMs = st.latestDetectionAt ? Date.parse(st.latestDetectionAt) : 0;
      stations.push({
        id: String(st.id),
        name: st.name || `Station #${st.id}`,
        timezone: st.timezone || 'America/Los_Angeles',
        coords: st.coords || null,
        latestDetectionAt: st.latestDetectionAt || null,
        isOnline: latestMs > 0 && now.getTime() - latestMs < 6 * 3600 * 1000,
        sensors: st.sensors || null,
      });
    }
  }

  const primaryStation = stations.find((s) => s.isOnline) || stations[0] || {
    id: stationIds[0] || '7795',
    name: `Station #${stationIds[0] || '7795'}`,
    timezone: 'America/Los_Angeles',
    coords: { lat: 36.993, lon: -122.0066 },
    isOnline: false,
    sensors: null,
  };
  const timezone = primaryStation.timezone || 'America/Los_Angeles';
  const coords = primaryStation.coords || { lat: 36.993, lon: -122.0066 };
  const solar = computeSolarTimes(coords.lat, coords.lon, now, timezone);

  // Build exact 364-day rolling calendar ending today (52 weeks x 7 days = 364 days)
  const localNow = getLocalTimeParts(now, timezone);
  const endDateUtc = Date.UTC(localNow.year, localNow.month - 1, localNow.day);
  const totalDays = 364;
  const startDateUtc = endDateUtc - (totalDays - 1) * 86400000;

  const dateToDayIdx = new Map();
  const dayDates = [];
  for (let d = 0; d < totalDays; d++) {
    const dt = new Date(startDateUtc + d * 86400000);
    const iso = dt.toISOString().slice(0, 10);
    dateToDayIdx.set(iso, d);
    dayDates.push({ iso, year: dt.getUTCFullYear(), month: dt.getUTCMonth() + 1, day: dt.getUTCDate() });
  }

  // Month boundary markers and astronomical season markers across the rolling 364-day axis
  const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthMarkers = [];
  const seasonMarkers = [];
  const SEASON_DATES = [
    { month: 3, day: 20, label: 'Spring' },
    { month: 6, day: 21, label: 'Summer' },
    { month: 9, day: 22, label: 'Fall' },
    { month: 12, day: 21, label: 'Winter' },
  ];

  for (let d = 0; d < totalDays; d++) {
    const cur = dayDates[d];
    const frac = d / (totalDays - 1);
    if (cur.day === 1) {
      monthMarkers.push({
        label: MONTH_NAMES[cur.month - 1],
        year: cur.year,
        dayIndex: d,
        frac,
      });
    }
    for (const sm of SEASON_DATES) {
      if (cur.month === sm.month && cur.day === sm.day) {
        seasonMarkers.push({ label: sm.label, dayIndex: d, frac });
      }
    }
  }

  // Build species lookup from topSpecies (filtered by classification)
  const speciesMap = new Map();
  for (const row of topSpeciesData || []) {
    const sp = row.species;
    if (!sp) continue;
    const bucket = classifySpeciesBucket(sp);
    if (classification === 'avian' && bucket !== 'avian') continue;
    if (classification === 'non_avian' && bucket === 'avian') continue;
    const id = String(row.speciesId || sp.id);
    speciesMap.set(id, {
      id,
      commonName: sp.commonName,
      scientificName: sp.scientificName || '',
      classification: sp.classification || 'avian',
      bucket,
      isBat: bucket === 'bat',
      isAvian: bucket === 'avian',
      color: sp.color || '#4a6b5d',
      alpha: sp.alpha || '',
      ebirdCode: sp.ebirdCode || '',
      annualCount: Number(row.count) || 0,
      weeklyRaw: new Array(52).fill(0),
    });
  }

  // Accumulate daily counts into 52 rolling 7-day weeks
  const weeklyTotalsRaw = new Array(52).fill(0);
  for (const dayRow of dailyData || []) {
    const dIdx = dateToDayIdx.get(String(dayRow.date || '').slice(0, 10));
    if (dIdx == null) continue;
    const wIdx = Math.min(51, Math.floor(dIdx / 7));
    weeklyTotalsRaw[wIdx] += Number(dayRow.total) || 0;
    for (const c of dayRow.counts || []) {
      const entry = speciesMap.get(String(c.speciesId));
      if (entry) {
        entry.weeklyRaw[wIdx] += Number(c.count) || 0;
      }
    }
  }

  // Gentle 3-point Gaussian smoothing ([0.22, 0.56, 0.22]) for organic, readable curves
  function smooth52(arr) {
    const out = new Array(52).fill(0);
    for (let i = 0; i < 52; i++) {
      const prev = arr[Math.max(0, i - 1)];
      const cur = arr[i];
      const next = arr[Math.min(51, i + 1)];
      out[i] = 0.22 * prev + 0.56 * cur + 0.22 * next;
    }
    return out;
  }

  const weeklyTotals = smooth52(weeklyTotalsRaw);
  const speciesList = [];

  for (const sp of speciesMap.values()) {
    const smoothed = smooth52(sp.weeklyRaw);
    const maxWeek = Math.max(0.0001, ...smoothed);
    const rawMax = Math.max(0, ...sp.weeklyRaw);
    if (rawMax <= 0 && sp.annualCount <= 0) continue;

    const weeklyNorm = smoothed.map((v) => v / maxWeek);

    let peakWeek = 0;
    let peakVal = -1;
    let activeWeeks = 0;
    let weightedSum = 0;
    let weightTotal = 0;
    for (let i = 0; i < 52; i++) {
      if (sp.weeklyRaw[i] > 0) activeWeeks++;
      if (smoothed[i] > peakVal) {
        peakVal = smoothed[i];
        peakWeek = i;
      }
      // Weight squared so phenology sort locks cleanly onto the main seasonal pulse
      const w = weeklyNorm[i] * weeklyNorm[i];
      weightedSum += i * w;
      weightTotal += w;
    }

    sp.weekly = smoothed;
    sp.weeklyNorm = weeklyNorm;
    sp.peakWeek = peakWeek;
    sp.peakMonthLabel = MONTH_NAMES[(dayDates[Math.min(totalDays - 1, peakWeek * 7 + 3)]?.month || 1) - 1];
    sp.phenologyCenter = weightTotal > 0 ? weightedSum / weightTotal : peakWeek;
    sp.activeWeeks = activeWeeks;
    const meanNorm = weeklyNorm.reduce((a, b) => a + b, 0) / 52;
    sp.seasonality = Math.max(0, 1 - meanNorm);
    sp.seasonalityScore = sp.seasonality * Math.min(1, Math.log10(Math.max(10, sp.annualCount)) / 3.4);
    sp.isSeasonal = sp.seasonality >= 0.68 || activeWeeks <= 34;
    sp.count = sp.annualCount;
    speciesList.push(sp);
  }

  speciesList.sort((a, b) => b.annualCount - a.annualCount);

  // Extract latest PUC sensors
  let sensors = null;
  for (const st of stations) {
    const env = st.sensors?.environment;
    if (env && (env.temperature != null || env.humidity != null || env.barometricPressure != null)) {
      const tempC = env.temperature != null ? Number(env.temperature) : null;
      sensors = {
        stationId: st.id,
        stationName: st.name,
        tempC,
        tempF: tempC != null ? (tempC * 9) / 5 + 32 : null,
        humidity: env.humidity != null ? Number(env.humidity) : null,
        pressureHpa: env.barometricPressure != null ? Number(env.barometricPressure) : null,
        aqi: env.aqi != null ? Number(env.aqi) : null,
        soundDb: env.soundPressureLevel != null ? Number(env.soundPressureLevel) : null,
      };
      break;
    }
  }

  const totalDetections = Number(countsData?.detections) || weeklyTotalsRaw.reduce((a, b) => a + b, 0);
  const totalSpecies = Number(countsData?.species) || speciesList.length;

  return {
    isAnnual: true,
    stationIds,
    stations,
    primaryStation,
    title: stations.length > 1 ? stations.map((s) => s.name).join(' + ') : primaryStation.name,
    timezone,
    coords,
    solar,
    localNow,
    periodHours: 365 * 24,
    classification,
    startDate: dayDates[0].iso,
    endDate: dayDates[totalDays - 1].iso,
    monthMarkers,
    seasonMarkers,
    weeklyTotals,
    weeklyTotalsRaw,
    totals: {
      detections: totalDetections,
      species: totalSpecies,
      peakBinCount: Math.round(Math.max(0, ...weeklyTotalsRaw)),
    },
    species: speciesList,
    sensors,
    fetchedAt: now.toISOString(),
  };
}

/**
 * Select which annual species to display based on the chosen Annual Cast mode:
 *   - 'volume'   : top N by total 365-day detection count
 *   - 'seasonal' : top N by seasonal peakedness (among well-detected species >= minAnnual)
 *   - 'balanced' : ~40% top-volume signature residents + ~60% strongest seasonal migrants
 */
function selectAnnualSpecies(speciesList, maxCount = 20, annualCast = 'balanced') {
  const list = Array.isArray(speciesList) ? speciesList : [];
  const cap = Math.max(1, Number(maxCount) || 20);
  if (list.length <= cap || annualCast === 'volume') {
    return list.slice(0, cap);
  }

  // Require enough annual detections to avoid stray single-day noise in seasonal modes
  const maxAnnual = Math.max(1, list[0]?.annualCount || 1);
  const minAnnual = maxAnnual > 10000 ? 120 : maxAnnual > 1000 ? 40 : 10;
  const solid = list.filter((s) => s.annualCount >= minAnnual);
  const pool = solid.length >= cap ? solid : list;

  const bySeasonality = [...pool].sort(
    (a, b) => (b.seasonalityScore || 0) - (a.seasonalityScore || 0) || b.annualCount - a.annualCount
  );

  if (annualCast === 'seasonal') {
    return bySeasonality.slice(0, cap);
  }

  // 'balanced': 40% top-volume anchors + 60% strongest seasonal movers (deduplicated)
  const volTarget = Math.max(2, Math.round(cap * 0.4));
  const chosen = [];
  const seen = new Set();

  for (const sp of list) {
    if (chosen.length >= volTarget) break;
    chosen.push(sp);
    seen.add(sp.id);
  }
  for (const sp of bySeasonality) {
    if (chosen.length >= cap) break;
    if (seen.has(sp.id)) continue;
    chosen.push(sp);
    seen.add(sp.id);
  }
  for (const sp of list) {
    if (chosen.length >= cap) break;
    if (seen.has(sp.id)) continue;
    chosen.push(sp);
    seen.add(sp.id);
  }
  return chosen;
}

async function fetchAnnualSnapshot(options = {}) {
  const stationIds = (options.stationIds || ['7795']).map(String).filter(Boolean);
  const classification = options.classification || 'all';
  const maxFetchSpecies = Math.max(60, Math.min(90, Number(options.limit) || 75));
  const forceRefresh = Boolean(options.forceRefresh);

  const cacheKey = `annual|${stationIds.join(',')}|${classification}|${maxFetchSpecies}`;
  const cached = annualCache.get(cacheKey);
  const nowMs = Date.now();
  if (!forceRefresh && cached && nowMs - cached.ts < ANNUAL_CACHE_TTL_MS) {
    return { ...cached.data, cacheHit: true };
  }

  const stationAliases = stationIds
    .map(
      (id, idx) => `
      st_${idx}: station(id: "${String(id).replace(/[^0-9]/g, '')}") {
        id name timezone latestDetectionAt coords { lat lon }
        sensors {
          environment { timestamp temperature humidity barometricPressure aqi soundPressureLevel }
        }
      }`
    )
    .join('\n');

  try {
    const firstQuery = `
      query AnnualTop($stationIds: [ID!], $limit: Int) {
        ${stationAliases}
        counts(stationIds: $stationIds, period: { count: 365, unit: "day" }) { detections species }
        topSpecies(stationIds: $stationIds, period: { count: 365, unit: "day" }, limit: $limit) {
          count speciesId
          species { id commonName scientificName classification color alpha ebirdCode }
        }
      }
    `;
    const first = await graphqlRequest(firstQuery, { stationIds, limit: maxFetchSpecies });
    const speciesIds = (first.topSpecies || []).map((r) => String(r.speciesId));

    let dailyData = [];
    if (speciesIds.length > 0) {
      const dailyQuery = `
        query AnnualDaily($stationIds: [ID!], $speciesIds: [ID!]) {
          dailyDetectionCounts(stationIds: $stationIds, period: { count: 365, unit: "day" }, speciesIds: $speciesIds) {
            date
            total
            counts { speciesId count }
          }
        }
      `;
      const second = await graphqlRequest(dailyQuery, { stationIds, speciesIds });
      dailyData = second.dailyDetectionCounts || [];
    }

    const snapshot = buildAnnualSnapshotFromGraphql(
      {
        stationData: first,
        topSpeciesData: first.topSpecies || [],
        dailyData,
        countsData: first.counts || {},
      },
      { stationIds, classification, now: new Date() }
    );
    annualCache.set(cacheKey, { ts: nowMs, data: snapshot });
    return { ...snapshot, cacheHit: false };
  } catch (err) {
    if (cached) {
      return { ...cached.data, cacheHit: true, stale: true, error: err.message };
    }
    throw err;
  }
}

module.exports = {
  GRAPHQL_URL,
  periodInputFromHours,
  buildSnapshotQuery,
  isBatSpecies,
  isAvianSpecies,
  classifySpeciesBucket,
  binKeyToIndex,
  buildSnapshotFromGraphql,
  buildAnnualSnapshotFromGraphql,
  selectAnnualSpecies,
  selectJournalLedgerSpecies,
  pickFeaturedSpecies,
  applyYardModeToSnapshot,
  fetchBirdWeatherSnapshot,
  fetchAnnualSnapshot,
  fetchCachedImageBuffer,
};
