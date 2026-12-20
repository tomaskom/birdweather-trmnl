'use strict';

const {
  WIDTH,
  getPalette,
  getSpeciesColor,
  truncateText,
  drawPill,
  getYardBadge,
  getBadgeStyle,
  drawHeader,
  drawFooter,
  createBaseCanvas,
} = require('./common');
const { selectAnnualSpecies } = require('../birdweather');

function formatCompactAnnual(n) {
  if (n >= 100_000) return `${Math.round(n / 1000)}k`;
  if (n >= 10_000) return `${(n / 1000).toFixed(1)}k`;
  if (n >= 1_000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

/**
 * Draw a smooth quadratic curve through an array of { x, y } points.
 */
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

function hexToRgba(hex, alpha) {
  const m = String(hex || '').replace('#', '');
  if (m.length !== 6) return `rgba(40,40,40,${alpha})`;
  const r = parseInt(m.slice(0, 2), 16);
  const g = parseInt(m.slice(2, 4), 16);
  const b = parseInt(m.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

/**
 * View 5: Annual Seasonal Ridgeline (Joyplot)
 * Rolling 12 months ending today; each species normalized to its own peak week
 * and sorted by seasonal peak (phenology cascade) for a flowing year-in-sound calendar.
 */
function renderRidgelineView(snapshot, config = {}) {
  const mode = config.mode === 'color' ? 'color' : 'eink';
  const palette = getPalette(mode);
  const { canvas, ctx } = createBaseCanvas(palette);

  const annualCast = config.annualCast || 'balanced';
  const castLabel =
    annualCast === 'seasonal'
      ? 'Seasonal & Migrants'
      : annualCast === 'volume'
        ? 'Top Volume'
        : 'Balanced Mix';
  const headerBottom = drawHeader(
    ctx,
    { ...snapshot, periodHours: 365 * 24 },
    config,
    palette,
    `Annual Seasonal Ridgeline · ${castLabel}`
  );
  const footerTop = drawFooter(ctx, snapshot, config, palette);

  const padX = 52;
  const labelW = 290;
  const countW = 104;
  const plotLeft = padX + labelW + 14;
  const plotRight = WIDTH - padX - countW - 14;
  const plotW = plotRight - plotLeft;

  const axisTop = headerBottom + 24;
  const waveTop = axisTop + 34;
  const waveBottom = footerTop - 32;

  const maxShown = Math.max(8, Math.min(24, Number(config.maxSpecies) || 20));
  const picked = selectAnnualSpecies(snapshot.species || [], maxShown, annualCast);
  // Sort in phenology cascade order (early-year / left-peaking -> late-year / right-peaking)
  const ordered = [...picked].sort((a, b) => a.phenologyCenter - b.phenologyCenter || b.annualCount - a.annualCount);

  // 1. Background Month Gridlines & Season Markers
  ctx.save();
  for (const m of snapshot.monthMarkers || []) {
    const x = plotLeft + m.frac * plotW;
    ctx.strokeStyle = palette.rule;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, waveTop - 6);
    ctx.lineTo(x, waveBottom + 4);
    ctx.stroke();

    if (plotRight - x > 78) {
      ctx.font = '700 16px BWMonoBold, BWSansBold';
      ctx.fillStyle = palette.inkSoft;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      const lbl = m.label === 'Jan' ? `${m.label} '${String(m.year).slice(-2)}` : m.label;
      ctx.fillText(lbl, x + 22, axisTop + 14);
    }
  }

  // Subtle dashed Solstice / Equinox markers
  for (const sm of snapshot.seasonMarkers || []) {
    const x = plotLeft + sm.frac * plotW;
    ctx.save();
    ctx.strokeStyle = palette.ruleStrong;
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 5]);
    ctx.beginPath();
    ctx.moveTo(x, waveTop - 4);
    ctx.lineTo(x, waveBottom + 4);
    ctx.stroke();
    ctx.restore();

    ctx.font = '400 13px BWSans';
    ctx.fillStyle = palette.inkMuted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(sm.label, x, waveBottom + 20);
  }

  // Right-edge "Today" vertical axis
  ctx.strokeStyle = palette.inkSoft;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(plotRight, waveTop - 6);
  ctx.lineTo(plotRight, waveBottom + 4);
  ctx.stroke();

  ctx.font = '700 15px BWMonoBold, BWSansBold';
  ctx.fillStyle = palette.ink;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('TODAY', plotRight, axisTop + 14);

  // Column headers
  ctx.textAlign = 'left';
  ctx.font = '700 14px BWSansBold';
  ctx.fillStyle = palette.inkMuted;
  ctx.fillText('SPECIES (SORTED BY PEAK)', padX, axisTop + 14);

  ctx.textAlign = 'right';
  ctx.fillText('YEAR TOTAL', WIDTH - padX, axisTop + 14);
  ctx.restore();

  // 2. Overlapping Ridgeline Waves
  const n = ordered.length;
  if (n === 0) {
    ctx.font = '400 24px BWSans';
    ctx.fillStyle = palette.inkMuted;
    ctx.textAlign = 'center';
    ctx.fillText('No annual detection data available for this station.', WIDTH / 2, (waveTop + waveBottom) / 2);
    return { canvas, ditherRegions: [] };
  }

  // Reserve full peak headroom above row 0 so the top wave never touches the month labels
  const approxStep = (waveBottom - waveTop) / Math.max(1, n + 0.6);
  const peakAmp = Math.min(92, Math.max(46, approxStep * 1.55));
  const topPeakHeadroom = Math.ceil(peakAmp + 6);
  const usableH = waveBottom - (waveTop + topPeakHeadroom);
  const rowStep = usableH / Math.max(1, n - 1);

  const nameFont = rowStep >= 48 ? '700 20px BWSansBold' : '700 18px BWSansBold';
  const countFont = rowStep >= 48 ? '700 19px BWMonoBold, BWSansBold' : '700 17px BWMonoBold, BWSansBold';

  for (let i = 0; i < n; i++) {
    const sp = ordered[i];
    const baseY = n === 1 ? (waveTop + waveBottom) / 2 : waveTop + topPeakHeadroom + i * rowStep;
    const color = getSpeciesColor(sp, i, palette);
    const norm = sp.weeklyNorm || new Array(52).fill(0);

    // Build 52 weekly curve points
    const pts = [];
    for (let w = 0; w < 52; w++) {
      const x = plotLeft + (w / 51) * plotW;
      const y = baseY - norm[w] * peakAmp;
      pts.push({ x, y });
    }

    ctx.save();

    // Closed polygon from baseline -> smooth curve -> baseline (zero diagonal chords!)
    ctx.beginPath();
    ctx.moveTo(plotLeft, baseY);
    traceSmoothCurve(ctx, pts, false);
    ctx.lineTo(plotRight, baseY);
    ctx.closePath();

    // Step A: Opaque background mask so foreground ridges cleanly occlude waves behind them
    ctx.fillStyle = palette.bg;
    ctx.fill();

    // Step B: Soft tonal fill (subtle alternating e-ink grays or warm botanical tints)
    if (mode === 'eink') {
      const eFills = ['#CCCCCC', '#DDDDDD', '#BBBBBB', '#E5E5E5'];
      ctx.fillStyle = eFills[i % eFills.length];
    } else {
      ctx.fillStyle = hexToRgba(color, 0.34);
    }
    ctx.fill();

    // Step C: Crisp white halo just above the ridge stroke so overlapping ridges separate sharply
    ctx.beginPath();
    traceSmoothCurve(ctx, pts);
    ctx.strokeStyle = palette.bg;
    ctx.lineWidth = 4.2;
    ctx.stroke();

    // Step D: Crisp top ridge stroke
    ctx.beginPath();
    traceSmoothCurve(ctx, pts);
    ctx.strokeStyle = mode === 'eink' ? (i % 2 === 0 ? '#000000' : '#333333') : color;
    ctx.lineWidth = 2.1;
    ctx.stroke();

    // Subtle baseline hairline
    ctx.strokeStyle = palette.rule;
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(plotLeft, baseY);
    ctx.lineTo(plotRight, baseY);
    ctx.stroke();

    // Left Label: Species common name + optional badge
    const badge = getYardBadge(sp);
    const badgeSpace = badge ? 76 : 0;
    ctx.font = nameFont;
    ctx.fillStyle = palette.ink;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    const labelStr = truncateText(ctx, sp.commonName, labelW - badgeSpace - 8);
    ctx.fillText(labelStr, padX, baseY - 2);

    if (badge) {
      const bs = getBadgeStyle(badge, palette);
      const tw = ctx.measureText(labelStr).width;
      drawPill(ctx, padX + tw + 8, baseY - 19, badge.compact, {
        font: '700 10px BWMonoBold, BWSansBold',
        bg: bs.bg,
        fg: bs.fg,
        border: bs.border,
        height: 18,
        padX: 6,
        star: bs.star,
      });
    }

    // Right Column: Compact true annual count + peak month
    ctx.textAlign = 'right';
    ctx.textBaseline = 'alphabetic';
    ctx.font = countFont;
    ctx.fillStyle = palette.ink;
    ctx.fillText(formatCompactAnnual(sp.annualCount), WIDTH - padX, baseY - 2);

    ctx.font = '400 13px BWMono, BWSans';
    ctx.fillStyle = palette.inkMuted;
    ctx.fillText(sp.peakMonthLabel || '', WIDTH - padX - 66, baseY - 3);

    ctx.restore();
  }

  return { canvas, ditherRegions: [] };
}

module.exports = { renderRidgelineView };
