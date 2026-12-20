'use strict';

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;

/**
 * Get the UTC offset in hours (e.g. -8 for PST, -7 for PDT) for a Date in an IANA timezone.
 */
function getTimezoneOffsetHours(date, timeZone) {
  try {
    const dtf = new Intl.DateTimeFormat('en-US', {
      timeZone: timeZone || 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    const parts = {};
    for (const p of dtf.formatToParts(date)) {
      if (p.type !== 'literal') parts[p.type] = Number(p.value);
    }
    const hr = parts.hour === 24 ? 0 : parts.hour;
    const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, hr, parts.minute, parts.second);
    return Math.round((asUtc - date.getTime()) / 60000) / 60;
  } catch {
    return -date.getTimezoneOffset() / 60;
  }
}

/**
 * Get local clock decimal hour (0..24) and local date parts for an IANA timezone.
 */
function getLocalTimeParts(date, timeZone) {
  try {
    const dtf = new Intl.DateTimeFormat('en-US', {
      timeZone: timeZone || 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    const parts = {};
    for (const p of dtf.formatToParts(date)) {
      if (p.type !== 'literal') parts[p.type] = Number(p.value);
    }
    const hour = parts.hour === 24 ? 0 : parts.hour;
    return {
      year: parts.year,
      month: parts.month,
      day: parts.day,
      hour,
      minute: parts.minute,
      second: parts.second,
      decimalHour: hour + parts.minute / 60 + parts.second / 3600,
    };
  } catch {
    return {
      year: date.getFullYear(),
      month: date.getMonth() + 1,
      day: date.getDate(),
      hour: date.getHours(),
      minute: date.getMinutes(),
      second: date.getSeconds(),
      decimalHour: date.getHours() + date.getMinutes() / 60 + date.getSeconds() / 3600,
    };
  }
}

/**
 * Day of year (1..366) from calendar date.
 */
function dayOfYear(year, month, day) {
  const start = Date.UTC(year, 0, 0);
  const current = Date.UTC(year, month - 1, day);
  return Math.floor((current - start) / 86400000);
}

/**
 * Compute sunrise/sunset/twilight decimal local hours for a given lat/lon/date/timezone
 * using the NOAA simplified solar equation (accurate to ~2 minutes).
 */
function computeSolarTimes(lat, lon, date = new Date(), timeZone = 'America/Los_Angeles') {
  const safeLat = Number.isFinite(lat) ? lat : 36.993;
  const safeLon = Number.isFinite(lon) ? lon : -122.0066;
  const local = getLocalTimeParts(date, timeZone);
  const tzOffset = getTimezoneOffsetHours(date, timeZone);
  const n = dayOfYear(local.year, local.month, local.day);

  // Fractional year in radians
  const gamma = ((2 * Math.PI) / 365) * (n - 1);
  // Equation of time (minutes)
  const eqTime =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(gamma) -
      0.032077 * Math.sin(gamma) -
      0.014615 * Math.cos(2 * gamma) -
      0.040849 * Math.sin(2 * gamma));
  // Solar declination angle (radians)
  const decl =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);

  const solarNoonMin = 720 - 4 * safeLon - eqTime + tzOffset * 60;

  function hourPairForZenith(zenithDeg) {
    const cosH =
      Math.cos(zenithDeg * RAD) / (Math.cos(safeLat * RAD) * Math.cos(decl)) -
      Math.tan(safeLat * RAD) * Math.tan(decl);
    if (cosH > 1) return { rise: null, set: null }; // polar night
    if (cosH < -1) return { rise: 0, set: 24 }; // midnight sun
    const haDeg = Math.acos(cosH) * DEG;
    const riseMin = solarNoonMin - 4 * haDeg;
    const setMin = solarNoonMin + 4 * haDeg;
    return {
      rise: ((riseMin / 60) % 24 + 24) % 24,
      set: ((setMin / 60) % 24 + 24) % 24,
    };
  }

  const sun = hourPairForZenith(90.833); // Official sunrise/sunset
  const civil = hourPairForZenith(96); // Civil twilight (-6 deg)
  const nautical = hourPairForZenith(102); // Nautical twilight (-12 deg)

  const moon = computeMoonPhase(date);

  return {
    nauticalDawn: nautical.rise ?? 5.5,
    civilDawn: civil.rise ?? 6.2,
    sunrise: sun.rise ?? 6.8,
    solarNoon: ((solarNoonMin / 60) % 24 + 24) % 24,
    sunset: sun.set ?? 17.5,
    civilDusk: civil.set ?? 18.0,
    nauticalDusk: nautical.set ?? 18.7,
    daylightHours: sun.rise != null && sun.set != null ? Math.max(0, sun.set - sun.rise) : 12,
    moon,
  };
}

/**
 * Synodic moon phase approximation (0 = New Moon, 0.5 = Full Moon, 1 = New Moon).
 */
function computeMoonPhase(date = new Date()) {
  const SYNODIC_MONTH = 29.53058867;
  // Known New Moon: 2000-01-06 18:14 UTC
  const KNOWN_NEW_MOON = Date.UTC(2000, 0, 6, 18, 14, 0);
  const days = (date.getTime() - KNOWN_NEW_MOON) / 86400000;
  const phase = ((days % SYNODIC_MONTH) + SYNODIC_MONTH) % SYNODIC_MONTH / SYNODIC_MONTH;
  const illumination = (1 - Math.cos(phase * 2 * Math.PI)) / 2;

  let name = 'New Moon';
  if (phase < 0.03 || phase > 0.97) name = 'New Moon';
  else if (phase < 0.22) name = 'Waxing Crescent';
  else if (phase < 0.28) name = 'First Quarter';
  else if (phase < 0.47) name = 'Waxing Gibbous';
  else if (phase < 0.53) name = 'Full Moon';
  else if (phase < 0.72) name = 'Waning Gibbous';
  else if (phase < 0.78) name = 'Last Quarter';
  else name = 'Waning Crescent';

  return { phase, illumination, name };
}

function formatDecimalHour(h, use24h = false) {
  if (!Number.isFinite(h)) return '--:--';
  const totalMin = Math.round(((h % 24 + 24) % 24) * 60) % 1440;
  const hh = Math.floor(totalMin / 60);
  const mm = totalMin % 60;
  const padM = String(mm).padStart(2, '0');
  if (use24h) return `${String(hh).padStart(2, '0')}:${padM}`;
  const suffix = hh >= 12 ? 'p' : 'a';
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  return `${h12}:${padM}${suffix}`;
}

module.exports = {
  getTimezoneOffsetHours,
  getLocalTimeParts,
  computeSolarTimes,
  computeMoonPhase,
  formatDecimalHour,
};
