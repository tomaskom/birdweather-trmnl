'use strict';

const { createCanvas, loadImage } = require('@napi-rs/canvas');
const {
  registerFonts,
  getPalette,
  getSpeciesColor,
  hourToAngle,
  truncateText,
  roundRectPath,
  drawPill,
  getYardBadge,
  getBadgeStyle,
  getHeaderHighlightCounts,
  formatPeriodLabel,
  formatDateStamp,
  drawBatIcon,
} = require('./common');
const { selectAnnualSpecies, selectJournalLedgerSpecies } = require('../birdweather');
const { formatDecimalHour } = require('../solar');

const OG_WIDTH = 800;
const OG_HEIGHT = 480;

function getOgPalette(mode = 'eink') {
  if (mode === 'color') {
    return getPalette('color');
  }
  // Exact 4-shade TRMNL OG palette (#000000, #555555, #AAAAAA, #FFFFFF)
  return {
    mode: 'eink',
    bg: '#FFFFFF',
    surface: '#FFFFFF',
    surfaceAlt: '#FFFFFF',
    cardBg: '#FFFFFF',
    ink: '#000000',
    inkSoft: '#555555',
    inkMuted: '#555555',
    rule: '#AAAAAA',
    ruleStrong: '#555555',
    nightFill: '#AAAAAA',
    twilightFill: '#AAAAAA',
    dayFill: '#FFFFFF',
    sunriseColor: '#555555',
    sunsetColor: '#555555',
    accentPrimary: '#000000',
    accentSecondary: '#555555',
    batColor: '#000000',
    unusualBg: '#FFFFFF',
    unusualInk: '#000000',
    rareBg: '#555555',
    rareInk: '#FFFFFF',
    liferBg: '#000000',
    liferInk: '#FFFFFF',
    liferAccent: '#000000',
    coronaFill: '#AAAAAA',
    coronaStroke: '#555555',
    nowColor: '#000000',
    seriesColors: ['#000000', '#555555'],
  };
}

function createOgCanvas(palette) {
  registerFonts();
  const canvas = createCanvas(OG_WIDTH, OG_HEIGHT);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, OG_WIDTH, OG_HEIGHT);
  return { canvas, ctx };
}

function formatCompactCount(n) {
  if (n >= 100_000) return `${Math.round(n / 1000)}k`;
  if (n >= 10_000) return `${(n / 1000).toFixed(1)}k`;
  if (n >= 1_000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

function hexToRgba(hex, alpha) {
  const m = String(hex || '').replace('#', '');
  if (m.length !== 6) return `rgba(40,40,40,${alpha})`;
  const r = parseInt(m.slice(0, 2), 16);
  const g = parseInt(m.slice(2, 4), 16);
  const b = parseInt(m.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

function traceSmoothCurve(ctx, pts, moveToFirst = true) {
  if (!pts.length) return;
  if (moveToFirst) ctx.moveTo(pts[0].x, pts[0].y);
  else ctx.lineTo(pts[0].x, pts[0].y);
  if (pts.length === 1) return;
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i].x + pts[i + 1].x) / 2;
    const my = (pts[i].y + pts[i + 1].y) / 2;
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last.x, last.y);
}

/**
 * Draw crisp compact header for 800x480 TRMNL OG.
 */
function drawOgHeader(ctx, snapshot, config, palette, viewSubtitle) {
  const padX = 18;
  const headerBottom = 46;

  ctx.save();
  ctx.textBaseline = 'alphabetic';

  // Left: Station title + optional highlight pill
  ctx.textAlign = 'left';
  ctx.font = '700 20px BWSerifBold, BWSansBold';
  ctx.fillStyle = palette.ink;
  const profileTitle = config.name && config.name.trim().toLowerCase() !== 'custom' ? config.name.trim() : '';
  const rawTitle = profileTitle || snapshot.title || 'BirdWeather';
  const titleStr = truncateText(ctx, rawTitle, 290);
  ctx.fillText(titleStr, padX, 24);

  const titleW = ctx.measureText(titleStr).width;
  let pillX = padX + titleW + 8;

  if (snapshot.yardMode !== 'off' && !snapshot.isAnnual) {
    const { wl, yl, yr, unc } = getHeaderHighlightCounts(snapshot, config);
    if (wl > 0) {
      drawPill(ctx, pillX, 8, `${wl} LIFER${wl > 1 ? 'S' : ''}`, {
        font: '700 10px BWMonoBold, BWSansBold',
        bg: palette.liferBg,
        fg: palette.liferInk,
        border: palette.liferBg,
        height: 18,
        padX: 6,
        star: true,
      });
    } else if (yl > 0) {
      drawPill(ctx, pillX, 8, `${yl} YARD 1ST`, {
        font: '700 10px BWMonoBold, BWSansBold',
        bg: palette.rareBg,
        fg: palette.rareInk,
        border: palette.rareBg,
        height: 18,
        padX: 6,
        star: true,
      });
    } else if (yr > 0) {
      drawPill(ctx, pillX, 8, `${yr} RARE`, {
        font: '700 10px BWMonoBold, BWSansBold',
        bg: palette.rareBg,
        fg: palette.rareInk,
        border: palette.rareBg,
        height: 18,
        padX: 6,
      });
    } else if (unc > 0) {
      drawPill(ctx, pillX, 8, `${unc} UNCOMMON`, {
        font: '700 10px BWMonoBold, BWSansBold',
        bg: palette.unusualBg,
        fg: palette.unusualInk,
        border: palette.ruleStrong,
        height: 18,
        padX: 6,
      });
    }
  }

  // Subtitle line
  const periodStr = formatPeriodLabel(snapshot.periodHours);
  const classStr =
    config.classification === 'avian'
      ? ' · Birds'
      : config.classification === 'non_avian'
        ? ' · Bats'
        : '';
  const confStr =
    !snapshot.isAnnual && snapshot.minConfidence && snapshot.minConfidence > 0.5
      ? ` · Conf ≥ ${Math.round(snapshot.minConfidence * 100)}%`
      : '';
  const probStr =
    !snapshot.isAnnual && snapshot.minProbability && snapshot.minProbability > 0
      ? ` · Prob ≥ ${Math.round(snapshot.minProbability * 100)}%`
      : '';

  ctx.font = '400 11px BWSans';
  ctx.fillStyle = palette.inkMuted;
  const sub = `${viewSubtitle} · ${periodStr}${classStr}${confStr}${probStr}`;
  ctx.fillText(truncateText(ctx, sub, 470), padX, 39);

  // Right: Headline metrics & timestamp
  const rightX = OG_WIDTH - padX;
  ctx.textAlign = 'right';
  const detStr = (snapshot.totals?.detections || 0).toLocaleString('en-US');
  const spStr = String(snapshot.totals?.species || 0);

  ctx.font = '700 15px BWMonoBold, BWSansBold';
  ctx.fillStyle = palette.ink;
  ctx.fillText(`${detStr} det · ${spStr} spp`, rightX, 22);

  const dateStr = formatDateStamp(snapshot);
  const onlineDot = snapshot.primaryStation?.isOnline ? 'LIVE' : 'OFFLINE';
  ctx.font = '400 10.5px BWMono, BWSans';
  ctx.fillStyle = palette.inkMuted;
  ctx.fillText(`${onlineDot} · ${dateStr}`, rightX, 39);

  // Divider
  ctx.strokeStyle = palette.ruleStrong;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padX, headerBottom);
  ctx.lineTo(OG_WIDTH - padX, headerBottom);
  ctx.stroke();

  ctx.restore();
  return headerBottom;
}

/**
 * Draw compact bottom telemetry bar for 800x480 TRMNL OG.
 * When `config.showSensors` is not enabled, omits the footer completely and
 * returns a lower `footerTop` so the frame centers cleanly.
 */
function drawOgFooter(ctx, snapshot, config, palette) {
  if (!config.showSensors) {
    return OG_HEIGHT - 12;
  }

  const padX = 18;
  const footerTop = OG_HEIGHT - 26;
  const cy = footerTop + 14;

  ctx.save();
  ctx.strokeStyle = palette.rule;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padX, footerTop);
  ctx.lineTo(OG_WIDTH - padX, footerTop);
  ctx.stroke();

  ctx.textBaseline = 'middle';
  const parts = [];
  if (config.showSensors !== false && snapshot.sensors) {
    const s = snapshot.sensors;
    if (s.tempF != null && s.tempC != null) {
      parts.push(config.tempUnit === 'C' ? `${s.tempC.toFixed(1)}°C` : `${Math.round(s.tempF)}°F`);
    }
    if (s.humidity != null) parts.push(`${Math.round(s.humidity)}% RH`);
    if (s.pressureHpa != null) parts.push(`${Math.round(s.pressureHpa)} hPa`);
    if (s.soundDb != null) parts.push(`${s.soundDb.toFixed(1)} dB`);
  }

  ctx.textAlign = 'left';
  ctx.font = '700 11px BWMonoBold, BWSansBold';
  ctx.fillStyle = parts.length ? palette.ink : palette.inkMuted;
  const leftText = parts.length ? parts.join('  ·  ') : 'BirdWeather · TRMNL OG 800×480';
  ctx.fillText(truncateText(ctx, leftText, 410), padX, cy);

  if (snapshot.solar) {
    const rightText = `Rise ${formatDecimalHour(snapshot.solar.sunrise)} · Set ${formatDecimalHour(snapshot.solar.sunset)} · ${snapshot.solar.moon.name}`;
    ctx.textAlign = 'right';
    ctx.font = '400 11px BWSans';
    ctx.fillStyle = palette.inkSoft;
    ctx.fillText(rightText, OG_WIDTH - padX, cy);
  }

  ctx.restore();
  return footerTop;
}

/**
 * Compact 48-bin sparkline tuned for crisp 2-bit rendering on 800x480.
 */
function drawOgSparkline(ctx, x, y, w, h, bins, solar, color, palette) {
  ctx.save();
  if (solar) {
    const xOf = (hr) => x + (hr / 24) * w;
    ctx.fillStyle = palette.mode === 'eink' ? '#AAAAAA' : palette.nightFill;
    ctx.fillRect(x, y, Math.max(0, xOf(solar.civilDawn) - x), h);
    ctx.fillRect(xOf(solar.civilDusk), y, Math.max(0, x + w - xOf(solar.civilDusk)), h);
  }

  ctx.strokeStyle = palette.ruleStrong;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x, y + h);
  ctx.lineTo(x + w, y + h);
  ctx.stroke();

  let maxVal = 0;
  for (let i = 0; i < 48; i++) {
    if ((bins?.[i] || 0) > maxVal) maxVal = bins[i];
  }
  if (maxVal > 0) {
    const colW = w / 48;
    ctx.fillStyle = palette.mode === 'eink' ? '#000000' : color;
    for (let i = 0; i < 48; i++) {
      const c = bins?.[i] || 0;
      if (c <= 0) continue;
      const barH = Math.max(2, (Math.sqrt(c) / Math.sqrt(maxVal)) * (h - 2));
      ctx.fillRect(x + i * colW, y + h - barH, Math.max(1.5, colW - 0.5), barH);
    }
  }
  ctx.restore();
}

/**
 * Compact 24-hour noon-top mini-dial for TRMNL OG Journal card.
 */
function drawOgMiniDial(ctx, cx, cy, outerR, snapshot, palette) {
  const orientation = 'noon_top';
  const innerR = Math.round(outerR * 0.36);

  ctx.save();
  // Night sector shading
  if (snapshot.solar) {
    let a0 = hourToAngle(snapshot.solar.nauticalDusk, orientation);
    let a1 = hourToAngle(snapshot.solar.nauticalDawn, orientation);
    while (a1 <= a0) a1 += Math.PI * 2;
    ctx.beginPath();
    ctx.arc(cx, cy, outerR, a0, a1, false);
    ctx.arc(cx, cy, innerR, a1, a0, true);
    ctx.closePath();
    ctx.fillStyle = palette.nightFill;
    ctx.fill();
  }

  // Radial 48-bin bars
  const maxTotal = Math.max(1, ...(snapshot.hourlyTotals || [1]));
  const binArc = (Math.PI * 2) / 48;
  for (let i = 0; i < 48; i++) {
    const val = snapshot.hourlyTotals?.[i] || 0;
    if (val <= 0) continue;
    const ang = hourToAngle(i / 2 + 0.25, orientation);
    const a0 = ang - binArc * 0.42;
    const a1 = ang + binArc * 0.42;
    const r1 = innerR + 2 + (Math.sqrt(val) / Math.sqrt(maxTotal)) * (outerR - innerR - 4);
    ctx.beginPath();
    ctx.arc(cx, cy, r1, a0, a1, false);
    ctx.arc(cx, cy, innerR + 2, a1, a0, true);
    ctx.closePath();
    ctx.fillStyle = palette.accentPrimary;
    ctx.fill();
  }

  // Inner core + outer bezel
  ctx.fillStyle = palette.cardBg;
  ctx.beginPath();
  ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = palette.ruleStrong;
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.strokeStyle = palette.ink;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
  ctx.stroke();

  // Cardinal labels (noon at top!)
  const cardinals = [
    { h: 12, lbl: '12p' },
    { h: 18, lbl: '6p' },
    { h: 0, lbl: '12a' },
    { h: 6, lbl: '6a' },
  ];
  ctx.font = '700 9.5px BWMonoBold, BWSansBold';
  ctx.fillStyle = palette.ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const c of cardinals) {
    const ang = hourToAngle(c.h, orientation);
    ctx.fillText(c.lbl, cx + Math.cos(ang) * (outerR + 11), cy + Math.sin(ang) * (outerR + 11));
  }

  // Now marker triangle
  if (snapshot.localNow && Number.isFinite(snapshot.localNow.decimalHour)) {
    const ang = hourToAngle(snapshot.localNow.decimalHour, orientation);
    const tipR = outerR - 1;
    const baseR = outerR + 6;
    const perp = ang + Math.PI / 2;
    ctx.fillStyle = palette.nowColor;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(ang) * tipR, cy + Math.sin(ang) * tipR);
    ctx.lineTo(cx + Math.cos(ang) * baseR + Math.cos(perp) * 3.5, cy + Math.sin(ang) * baseR + Math.sin(perp) * 3.5);
    ctx.lineTo(cx + Math.cos(ang) * baseR - Math.cos(perp) * 3.5, cy + Math.sin(ang) * baseR - Math.sin(perp) * 3.5);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

/**
 * Native 800x480 TRMNL OG View: Naturalist Field Journal
 */
async function renderOgJournalView(snapshot, config = {}, assets = {}) {
  const mode = config.mode === 'color' ? 'color' : 'eink';
  const palette = getOgPalette(mode);
  const { canvas, ctx } = createOgCanvas(palette);
  const ditherRegions = [];

  const headerBottom = drawOgHeader(ctx, snapshot, config, palette, 'Field Journal');
  const footerTop = drawOgFooter(ctx, snapshot, config, palette);

  const padX = 18;
  const colGap = 14;
  const leftW = 246;
  const rightX = padX + leftW + colGap;
  const rightW = OG_WIDTH - padX - rightX;

  // --- LEFT COLUMN: Featured Visitor Plate + Mini 24h Rhythm Dial ---
  const feat = snapshot.featuredSpecies || snapshot.species?.[0] || null;
  const hasFooter = Boolean(config.showSensors);
  const leftTop = headerBottom + (hasFooter ? 10 : 12);
  const dialCardH = 114;
  const cardGap = 10;
  const plateCardH = footerTop - leftTop - dialCardH - cardGap - (hasFooter ? 8 : 0);

  roundRectPath(ctx, padX, leftTop, leftW, plateCardH, 8);
  ctx.fillStyle = palette.cardBg;
  ctx.fill();
  ctx.strokeStyle = palette.ruleStrong;
  ctx.lineWidth = 1.2;
  ctx.stroke();

  const imgPad = 9;
  const imgX = padX + imgPad;
  const imgY = leftTop + imgPad;
  const imgW = leftW - imgPad * 2;
  const imgH = Math.max(96, plateCardH - 116);

  ctx.save();
  let drewPhoto = false;
  if (assets.featuredImageBuffer) {
    try {
      const img = await loadImage(assets.featuredImageBuffer);
      const scale = Math.min(imgW / img.width, imgH / img.height);
      const dw = Math.round(img.width * scale);
      const dh = Math.round(img.height * scale);
      const dx = Math.round(imgX + (imgW - dw) / 2);
      const dy = Math.round(imgY + (imgH - dh) / 2);

      if (dw < imgW - 4 || dh < imgH - 4) {
        roundRectPath(ctx, imgX, imgY, imgW, imgH, 5);
        ctx.fillStyle = mode === 'eink' ? '#FFFFFF' : palette.surface;
        ctx.fill();
        ctx.strokeStyle = palette.rule;
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      ctx.save();
      roundRectPath(ctx, dx, dy, dw, dh, 4);
      ctx.clip();
      ctx.drawImage(img, dx, dy, dw, dh);
      ctx.restore();

      roundRectPath(ctx, dx, dy, dw, dh, 4);
      ctx.strokeStyle = palette.ruleStrong;
      ctx.lineWidth = 1;
      ctx.stroke();

      drewPhoto = true;
      ditherRegions.push({ x: dx, y: dy, w: dw, h: dh });
    } catch {
      drewPhoto = false;
    }
  }

  if (!drewPhoto) {
    roundRectPath(ctx, imgX, imgY, imgW, imgH, 5);
    ctx.fillStyle = palette.surface;
    ctx.fill();
    ctx.strokeStyle = palette.rule;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.font = '400 12px BWSerifItalic, BWSans';
    ctx.fillStyle = palette.inkMuted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(truncateText(ctx, feat ? feat.commonName : 'No detections', imgW - 12), imgX + imgW / 2, imgY + imgH / 2);
  }
  ctx.restore();

  // Caption block
  const capY = imgY + imgH + 8;
  if (feat) {
    const yb = getYardBadge(feat);
    const bs = getBadgeStyle(yb, palette);
    const badgeLabel = yb ? yb.compact : feat.isBat ? 'BAT' : 'FEATURED';

    drawPill(ctx, imgX, capY, badgeLabel, {
      font: '700 9.5px BWMonoBold, BWSansBold',
      bg: bs ? bs.bg : palette.surface,
      fg: bs ? bs.fg : palette.ink,
      border: bs ? bs.border : palette.ruleStrong,
      height: 17,
      padX: 6,
      star: Boolean(bs?.star),
    });

    if (feat.alpha) {
      ctx.font = '700 10.5px BWMonoBold, BWSansBold';
      ctx.fillStyle = palette.inkMuted;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(feat.alpha, imgX + imgW, capY + 8.5);
    }

    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.font = '700 16px BWSerifBold, BWSansBold';
    ctx.fillStyle = palette.ink;
    ctx.fillText(truncateText(ctx, feat.commonName, imgW), imgX, capY + 35);

    if (feat.scientificName) {
      ctx.font = '400 11px BWSerifItalic, BWSans';
      ctx.fillStyle = palette.inkSoft;
      ctx.fillText(truncateText(ctx, feat.scientificName, imgW), imgX, capY + 50);
    }

    const peakStr = feat.peakHour != null ? formatDecimalHour(feat.peakHour) : '--';
    const probStr = feat.weekProbability != null ? `${Math.round(feat.weekProbability * 100)}% prob` : null;
    ctx.font = '700 10.5px BWMonoBold, BWSansBold';
    ctx.fillStyle = palette.ink;
    ctx.fillText(`${feat.count}×`, imgX, capY + 67);

    ctx.font = '400 10.5px BWMono, BWSans';
    ctx.fillStyle = palette.inkMuted;
    ctx.textAlign = 'right';
    const metaRight = [peakStr !== '--' ? `Peak ${peakStr}` : null, probStr].filter(Boolean).join(' · ');
    ctx.fillText(metaRight, imgX + imgW, capY + 67);

    drawOgSparkline(ctx, imgX, capY + 74, imgW, 18, feat.bins, snapshot.solar, palette.accentPrimary, palette);
  }

  // Mini 24h Rhythm Dial Card
  const dialTop = leftTop + plateCardH + cardGap;
  roundRectPath(ctx, padX, dialTop, leftW, dialCardH, 8);
  ctx.fillStyle = palette.cardBg;
  ctx.fill();
  ctx.strokeStyle = palette.ruleStrong;
  ctx.lineWidth = 1;
  ctx.stroke();

  const miniR = 36;
  const miniCx = padX + 62;
  const miniCy = dialTop + Math.round(dialCardH / 2);
  drawOgMiniDial(ctx, miniCx, miniCy, miniR, snapshot, palette);

  const infoX = padX + 126;
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = '700 9.5px BWSansBold';
  ctx.fillStyle = palette.inkMuted;
  ctx.fillText('24H RHYTHM', infoX, dialTop + 23);

  ctx.font = '700 18px BWMonoBold, BWSansBold';
  ctx.fillStyle = palette.ink;
  ctx.fillText(snapshot.totals?.peakHourLabel || '--', infoX, dialTop + 46);

  ctx.font = '400 10.5px BWSans';
  ctx.fillStyle = palette.inkMuted;
  ctx.fillText(`Peak (${snapshot.totals?.peakBinCount || 0}/30m)`, infoX, dialTop + 61);

  const activeBins = (snapshot.hourlyTotals || []).filter((v) => v > 0).length;
  ctx.font = '700 12px BWMonoBold, BWSansBold';
  ctx.fillStyle = palette.ink;
  ctx.fillText(`${(activeBins / 2).toFixed(1)}h active`, infoX, dialTop + 82);

  if ((snapshot.totals?.batCount || 0) > 0) {
    ctx.font = '700 11px BWMonoBold, BWSansBold';
    ctx.fillStyle = palette.batColor;
    ctx.fillText(`${snapshot.totals.batCount} bat calls`, infoX, dialTop + 100);
  } else {
    const nightTotal = (snapshot.hourlyTotals || []).reduce((acc, v, idx) => {
      const h = idx / 2;
      return acc + (snapshot.solar && (h < snapshot.solar.civilDawn || h >= snapshot.solar.civilDusk) ? v : 0);
    }, 0);
    ctx.font = '400 10.5px BWMono, BWSans';
    ctx.fillStyle = palette.inkSoft;
    ctx.fillText(`${nightTotal} nocturnal`, infoX, dialTop + 100);
  }
  ctx.restore();

  // --- RIGHT COLUMN: Species Chorus Ledger ---
  let ry = headerBottom + 20;
  const sparkW = 148;
  const countColW = 46;
  const sparkX = rightX + rightW - countColW - sparkW - 8;

  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = '700 10.5px BWSansBold';
  ctx.fillStyle = palette.inkMuted;
  ctx.fillText('SPECIES CHORUS LEDGER', rightX, ry);

  ctx.font = '700 9.5px BWMonoBold, BWSansBold';
  ctx.fillText('12a', sparkX, ry);
  ctx.textAlign = 'center';
  ctx.fillText('12p', sparkX + sparkW / 2, ry);
  ctx.textAlign = 'right';
  ctx.fillText('12a', sparkX + sparkW, ry);
  ctx.fillText('CNT', rightX + rightW, ry);

  ry += 6;
  ctx.strokeStyle = palette.ruleStrong;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(rightX, ry);
  ctx.lineTo(rightX + rightW, ry);
  ctx.stroke();
  ry += 2;

  const speciesAll = snapshot.species || [];
  const ledgerMax = Math.max(4, Math.min(14, Number(config.maxSpecies) || 14));
  const { ledgerList, overflowList } = selectJournalLedgerSpecies(speciesAll, ledgerMax, {
    minDetections: config.featuredMinDetections ?? snapshot.featuredMinDetections ?? 2,
    maxPromoted: config.journalRarePromote ?? 4,
    yardMode: snapshot.yardMode,
  });
  const overflowReserve = overflowList.length > 0 ? 18 : 0;

  const availH = footerTop - ry - overflowReserve - 6;
  const rowH = Math.min(34, Math.floor(availH / Math.max(1, ledgerList.length)));
  const nameFont = rowH >= 28 ? '700 12.5px BWSansBold' : '700 11.5px BWSansBold';
  const countFont = rowH >= 28 ? '700 12.5px BWMonoBold, BWSansBold' : '700 11.5px BWMonoBold, BWSansBold';
  const sparkH = Math.max(12, Math.min(18, rowH - 8));

  for (let i = 0; i < ledgerList.length; i++) {
    const sp = ledgerList[i];
    const color = getSpeciesColor(sp, i, palette);
    const y = ry + i * rowH;
    const midY = y + rowH / 2;

    if (mode === 'color' && i % 2 === 1) {
      ctx.fillStyle = palette.surfaceAlt;
      ctx.fillRect(rightX, y, rightW, rowH);
    }

    ctx.strokeStyle = palette.rule;
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(rightX, y + rowH);
    ctx.lineTo(rightX + rightW, y + rowH);
    ctx.stroke();

    const rowBadge = getYardBadge(sp);
    ctx.font = '700 10.5px BWMonoBold, BWSansBold';
    ctx.fillStyle = rowBadge?.strong ? palette.ink : palette.inkMuted;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(i + 1), rightX + 16, midY);

    const nameX = rightX + 22;
    const badgeW = rowBadge ? (rowBadge.compact.length >= 7 ? 56 : 44) : 0;
    const nameMaxW = sparkX - nameX - badgeW - 8;

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = nameFont;
    ctx.fillStyle = palette.ink;
    const labelStr = truncateText(ctx, sp.commonName, sp.isBat ? nameMaxW - 14 : nameMaxW);
    ctx.fillText(labelStr, nameX, midY);
    const nameTw = ctx.measureText(labelStr).width;

    if (rowBadge) {
      const rbs = getBadgeStyle(rowBadge, palette);
      drawPill(ctx, nameX + nameTw + 5, midY - 7.5, rowBadge.compact, {
        font: '700 8.5px BWMonoBold, BWSansBold',
        bg: rbs.bg,
        fg: rbs.fg,
        border: rbs.border,
        height: 15,
        padX: 4.5,
        star: rbs.star,
      });
    } else if (sp.isBat) {
      drawBatIcon(ctx, nameX + nameTw + 9, midY, 5.5, color);
    }

    drawOgSparkline(ctx, sparkX, midY - sparkH / 2, sparkW, sparkH, sp.bins, snapshot.solar, color, palette);

    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.font = countFont;
    ctx.fillStyle = palette.ink;
    ctx.fillText(sp.count.toLocaleString('en-US'), rightX + rightW, midY);
  }

  if (overflowList.length > 0) {
    const moreY = ry + ledgerList.length * rowH + 10;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '400 10.5px BWSans';
    ctx.fillStyle = palette.inkMuted;
    const moreNames = overflowList.map((s) => `${s.commonName} (${s.count})`).join(' · ');
    ctx.fillText(truncateText(ctx, `+${overflowList.length} more: ${moreNames}`, rightW), rightX, moreY);
  }
  ctx.restore();

  return { canvas, ditherRegions };
}

/**
 * Native 800x480 TRMNL OG View: Annual Seasonal Ridgeline (Joyplot)
 */
function renderOgRidgelineView(snapshot, config = {}) {
  const mode = config.mode === 'color' ? 'color' : 'eink';
  const palette = getOgPalette(mode);
  const { canvas, ctx } = createOgCanvas(palette);

  const annualCast = config.annualCast || 'balanced';
  const castLabel =
    annualCast === 'seasonal'
      ? 'Seasonal & Migrants'
      : annualCast === 'volume'
        ? 'Top Volume'
        : 'Balanced Mix';

  const headerBottom = drawOgHeader(
    ctx,
    { ...snapshot, periodHours: 365 * 24 },
    config,
    palette,
    `Annual Ridgeline · ${castLabel}`
  );
  const footerTop = drawOgFooter(ctx, snapshot, config, palette);

  const padX = 18;
  const labelW = 172;
  const countW = 74;
  const plotLeft = padX + labelW + 8;
  const plotRight = OG_WIDTH - padX - countW - 8;
  const plotW = plotRight - plotLeft;

  const hasFooter = Boolean(config.showSensors);
  const axisTop = headerBottom + (hasFooter ? 10 : 14);
  const waveTop = axisTop + 18;
  const waveBottom = footerTop - (hasFooter ? 18 : 16);

  const maxShown = Math.max(6, Math.min(16, Number(config.maxSpecies) || 14));
  const picked = selectAnnualSpecies(snapshot.species || [], maxShown, annualCast);
  const ordered = [...picked].sort((a, b) => a.phenologyCenter - b.phenologyCenter || b.annualCount - a.annualCount);

  // Month gridlines & season markers
  ctx.save();
  for (const m of snapshot.monthMarkers || []) {
    const x = plotLeft + m.frac * plotW;
    ctx.strokeStyle = palette.rule;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(x, waveTop - 3);
    ctx.lineTo(x, waveBottom + 2);
    ctx.stroke();

    if (plotRight - x > 32) {
      ctx.font = '700 9.5px BWMonoBold, BWSansBold';
      ctx.fillStyle = palette.inkSoft;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      const lbl = m.label === 'Jan' ? `${m.label}'${String(m.year).slice(-2)}` : m.label;
      ctx.fillText(lbl, x + 12, axisTop + 8);
    }
  }

  for (const sm of snapshot.seasonMarkers || []) {
    const x = plotLeft + sm.frac * plotW;
    ctx.save();
    ctx.strokeStyle = palette.ruleStrong;
    ctx.lineWidth = 0.8;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(x, waveTop - 2);
    ctx.lineTo(x, waveBottom + 2);
    ctx.stroke();
    ctx.restore();

    ctx.font = '400 9.5px BWSans';
    ctx.fillStyle = palette.inkMuted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(sm.label, x, waveBottom + 12);
  }

  // Right-edge TODAY line
  ctx.strokeStyle = palette.ink;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(plotRight, waveTop - 3);
  ctx.lineTo(plotRight, waveBottom + 2);
  ctx.stroke();

  ctx.font = '700 9.5px BWMonoBold, BWSansBold';
  ctx.fillStyle = palette.ink;
  ctx.textAlign = 'right';
  ctx.fillText('TODAY', plotRight, axisTop + 8);

  ctx.textAlign = 'left';
  ctx.font = '700 9.5px BWSansBold';
  ctx.fillStyle = palette.inkMuted;
  ctx.fillText('SPECIES (BY PEAK)', padX, axisTop + 8);

  ctx.textAlign = 'right';
  ctx.fillText('YEAR', OG_WIDTH - padX, axisTop + 8);
  ctx.restore();

  const n = ordered.length;
  if (n === 0) {
    ctx.font = '400 14px BWSans';
    ctx.fillStyle = palette.inkMuted;
    ctx.textAlign = 'center';
    ctx.fillText('No annual detection data available for this station.', OG_WIDTH / 2, (waveTop + waveBottom) / 2);
    return { canvas, ditherRegions: [] };
  }

  const approxStep = (waveBottom - waveTop) / Math.max(1, n + 0.6);
  const peakAmp = Math.min(42, Math.max(22, approxStep * 1.55));
  const topHeadroom = Math.ceil(peakAmp + 3);
  const usableH = waveBottom - (waveTop + topHeadroom);
  const rowStep = usableH / Math.max(1, n - 1);

  const nameFont = rowStep >= 24 ? '700 12px BWSansBold' : '700 11px BWSansBold';
  const countFont = rowStep >= 24 ? '700 11.5px BWMonoBold, BWSansBold' : '700 10.5px BWMonoBold, BWSansBold';

  for (let i = 0; i < n; i++) {
    const sp = ordered[i];
    const baseY = n === 1 ? (waveTop + waveBottom) / 2 : waveTop + topHeadroom + i * rowStep;
    const color = getSpeciesColor(sp, i, palette);
    const norm = sp.weeklyNorm || new Array(52).fill(0);

    const pts = [];
    for (let w = 0; w < 52; w++) {
      pts.push({
        x: plotLeft + (w / 51) * plotW,
        y: baseY - norm[w] * peakAmp,
      });
    }

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(plotLeft, baseY);
    traceSmoothCurve(ctx, pts, false);
    ctx.lineTo(plotRight, baseY);
    ctx.closePath();

    // Opaque white mask so foreground ridges occlude waves behind them
    ctx.fillStyle = palette.bg;
    ctx.fill();

    // Tonal fill: crisp #AAAAAA alternating with white/light gray on 2-bit e-ink
    if (mode === 'eink') {
      ctx.fillStyle = i % 2 === 0 ? '#AAAAAA' : '#FFFFFF';
    } else {
      ctx.fillStyle = hexToRgba(color, 0.34);
    }
    ctx.fill();

    // White knockout halo above ridge stroke
    ctx.beginPath();
    traceSmoothCurve(ctx, pts);
    ctx.strokeStyle = palette.bg;
    ctx.lineWidth = 2.8;
    ctx.stroke();

    // Crisp ridge stroke
    ctx.beginPath();
    traceSmoothCurve(ctx, pts);
    ctx.strokeStyle = mode === 'eink' ? (i % 2 === 0 ? '#000000' : '#555555') : color;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Baseline
    ctx.strokeStyle = palette.rule;
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(plotLeft, baseY);
    ctx.lineTo(plotRight, baseY);
    ctx.stroke();

    // Left label + optional badge
    const badge = getYardBadge(sp);
    const badgeSpace = badge ? 46 : 0;
    ctx.font = nameFont;
    ctx.fillStyle = palette.ink;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    const labelStr = truncateText(ctx, sp.commonName, labelW - badgeSpace - 4);
    ctx.fillText(labelStr, padX, baseY - 1);

    if (badge) {
      const bs = getBadgeStyle(badge, palette);
      const tw = ctx.measureText(labelStr).width;
      drawPill(ctx, padX + tw + 4, baseY - 12, badge.compact, {
        font: '700 8px BWMonoBold, BWSansBold',
        bg: bs.bg,
        fg: bs.fg,
        border: bs.border,
        height: 13,
        padX: 4,
        star: bs.star,
      });
    }

    // Right column: annual total + peak month
    ctx.textAlign = 'right';
    ctx.textBaseline = 'alphabetic';
    ctx.font = countFont;
    ctx.fillStyle = palette.ink;
    ctx.fillText(formatCompactCount(sp.annualCount), OG_WIDTH - padX, baseY - 1);

    ctx.font = '400 9.5px BWMono, BWSans';
    ctx.fillStyle = palette.inkMuted;
    ctx.fillText(sp.peakMonthLabel || '', OG_WIDTH - padX - 44, baseY - 1);

    ctx.restore();
  }

  return { canvas, ditherRegions: [] };
}

/**
 * Cleanly adapt any non-dedicated 1872x1404 canvas onto 800x480 TRMNL OG
 * (contain-fitted on matching background with high-quality resampling).
 */
function adaptLargeCanvasToOg(largeCanvas, largeDitherRegions = [], mode = 'eink') {
  const palette = getOgPalette(mode);
  const { canvas, ctx } = createOgCanvas(palette);

  const scale = Math.min(OG_WIDTH / largeCanvas.width, OG_HEIGHT / largeCanvas.height);
  const dw = Math.round(largeCanvas.width * scale);
  const dh = Math.round(largeCanvas.height * scale);
  const dx = Math.round((OG_WIDTH - dw) / 2);
  const dy = Math.round((OG_HEIGHT - dh) / 2);

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(largeCanvas, dx, dy, dw, dh);

  const ditherRegions = (largeDitherRegions || []).map((r) => ({
    x: dx + r.x * scale,
    y: dy + r.y * scale,
    w: r.w * scale,
    h: r.h * scale,
  }));

  return { canvas, ditherRegions };
}

module.exports = {
  OG_WIDTH,
  OG_HEIGHT,
  getOgPalette,
  renderOgJournalView,
  renderOgRidgelineView,
  adaptLargeCanvasToOg,
};
