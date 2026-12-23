'use strict';

const fs = require('fs');
const path = require('path');
const { createCanvas, GlobalFonts, loadImage } = require('@napi-rs/canvas');
const { formatDecimalHour } = require('../solar');

const WIDTH = 1872;
const HEIGHT = 1404;

let fontsRegistered = false;

function registerFonts() {
  if (fontsRegistered) return;
  fontsRegistered = true;

  const projectFonts = path.join(__dirname, '..', '..', 'assets', 'fonts');

  const candidates = [
    // Sans
    { family: 'BWSans', paths: [path.join(projectFonts, 'LiberationSans-Regular.ttf'), path.join(projectFonts, 'NotoSans-Regular.ttf'), '/usr/share/fonts/liberation/LiberationSans-Regular.ttf'] },
    { family: 'BWSansBold', paths: [path.join(projectFonts, 'LiberationSans-Bold.ttf'), path.join(projectFonts, 'NotoSans-Bold.ttf'), '/usr/share/fonts/liberation/LiberationSans-Bold.ttf'] },
    // Serif (for naturalist editorial headers & Latin binomials)
    { family: 'BWSerif', paths: [path.join(projectFonts, 'LiberationSerif-Regular.ttf'), '/usr/share/fonts/liberation/LiberationSerif-Regular.ttf'] },
    { family: 'BWSerifBold', paths: [path.join(projectFonts, 'LiberationSerif-Bold.ttf'), '/usr/share/fonts/liberation/LiberationSerif-Bold.ttf'] },
    { family: 'BWSerifItalic', paths: [path.join(projectFonts, 'LiberationSerif-Italic.ttf'), '/usr/share/fonts/liberation/LiberationSerif-Italic.ttf'] },
    // Mono (for tabular timestamps, counts & sensor telemetry)
    { family: 'BWMono', paths: [path.join(projectFonts, 'LiberationMono-Regular.ttf'), '/usr/share/fonts/liberation/LiberationMono-Regular.ttf'] },
    { family: 'BWMonoBold', paths: [path.join(projectFonts, 'LiberationMono-Bold.ttf'), '/usr/share/fonts/liberation/LiberationMono-Bold.ttf'] },
  ];

  const missing = [];
  for (const c of candidates) {
    let loaded = false;
    for (const p of c.paths) {
      if (fs.existsSync(p)) {
        try {
          GlobalFonts.registerFromPath(p, c.family);
          loaded = true;
          break;
        } catch {
          // try next candidate
        }
      }
    }
    if (!loaded) missing.push(c.family);
  }
  if (missing.length) {
    console.warn(`[birdweather-trmnl] Warning: missing font families: ${missing.join(', ')}`);
  }
}

function getPalette(mode = 'eink') {
  if (mode === 'color') {
    return {
      mode: 'color',
      bg: '#FAF7F1',
      surface: '#F2EDE2',
      surfaceAlt: '#EFE9DC',
      cardBg: '#FFFFFF',
      ink: '#1A2421',
      inkSoft: '#4A5752',
      inkMuted: '#78847F',
      rule: '#D8D1C3',
      ruleStrong: '#B4AA98',
      nightFill: '#DFE5EF',
      nightStroke: '#8A9BB8',
      twilightFill: '#F4DFBE',
      dayFill: '#FCFBF7',
      sunriseColor: '#C96F1A',
      sunsetColor: '#8B4A72',
      accentPrimary: '#24584A',
      accentSecondary: '#B85C2A',
      batColor: '#4B3B78',
      unusualBg: '#F4E5CE',
      unusualInk: '#7A4314',
      rareBg: '#8A4319',
      rareInk: '#FFFFFF',
      liferBg: '#C45B1A',
      liferInk: '#FFFFFF',
      liferAccent: '#C45B1A',
      coronaFill: '#B6C7BF',
      coronaStroke: '#24584A',
      nowColor: '#C43E2B',
      seriesColors: [
        '#24584A', '#C45B28', '#3B6491', '#8C3D6B',
        '#4C7D34', '#A8781A', '#564787', '#1E7A7A',
        '#A63A3A', '#6D732E', '#2E5B75', '#8C5638',
        '#476B5F', '#9E5A82',
      ],
    };
  }

  // Carefully calibrated 16-shade grayscale for TRMNL X (steps of 0x11)
  return {
    mode: 'eink',
    bg: '#FFFFFF',
    surface: '#EEEEEE',
    surfaceAlt: '#F5F5F5',
    cardBg: '#FFFFFF',
    ink: '#000000',
    inkSoft: '#333333',
    inkMuted: '#666666',
    rule: '#CCCCCC',
    ruleStrong: '#777777',
    nightFill: '#DDDDDD',
    nightStroke: '#777777',
    twilightFill: '#EEEEEE',
    dayFill: '#FFFFFF',
    sunriseColor: '#222222',
    sunsetColor: '#222222',
    accentPrimary: '#111111',
    accentSecondary: '#444444',
    batColor: '#111111',
    unusualBg: '#EEEEEE',
    unusualInk: '#222222',
    rareBg: '#444444',
    rareInk: '#FFFFFF',
    liferBg: '#111111',
    liferInk: '#FFFFFF',
    liferAccent: '#000000',
    coronaFill: '#BBBBBB',
    coronaStroke: '#333333',
    nowColor: '#000000',
    seriesColors: [
      '#111111', '#444444', '#222222', '#666666',
      '#111111', '#555555', '#333333', '#777777',
      '#222222', '#555555', '#111111', '#666666',
      '#333333', '#777777',
    ],
  };
}

function getSpeciesColor(sp, index, palette) {
  if (palette.mode === 'eink') {
    if (sp?.isBat) return '#000000';
    return palette.seriesColors[index % palette.seriesColors.length];
  }
  if (sp?.isBat) return palette.batColor;
  return palette.seriesColors[index % palette.seriesColors.length];
}

/**
 * Convert decimal hour [0..24) to canvas angle in radians.
 * - noon_top:     12:00 at -PI/2 (top), 18:00 at 0 (right), 00:00 at PI/2 (bottom), 06:00 at PI (left)
 * - midnight_top: 00:00 at -PI/2 (top), 06:00 at 0 (right), 12:00 at PI/2 (bottom), 18:00 at PI (left)
 */
function hourToAngle(hour, orientation = 'noon_top') {
  const h = ((hour % 24) + 24) % 24;
  if (orientation === 'midnight_top') {
    return (h / 24) * Math.PI * 2 - Math.PI / 2;
  }
  return ((h - 12) / 24) * Math.PI * 2 - Math.PI / 2;
}

function truncateText(ctx, text, maxWidth) {
  const str = String(text || '');
  if (ctx.measureText(str).width <= maxWidth) return str;
  let lo = 0;
  let hi = str.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(str.slice(0, mid) + '…').width <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return str.slice(0, Math.max(1, lo)) + '…';
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function drawStarIcon(ctx, cx, cy, outerR, color) {
  const innerR = outerR * 0.44;
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const ang = -Math.PI / 2 + (i * Math.PI) / 5;
    const x = cx + Math.cos(ang) * r;
    const y = cy + Math.sin(ang) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

function drawPill(ctx, x, y, text, opts = {}) {
  const {
    font = '600 18px BWSans',
    bg = '#EEEEEE',
    fg = '#000000',
    border = null,
    padX = 12,
    height = 30,
    star = false,
  } = opts;
  ctx.save();
  ctx.font = font;
  const tw = ctx.measureText(text).width;
  const starR = star ? Math.max(5.5, height * 0.24) : 0;
  const starSpace = star ? starR * 2 + 6 : 0;
  const w = tw + padX * 2 + starSpace;
  roundRectPath(ctx, x, y, w, height, height / 2);
  ctx.fillStyle = bg;
  ctx.fill();
  if (border) {
    ctx.strokeStyle = border;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  if (star) {
    drawStarIcon(ctx, x + padX + starR, y + height / 2, starR, fg);
  }
  ctx.fillStyle = fg;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(text, x + padX + starSpace, y + height / 2 + 1);
  ctx.restore();
  return w;
}

function formatPeriodLabel(periodHours) {
  const h = Number(periodHours) || 24;
  if (h >= 360 * 24) return 'Rolling 12 Months';
  if (h === 24) return 'Last 24 Hours';
  if (h % 24 === 0) return `Last ${h / 24} Days`;
  return `Last ${h} Hours`;
}

function formatDateStamp(snapshot) {
  try {
    const dt = new Date(snapshot.fetchedAt);
    return new Intl.DateTimeFormat('en-US', {
      timeZone: snapshot.timezone || 'America/Los_Angeles',
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(dt);
  } catch {
    return '';
  }
}

function getYardBadge(sp) {
  if (!sp || !sp.yardTier) return null;
  if (sp.isWorldLifer) {
    return { kind: 'lifer', short: 'LIFER', compact: 'LIFER', full: 'POTENTIAL LIFER', star: true, strong: true };
  }
  if (sp.isYardLifer) {
    return { kind: 'yard_lifer', short: 'YARD 1ST', compact: 'YARD 1ST', full: 'YARD LIFER · FIRST EVER', star: true, strong: true };
  }
  if (sp.isProbRare || sp.isYardRare) {
    return { kind: 'rare', short: 'RARE', compact: 'RARE', full: sp.isProbRare ? 'RARE THIS WEEK' : 'RARE IN YARD', star: false, strong: true };
  }
  if (sp.isFirstIn30d) {
    return { kind: 'rare', short: '1ST IN 30D', compact: 'NEW 30D', full: 'FIRST IN 30 DAYS', star: false, strong: true };
  }
  if (sp.isProbUncommon) {
    return { kind: 'uncommon', short: 'UNCOMMON', compact: 'UNCOMMON', full: 'UNCOMMON THIS WEEK', star: false, strong: false };
  }
  return null;
}

function getBadgeStyle(badge, palette) {
  if (!badge) return null;
  if (badge.kind === 'lifer' || badge.kind === 'yard_lifer') {
    return { bg: palette.liferBg, fg: palette.liferInk, border: null, star: badge.star };
  }
  if (badge.kind === 'rare') {
    return { bg: palette.rareBg, fg: palette.rareInk, border: null, star: false };
  }
  return { bg: palette.unusualBg, fg: palette.unusualInk, border: palette.ruleStrong, star: false };
}

function getHeaderHighlightCounts(snapshot, config = {}) {
  const minDet = Math.max(
    1,
    Math.round(Number(config.featuredMinDetections ?? snapshot.featuredMinDetections) || 2)
  );
  if (Array.isArray(snapshot.species)) {
    const eligible = snapshot.species.filter((s) => (s.count || 0) >= minDet);
    return {
      wl: eligible.filter((s) => s.isWorldLifer).length,
      yl: eligible.filter((s) => s.isYardLifer && !s.isWorldLifer).length,
      yr: eligible.filter((s) => !s.isWorldLifer && !s.isYardLifer && (s.isProbRare || s.isYardRare)).length,
      unc: eligible.filter((s) => !s.isWorldLifer && s.yardTier === 1 && s.isProbUncommon).length,
    };
  }
  return {
    wl: snapshot.totals?.worldLiferCount || 0,
    yl: snapshot.totals?.yardLiferCount || 0,
    yr: snapshot.totals?.yardRareCount || 0,
    unc: snapshot.totals?.uncommonCount || 0,
  };
}

/**
 * Draw consistent editorial top header bar across all 4 views.
 */
function drawHeader(ctx, snapshot, config, palette, viewSubtitle) {
  const padX = 52;
  const headerBottom = 104;

  // Title
  ctx.save();
  ctx.fillStyle = palette.ink;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.font = '700 44px BWSerifBold, BWSansBold';
  const profileTitle = config.name && config.name.trim().toLowerCase() !== 'custom' ? config.name.trim() : '';
  const titleText = profileTitle || snapshot.title || 'BirdWeather';
  ctx.fillText(titleText, padX, 58);

  const titleW = ctx.measureText(titleText).width;
  const badgeX = padX + titleW + 18;
  const stationTag =
    snapshot.stationIds.length > 1
      ? `${snapshot.stationIds.length} STATIONS`
      : `PUC #${snapshot.stationIds[0]}`;
  const stPillW = drawPill(ctx, badgeX, 28, stationTag, {
    font: '700 16px BWMonoBold, BWSansBold',
    bg: palette.surface,
    fg: palette.inkSoft,
    border: palette.rule,
    height: 30,
    padX: 12,
  });

  if (snapshot.yardMode !== 'off') {
    const { wl, yl, yr, unc } = getHeaderHighlightCounts(snapshot, config);
    if (wl > 0) {
      drawPill(ctx, badgeX + stPillW + 10, 28, `${wl} LIFER${wl === 1 ? '' : 'S'}`, {
        font: '700 15px BWMonoBold, BWSansBold',
        bg: palette.liferBg,
        fg: palette.liferInk,
        height: 30,
        padX: 12,
        star: true,
      });
    } else if (yl > 0) {
      drawPill(ctx, badgeX + stPillW + 10, 28, `${yl} YARD LIFER${yl === 1 ? '' : 'S'}`, {
        font: '700 15px BWMonoBold, BWSansBold',
        bg: palette.liferBg,
        fg: palette.liferInk,
        height: 30,
        padX: 12,
        star: true,
      });
    } else if (yr > 0) {
      drawPill(ctx, badgeX + stPillW + 10, 28, `${yr} RARE`, {
        font: '700 15px BWMonoBold, BWSansBold',
        bg: palette.rareBg,
        fg: palette.rareInk,
        height: 30,
        padX: 12,
      });
    } else if (unc > 0) {
      drawPill(ctx, badgeX + stPillW + 10, 28, `${unc} UNCOMMON`, {
        font: '700 15px BWMonoBold, BWSansBold',
        bg: palette.unusualBg,
        fg: palette.unusualInk,
        border: palette.ruleStrong,
        height: 30,
        padX: 12,
      });
    }
  }

  // Subtitle line
  ctx.font = '400 20px BWSans';
  ctx.fillStyle = palette.inkMuted;
  const periodStr = formatPeriodLabel(snapshot.periodHours);
  const classStr =
    config.classification === 'avian'
      ? ' · Birds Only'
      : config.classification === 'non_avian'
        ? ' · Bats & Non-Avian'
        : '';
  const confStr =
    snapshot.minConfidence && snapshot.minConfidence > 0.5
      ? ` · Conf ≥ ${Math.round(snapshot.minConfidence * 100)}%`
      : '';
  const probStr =
    snapshot.minProbability && snapshot.minProbability > 0
      ? ` · Prob ≥ ${Math.round(snapshot.minProbability * 100)}%`
      : '';
  const yardStr =
    snapshot.yardMode === 'rare_only'
      ? snapshot.lifeListConnected
        ? ' · Lifers & Yard Rare Only'
        : ' · Yard Lifers & Rare Only'
      : snapshot.yardMode === 'prioritize'
        ? snapshot.lifeListConnected
          ? ' · Lifers First'
          : ' · Yard Lifers First'
        : snapshot.allTime?.species
          ? ` · ${snapshot.allTime.species} all-time yard species`
          : '';
  const sub = `${viewSubtitle}  ·  ${periodStr}${classStr}${confStr}${probStr}${yardStr}`;
  ctx.fillText(sub, padX, 88);

  // Right side: Headline metrics & timestamp
  ctx.textAlign = 'right';
  const rightX = WIDTH - padX;
  const detStr = snapshot.totals.detections.toLocaleString('en-US');
  const spStr = String(snapshot.totals.species);

  ctx.font = '700 32px BWMonoBold, BWSansBold';
  ctx.fillStyle = palette.ink;
  ctx.fillText(`${detStr} detections  ·  ${spStr} species`, rightX, 54);

  const dateStr = formatDateStamp(snapshot);
  const onlineDot = snapshot.primaryStation?.isOnline ? 'LIVE' : 'OFFLINE';
  ctx.font = '400 18px BWMono, BWSans';
  ctx.fillStyle = palette.inkMuted;
  ctx.fillText(`${onlineDot}  ·  Updated ${dateStr}`, rightX, 86);

  // Clean horizontal divider
  ctx.strokeStyle = palette.ruleStrong;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padX, headerBottom);
  ctx.lineTo(WIDTH - padX, headerBottom);
  ctx.stroke();

  ctx.restore();
  return headerBottom;
}

/**
 * Draw consistent bottom PUC environmental & astronomical telemetry bar.
 * When `config.showSensors` is not enabled, omits the footer completely and
 * returns a lower `footerTop` so views reclaim and center the vertical space.
 */
function drawFooter(ctx, snapshot, config, palette) {
  if (!config.showSensors) {
    return HEIGHT - 26;
  }

  const padX = 52;
  const footerTop = HEIGHT - 72;

  ctx.save();
  ctx.strokeStyle = palette.rule;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padX, footerTop);
  ctx.lineTo(WIDTH - padX, footerTop);
  ctx.stroke();

  const cy = footerTop + 38;
  ctx.textBaseline = 'middle';
  ctx.font = '400 20px BWMono, BWSans';

  const items = [];
  if (config.showSensors !== false && snapshot.sensors) {
    const s = snapshot.sensors;
    if (s.tempF != null && s.tempC != null) {
      const tVal = config.tempUnit === 'C' ? `${s.tempC.toFixed(1)}°C` : `${Math.round(s.tempF)}°F`;
      items.push({ label: 'TEMP', value: tVal });
    }
    if (s.humidity != null) items.push({ label: 'RH', value: `${Math.round(s.humidity)}%` });
    if (s.pressureHpa != null) items.push({ label: 'BARO', value: `${Math.round(s.pressureHpa)} hPa` });
    if (s.aqi != null) items.push({ label: 'AQI', value: `${Math.round(s.aqi)}` });
    if (s.soundDb != null) items.push({ label: 'AMBIENT', value: `${s.soundDb.toFixed(1)} dB` });
  }

  let x = padX;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    ctx.font = '700 15px BWSansBold';
    ctx.fillStyle = palette.inkMuted;
    ctx.textAlign = 'left';
    ctx.fillText(it.label, x, cy);
    x += ctx.measureText(it.label).width + 8;

    ctx.font = '700 21px BWMonoBold, BWSansBold';
    ctx.fillStyle = palette.ink;
    ctx.fillText(it.value, x, cy);
    x += ctx.measureText(it.value).width + 26;

    if (i < items.length - 1) {
      ctx.fillStyle = palette.ruleStrong;
      ctx.fillText('·', x - 15, cy);
    }
  }

  if (items.length === 0) {
    ctx.font = '400 18px BWSans';
    ctx.fillStyle = palette.inkMuted;
    ctx.textAlign = 'left';
    ctx.fillText('BirdWeather Acoustic Observatory  ·  TRMNL X 1872×1404', padX, cy);
  }

  // Right side: Solar & Moon info
  const solar = snapshot.solar;
  if (solar) {
    const rightText = `Sunrise ${formatDecimalHour(solar.sunrise)}   ·   Sunset ${formatDecimalHour(solar.sunset)}   ·   ${solar.moon.name}`;
    ctx.font = '400 19px BWSans';
    ctx.fillStyle = palette.inkSoft;
    ctx.textAlign = 'right';
    ctx.fillText(rightText, WIDTH - padX, cy);
  }

  ctx.restore();
  return footerTop;
}

/**
 * Draw an annular solar twilight / night background ring on a 24-hour clock.
 */
function drawSolarAnnulus(ctx, cx, cy, innerR, outerR, solar, orientation, palette) {
  if (!solar) return;

  function fillArcSpan(startH, endH, fillStyle) {
    let a0 = hourToAngle(startH, orientation);
    let a1 = hourToAngle(endH, orientation);
    while (a1 <= a0) a1 += Math.PI * 2;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, outerR, a0, a1, false);
    ctx.arc(cx, cy, innerR, a1, a0, true);
    ctx.closePath();
    ctx.fillStyle = fillStyle;
    ctx.fill();
    ctx.restore();
  }

  // Full daylight base
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
  ctx.arc(cx, cy, innerR, Math.PI * 2, 0, true);
  ctx.closePath();
  ctx.fillStyle = palette.dayFill;
  ctx.fill();
  ctx.restore();

  // Dawn & dusk twilight wedges
  fillArcSpan(solar.nauticalDawn, solar.sunrise, palette.twilightFill);
  fillArcSpan(solar.sunset, solar.nauticalDusk, palette.twilightFill);

  // Night wedge (nautical dusk -> nautical dawn across midnight)
  fillArcSpan(solar.nauticalDusk, solar.nauticalDawn, palette.nightFill);
}

/**
 * Draw clean 24-hour clock bezel (ticks + labels + sunrise/sunset lines + "now" pointer).
 */
function drawClockBezel(ctx, cx, cy, outerR, innerLineR, solar, localNow, orientation, palette, opts = {}) {
  const showAllTwoHours = opts.showAllTwoHours !== false;
  const labelRadius = outerR + (opts.labelOffset || 30);

  ctx.save();

  // Outer circle stroke
  ctx.strokeStyle = palette.ruleStrong;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
  ctx.stroke();

  // 48 half-hour ticks
  for (let i = 0; i < 48; i++) {
    const h = i / 2;
    const ang = hourToAngle(h, orientation);
    const isCardinal = h % 6 === 0;
    const isEvenHour = i % 4 === 0;
    const isWholeHour = i % 2 === 0;
    const tickLen = isCardinal ? 14 : isWholeHour ? 9 : 4.5;

    ctx.strokeStyle = isCardinal ? palette.ink : isWholeHour ? palette.inkSoft : palette.ruleStrong;
    ctx.lineWidth = isCardinal ? 2.5 : isWholeHour ? 1.5 : 1;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(ang) * outerR, cy + Math.sin(ang) * outerR);
    ctx.lineTo(cx + Math.cos(ang) * (outerR + tickLen), cy + Math.sin(ang) * (outerR + tickLen));
    ctx.stroke();

    if (isCardinal || (showAllTwoHours && isEvenHour)) {
      let lbl = '';
      if (h === 0) lbl = '12a';
      else if (h === 12) lbl = '12p';
      else if (h < 12) lbl = `${h}a`;
      else lbl = `${h - 12}p`;

      ctx.font = isCardinal ? '700 22px BWMonoBold, BWSansBold' : '400 17px BWMono, BWSans';
      ctx.fillStyle = isCardinal ? palette.ink : palette.inkMuted;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(lbl, cx + Math.cos(ang) * labelRadius, cy + Math.sin(ang) * labelRadius);
    }
  }

  // Sunrise & Sunset radial hairlines
  if (solar && opts.showSunLines !== false) {
    const sunMarkers = [
      { hour: solar.sunrise, label: `☀ ${formatDecimalHour(solar.sunrise)}`, color: palette.sunriseColor },
      { hour: solar.sunset, label: `☾ ${formatDecimalHour(solar.sunset)}`, color: palette.sunsetColor },
    ];
    for (const m of sunMarkers) {
      const ang = hourToAngle(m.hour, orientation);
      ctx.save();
      ctx.strokeStyle = m.color;
      ctx.lineWidth = 1.6;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * innerLineR, cy + Math.sin(ang) * innerLineR);
      ctx.lineTo(cx + Math.cos(ang) * outerR, cy + Math.sin(ang) * outerR);
      ctx.stroke();
      ctx.restore();
    }
  }

  // Current time triangle pointer on outer rim
  if (localNow && Number.isFinite(localNow.decimalHour) && opts.showNow !== false) {
    const ang = hourToAngle(localNow.decimalHour, orientation);
    const tipR = outerR - 2;
    const baseR = outerR + 13;
    const perp = ang + Math.PI / 2;
    ctx.fillStyle = palette.nowColor;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(ang) * tipR, cy + Math.sin(ang) * tipR);
    ctx.lineTo(cx + Math.cos(ang) * baseR + Math.cos(perp) * 6, cy + Math.sin(ang) * baseR + Math.sin(perp) * 6);
    ctx.lineTo(cx + Math.cos(ang) * baseR - Math.cos(perp) * 6, cy + Math.sin(ang) * baseR - Math.sin(perp) * 6);
    ctx.closePath();
    ctx.fill();
  }

  ctx.restore();
}

/**
 * Draw a crisp little bat silhouette badge next to bat species names.
 */
function drawBatIcon(ctx, cx, cy, size, color) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, -size * 0.25);
  ctx.quadraticCurveTo(size * 0.45, -size * 0.75, size, -size * 0.15);
  ctx.quadraticCurveTo(size * 0.65, size * 0.05, size * 0.45, size * 0.4);
  ctx.quadraticCurveTo(size * 0.2, size * 0.1, 0, size * 0.45);
  ctx.quadraticCurveTo(-size * 0.2, size * 0.1, -size * 0.45, size * 0.4);
  ctx.quadraticCurveTo(-size * 0.65, size * 0.05, -size, -size * 0.15);
  ctx.quadraticCurveTo(-size * 0.45, -size * 0.75, 0, -size * 0.25);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * Draw a compact 48-bin sparkline with optional sunrise/sunset hairline ticks.
 */
function drawMiniSparkline(ctx, x, y, w, h, bins, solar, color, palette) {
  ctx.save();
  // Night shading bands behind sparkline
  if (solar) {
    const xOf = (hr) => x + (hr / 24) * w;
    ctx.fillStyle = palette.nightFill;
    ctx.fillRect(x, y, xOf(solar.civilDawn) - x, h);
    ctx.fillRect(xOf(solar.civilDusk), y, x + w - xOf(solar.civilDusk), h);
  }

  // Baseline
  ctx.strokeStyle = palette.rule;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x, y + h);
  ctx.lineTo(x + w, y + h);
  ctx.stroke();

  let maxVal = 0;
  for (let i = 0; i < 48; i++) {
    if (bins[i] > maxVal) maxVal = bins[i];
  }
  if (maxVal > 0) {
    const colW = w / 48;
    ctx.fillStyle = color;
    for (let i = 0; i < 48; i++) {
      const c = bins[i];
      if (c <= 0) continue;
      // sqrt scaling so low counts stay visible next to big dawn peaks
      const barH = Math.max(2.5, (Math.sqrt(c) / Math.sqrt(maxVal)) * (h - 2));
      ctx.fillRect(x + i * colW + 0.4, y + h - barH, Math.max(1.8, colW - 0.8), barH);
    }
  }
  ctx.restore();
}

function createBaseCanvas(palette) {
  registerFonts();
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  return { canvas, ctx };
}

module.exports = {
  WIDTH,
  HEIGHT,
  registerFonts,
  getPalette,
  getSpeciesColor,
  hourToAngle,
  truncateText,
  roundRectPath,
  drawStarIcon,
  drawPill,
  getYardBadge,
  getBadgeStyle,
  getHeaderHighlightCounts,
  formatPeriodLabel,
  formatDateStamp,
  drawHeader,
  drawFooter,
  drawSolarAnnulus,
  drawClockBezel,
  drawBatIcon,
  drawMiniSparkline,
  createBaseCanvas,
  loadImage,
};
