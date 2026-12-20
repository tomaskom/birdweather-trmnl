'use strict';

const {
  WIDTH,
  getPalette,
  truncateText,
  roundRectPath,
  drawHeader,
  drawFooter,
  createBaseCanvas,
} = require('./common');
const { selectAnnualSpecies } = require('../birdweather');

function formatCompactAnnual(n) {
  if (n >= 100_000) return `${Math.round(n / 1000)}k`;
  if (n >= 1_000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

// High-contrast alternating 16-shade grayscale sequence (adjacent ribbons always differ by >= 4 steps)
const EINK_STREAM_SHADES = [
  '#111111', '#BBBBBB', '#333333', '#DDDDDD',
  '#555555', '#CCCCCC', '#222222', '#AAAAAA',
  '#666666', '#E0E0E0', '#333333', '#999999',
  '#444444', '#CCCCCC', '#222222', '#BBBBBB',
];

// Curated warm naturalist / botanical palette for Web Color mode
const COLOR_STREAM_SHADES = [
  '#24584A', '#D27D3B', '#3E6B89', '#B94E5A',
  '#6B8E4E', '#C9A03C', '#5C4D7D', '#2D8585',
  '#9E5238', '#7B8A3C', '#4E6591', '#8D4E73',
  '#3A6B5C', '#B86A4B', '#587898', '#7D6846',
];

function luminanceOfHex(hex) {
  const m = String(hex || '').replace('#', '');
  if (m.length !== 6) return 128;
  const r = parseInt(m.slice(0, 2), 16);
  const g = parseInt(m.slice(2, 4), 16);
  const b = parseInt(m.slice(4, 6), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function traceSmoothLine(ctx, pts, moveToFirst = true) {
  if (!pts.length) return;
  if (moveToFirst) ctx.moveTo(pts[0].x, pts[0].y);
  else ctx.lineTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i].x + pts[i + 1].x) / 2;
    const my = (pts[i].y + pts[i + 1].y) / 2;
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last.x, last.y);
}

/**
 * Inside-out ordering: places the most year-round consistent species along the center
 * and strongly seasonal migrants along the outer banks to minimize wiggle.
 */
function orderInsideOut(speciesList) {
  const sorted = [...speciesList].sort(
    (a, b) => (b.activeWeeks || 0) - (a.activeWeeks || 0) || b.annualCount - a.annualCount
  );
  const topHalf = [];
  const bottomHalf = [];
  sorted.forEach((sp, idx) => {
    if (idx % 2 === 0) topHalf.unshift(sp);
    else bottomHalf.push(sp);
  });
  return [...topHalf, ...bottomHalf];
}

/**
 * View 6: Annual Acoustic River (Streamgraph)
 * Rolling 12 months ending today; flowing organic ribbons (each species normalized to its own peak)
 * with a top true-volume chorus bar strip and auto-contrasting inline species labels.
 */
function renderStreamgraphView(snapshot, config = {}) {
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
    `Annual Acoustic River · ${castLabel}`
  );
  const footerTop = drawFooter(ctx, snapshot, config, palette);

  const padX = 56;
  const plotLeft = padX;
  const plotRight = WIDTH - padX;
  const plotW = plotRight - plotLeft;

  // 1. Top Mini Bar Strip: True Raw Weekly Total Detections (shows overall yard loudness)
  const volTop = headerBottom + 22;
  const volH = 68;
  const volBottom = volTop + volH;
  const axisTop = volBottom + 24;
  const streamTop = axisTop + 26;
  const legendTop = footerTop - 86;
  const streamBottom = legendTop - 22;
  const streamH = streamBottom - streamTop;
  const streamMidY = streamTop + streamH / 2;

  ctx.save();
  ctx.font = '700 13px BWSansBold';
  ctx.fillStyle = palette.inkMuted;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('TOTAL YARD VOLUME (TRUE WEEKLY DETECTIONS)', plotLeft, volTop + 12);

  const rawWeeks = snapshot.weeklyTotals || new Array(52).fill(0);
  const maxRawWeek = Math.max(1, ...rawWeeks);
  const colW = plotW / 52;
  for (let w = 0; w < 52; w++) {
    const bh = Math.max(2, (rawWeeks[w] / maxRawWeek) * (volH - 22));
    ctx.fillStyle = mode === 'eink' ? '#777777' : '#9EB3A8';
    ctx.fillRect(plotLeft + w * colW + 2, volBottom - bh, Math.max(4, colW - 4), bh);
  }
  ctx.strokeStyle = palette.ruleStrong;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(plotLeft, volBottom);
  ctx.lineTo(plotRight, volBottom);
  ctx.stroke();

  // 2. Month & Season Gridlines spanning the river
  for (const m of snapshot.monthMarkers || []) {
    const x = plotLeft + m.frac * plotW;
    ctx.strokeStyle = palette.rule;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, axisTop + 8);
    ctx.lineTo(x, streamBottom + 6);
    ctx.stroke();

    if (plotRight - x > 84) {
      ctx.font = '700 16px BWMonoBold, BWSansBold';
      ctx.fillStyle = palette.inkSoft;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      const lbl = m.label === 'Jan' ? `${m.label} '${String(m.year).slice(-2)}` : m.label;
      ctx.fillText(lbl, x + 6, axisTop);
    }
  }

  for (const sm of snapshot.seasonMarkers || []) {
    const x = plotLeft + sm.frac * plotW;
    ctx.save();
    ctx.strokeStyle = palette.ruleStrong;
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 5]);
    ctx.beginPath();
    ctx.moveTo(x, streamTop);
    ctx.lineTo(x, streamBottom + 6);
    ctx.stroke();
    ctx.restore();

    ctx.font = '400 13px BWSans';
    ctx.fillStyle = palette.inkMuted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(sm.label, x, streamBottom + 18);
  }

  // Right-edge Today marker
  ctx.font = '700 15px BWMonoBold, BWSansBold';
  ctx.fillStyle = palette.ink;
  ctx.textAlign = 'right';
  ctx.fillText('TODAY', plotRight, axisTop);
  ctx.restore();

  // 3. Compute Stacked Silhouette Curves (Symmetric Around Centerline)
  const maxRibbons = Math.max(6, Math.min(16, Number(config.maxSpecies) || 14));
  const picked = selectAnnualSpecies(snapshot.species || [], maxRibbons, annualCast);
  if (picked.length === 0) {
    ctx.font = '400 24px BWSans';
    ctx.fillStyle = palette.inkMuted;
    ctx.textAlign = 'center';
    ctx.fillText('No annual detection data available for this station.', WIDTH / 2, streamMidY);
    return { canvas, ditherRegions: [] };
  }

  const ordered = orderInsideOut(picked);
  const n = ordered.length;
  const shades = mode === 'eink' ? EINK_STREAM_SHADES : COLOR_STREAM_SHADES;

  // Stack normalized curves per week (0..51)
  const stackTotals = new Array(52).fill(0);
  for (const sp of ordered) {
    for (let w = 0; w < 52; w++) {
      stackTotals[w] += sp.weeklyNorm[w] || 0;
    }
  }
  const maxStack = Math.max(0.001, ...stackTotals);
  const yScale = (streamH * 0.92) / maxStack;

  // Precompute upper & lower Y arrays per ribbon
  const ribbons = ordered.map((sp, idx) => ({
    sp,
    fill: shades[idx % shades.length],
    topPts: [],
    botPts: [],
    heights: [],
  }));

  for (let w = 0; w < 52; w++) {
    const x = plotLeft + (w / 51) * plotW;
    const totalPx = stackTotals[w] * yScale;
    let curY = streamMidY - totalPx / 2;

    for (let i = 0; i < n; i++) {
      const h = (ordered[i].weeklyNorm[w] || 0) * yScale;
      ribbons[i].topPts.push({ x, y: curY });
      ribbons[i].botPts.push({ x, y: curY + h });
      ribbons[i].heights.push(h);
      curY += h;
    }
  }

  // 4. Draw Ribbons with Crisp Paper-Colored Seams
  for (const rib of ribbons) {
    ctx.save();
    ctx.beginPath();
    traceSmoothLine(ctx, rib.topPts, true);
    const revBot = [...rib.botPts].reverse();
    traceSmoothLine(ctx, revBot, false);
    ctx.closePath();

    ctx.fillStyle = rib.fill;
    ctx.fill();
    ctx.strokeStyle = palette.bg;
    ctx.lineWidth = 2.0;
    ctx.stroke();
    ctx.restore();
  }

  // 5. Smart Auto-Contrasting Inline Species Labels Strictly Contained Inside Each Ribbon
  const placedLabels = [];
  const weekStepPx = plotW / 51;

  for (const rib of ribbons) {
    const lum = luminanceOfHex(rib.fill);
    const fg = lum < 142 ? '#FFFFFF' : '#000000';
    const candidates = [
      { txt: `${rib.sp.commonName} · ${formatCompactAnnual(rib.sp.annualCount)}`, size: 17 },
      { txt: rib.sp.commonName, size: 16 },
      { txt: rib.sp.commonName, size: 14 },
    ];

    let placed = false;
    for (const cand of candidates) {
      if (placed) break;
      ctx.save();
      ctx.font = `700 ${cand.size}px BWSansBold`;
      const tw = ctx.measureText(cand.txt).width;
      const halfWeeks = Math.ceil((tw / 2 + 10) / weekStepPx);
      const minW = Math.max(1, halfWeeks);
      const maxW = Math.min(50, 51 - halfWeeks);

      let bestW = -1;
      let bestClearance = -Infinity;
      let bestCy = 0;

      for (let w = minW; w <= maxW; w++) {
        // Compute strict vertical corridor [maxTop .. minBot] across the ENTIRE horizontal span of the text!
        let maxTop = -Infinity;
        let minBot = Infinity;
        for (let k = w - halfWeeks; k <= w + halfWeeks; k++) {
          if (rib.topPts[k].y > maxTop) maxTop = rib.topPts[k].y;
          if (rib.botPts[k].y < minBot) minBot = rib.botPts[k].y;
        }
        const corridorH = minBot - maxTop;
        const clearance = corridorH - (cand.size + 8);
        if (clearance > bestClearance) {
          bestClearance = clearance;
          bestW = w;
          bestCy = (maxTop + minBot) / 2;
        }
      }

      if (bestW >= 0 && bestClearance >= 0) {
        const cx = rib.topPts[bestW].x;
        const box = {
          x0: cx - tw / 2 - 6,
          x1: cx + tw / 2 + 6,
          y0: bestCy - cand.size / 2 - 4,
          y1: bestCy + cand.size / 2 + 4,
        };
        const collides = placedLabels.some(
          (b) => !(box.x1 < b.x0 || box.x0 > b.x1 || box.y1 < b.y0 || box.y0 > b.y1)
        );
        if (!collides) {
          placedLabels.push(box);
          ctx.fillStyle = fg;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(cand.txt, cx, bestCy + 0.5);
          placed = true;
        }
      }
      ctx.restore();
    }
  }

  // 6. Clean Bottom Species Key Strip (always shows full swatch legend neatly in 2 rows)
  ctx.save();
  roundRectPath(ctx, plotLeft, legendTop, plotW, footerTop - legendTop - 12, 10);
  ctx.fillStyle = palette.surface;
  ctx.fill();
  ctx.strokeStyle = palette.rule;
  ctx.lineWidth = 1.2;
  ctx.stroke();

  const cols = Math.min(7, Math.ceil(ribbons.length / 2));
  const cellW = (plotW - 32) / cols;
  const rowH = 30;
  for (let i = 0; i < ribbons.length; i++) {
    const rib = ribbons[i];
    const row = Math.floor(i / cols);
    const col = i % cols;
    if (row > 1) break;
    const ix = plotLeft + 16 + col * cellW;
    const iy = legendTop + 21 + row * rowH;

    roundRectPath(ctx, ix, iy - 7, 14, 14, 3);
    ctx.fillStyle = rib.fill;
    ctx.fill();
    ctx.strokeStyle = palette.ruleStrong;
    ctx.lineWidth = 0.8;
    ctx.stroke();

    ctx.font = '700 14px BWSansBold';
    ctx.fillStyle = palette.ink;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const shortLbl = `${rib.sp.commonName} (${formatCompactAnnual(rib.sp.annualCount)})`;
    ctx.fillText(truncateText(ctx, shortLbl, cellW - 26), ix + 20, iy + 0.5);
  }
  ctx.restore();

  return { canvas, ditherRegions: [] };
}

module.exports = { renderStreamgraphView };
