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
  drawBatIcon,
  createBaseCanvas,
} = require('./common');
const { formatDecimalHour } = require('../solar');

/**
 * View 3: Dawn-to-Dusk Species Matrix
 * Full-width 24-hour horizontal timeline (48 half-hour columns) with astronomical
 * night/twilight shading, top hourly chorus bar chart, and one bubble-encoded row per species.
 */
function renderMatrixView(snapshot, config = {}) {
  const mode = config.mode === 'color' ? 'color' : 'eink';
  const palette = getPalette(mode);
  const { canvas, ctx } = createBaseCanvas(palette);

  const headerBottom = drawHeader(ctx, snapshot, config, palette, 'Dawn-to-Dusk Species Matrix');
  const footerTop = drawFooter(ctx, snapshot, config, palette);

  const padX = 52;
  const labelColW = 415;
  const countColW = 80;
  const gridX = padX + labelColW + 18;
  const gridRight = WIDTH - padX - countColW - 12;
  const gridW = gridRight - gridX;
  const colW = gridW / 48;

  const solar = snapshot.solar;
  const xOfHour = (h) => gridX + ((((h % 24) + 24) % 24) / 24) * gridW;

  const histTop = headerBottom + 24;
  const histH = 112;
  const axisY = histTop + histH + 26;
  const rowsTop = axisY + 22;
  const rowsBottom = footerTop - 16;

  // 1. Background Astronomical Shading (spans both top histogram and species matrix)
  ctx.save();
  if (solar) {
    const shadeBand = (h0, h1, fill) => {
      const x0 = xOfHour(h0);
      const x1 = xOfHour(h1);
      ctx.fillStyle = fill;
      ctx.fillRect(x0, histTop, x1 - x0, rowsBottom - histTop);
    };
    // Night: 00:00 -> nauticalDawn, nauticalDusk -> 24:00
    shadeBand(0, solar.nauticalDawn, palette.nightFill);
    shadeBand(solar.nauticalDusk, 24, palette.nightFill);
    // Twilight
    shadeBand(solar.nauticalDawn, solar.sunrise, palette.twilightFill);
    shadeBand(solar.sunset, solar.nauticalDusk, palette.twilightFill);
  }

  // Vertical 2-hour grid lines
  for (let h = 0; h <= 24; h += 2) {
    const x = gridX + (h / 24) * gridW;
    ctx.strokeStyle = h % 6 === 0 ? palette.ruleStrong : palette.rule;
    ctx.lineWidth = h % 6 === 0 ? 1.2 : 0.7;
    ctx.beginPath();
    ctx.moveTo(x, histTop);
    ctx.lineTo(x, rowsBottom);
    ctx.stroke();
  }

  // Sunrise & Sunset dashed vertical markers
  if (solar) {
    const marks = [
      { h: solar.sunrise, lbl: `Sunrise ${formatDecimalHour(solar.sunrise)}`, color: palette.sunriseColor },
      { h: solar.sunset, lbl: `Sunset ${formatDecimalHour(solar.sunset)}`, color: palette.sunsetColor },
    ];
    for (const m of marks) {
      const x = xOfHour(m.h);
      ctx.save();
      ctx.strokeStyle = m.color;
      ctx.lineWidth = 1.6;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(x, histTop);
      ctx.lineTo(x, rowsBottom);
      ctx.stroke();
      ctx.restore();

      ctx.font = '700 14px BWMonoBold, BWSansBold';
      ctx.fillStyle = m.color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(m.lbl, x, histTop - 6);
    }
  }

  // Current time vertical line
  if (snapshot.localNow && Number.isFinite(snapshot.localNow.decimalHour)) {
    const nx = xOfHour(snapshot.localNow.decimalHour);
    ctx.strokeStyle = palette.nowColor;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(nx, histTop);
    ctx.lineTo(nx, rowsBottom);
    ctx.stroke();
  }
  ctx.restore();

  // 2. Top 48-bin Overall Activity Histogram
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = '700 18px BWSansBold';
  ctx.fillStyle = palette.ink;
  ctx.fillText('ALL-SPECIES CHORUS', padX, histTop + 34);
  ctx.font = '400 16px BWSans';
  ctx.fillStyle = palette.inkMuted;
  ctx.fillText(`30-min bins · peak ${snapshot.totals.peakBinCount} at ${snapshot.totals.peakHourLabel}`, padX, histTop + 60);

  const maxBin = Math.max(1, ...snapshot.hourlyTotals);
  for (let i = 0; i < 48; i++) {
    const val = snapshot.hourlyTotals[i];
    if (val <= 0) continue;
    const bh = Math.max(4, (val / maxBin) * (histH - 12));
    const bx = gridX + i * colW + 2;
    const bw = Math.max(4, colW - 4);
    ctx.fillStyle = palette.accentPrimary;
    ctx.fillRect(bx, histTop + histH - bh, bw, bh);
  }

  // Histogram baseline
  ctx.strokeStyle = palette.inkSoft;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(gridX, histTop + histH);
  ctx.lineTo(gridRight, histTop + histH);
  ctx.stroke();

  // 3. Hour Axis Labels (00..24)
  ctx.font = '700 16px BWMonoBold, BWSansBold';
  ctx.fillStyle = palette.inkSoft;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let h = 0; h <= 24; h += 2) {
    const x = gridX + (h / 24) * gridW;
    let lbl = '';
    if (h === 0 || h === 24) lbl = '12a';
    else if (h === 12) lbl = '12p';
    else if (h < 12) lbl = `${h}a`;
    else lbl = `${h - 12}p`;
    ctx.fillText(lbl, x, axisY);
  }

  // Column header labels
  ctx.textAlign = 'left';
  ctx.font = '700 15px BWSansBold';
  ctx.fillStyle = palette.inkMuted;
  ctx.fillText('SPECIES', padX, axisY);

  ctx.textAlign = 'right';
  ctx.fillText('TOTAL', WIDTH - padX, axisY);

  // 4. Species Bubble Rows
  const maxRows = Math.max(6, Math.min(18, Number(config.maxSpecies) || 14));
  const shown = snapshot.species.slice(0, maxRows);
  const availH = rowsBottom - rowsTop;
  const rowH = Math.min(86, Math.floor(availH / Math.max(1, shown.length)));

  let maxCell = 1;
  for (const sp of shown) {
    for (let i = 0; i < 48; i++) {
      if (sp.bins[i] > maxCell) maxCell = sp.bins[i];
    }
  }
  const maxR = Math.min(colW * 0.49, rowH * 0.42, 23);
  const minR = 4.2;

  for (let r = 0; r < shown.length; r++) {
    const sp = shown[r];
    const color = getSpeciesColor(sp, r, palette);
    const ry = rowsTop + r * rowH;
    const midY = ry + rowH / 2;

    // Subtle row separator
    ctx.strokeStyle = palette.rule;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padX, ry + rowH);
    ctx.lineTo(WIDTH - padX, ry + rowH);
    ctx.stroke();

    // Rank number
    ctx.font = '700 16px BWMonoBold, BWSansBold';
    ctx.fillStyle = palette.inkMuted;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(r + 1), padX + 26, midY);

    // Species common name + scientific name / badges
    const nameX = padX + 38;
    const yb = getYardBadge(sp);
    const badgeSpace = yb ? (yb.strong ? 104 : 68) : sp.isBat ? 36 : 0;
    ctx.textAlign = 'left';
    ctx.font = '700 22px BWSansBold';
    ctx.fillStyle = palette.ink;
    const nameStr = truncateText(ctx, sp.commonName, labelColW - 44 - badgeSpace);
    ctx.fillText(nameStr, nameX, rowH >= 54 ? midY - 9 : midY);

    if (rowH >= 54 && sp.scientificName) {
      ctx.font = '400 15px BWSerifItalic, BWSans';
      ctx.fillStyle = palette.inkMuted;
      ctx.fillText(truncateText(ctx, sp.scientificName, labelColW - 44 - badgeSpace), nameX, midY + 13);
    }

    if (yb) {
      const mbs = getBadgeStyle(yb, palette);
      const pillX = padX + labelColW - (yb.compact.length >= 7 ? 98 : 66);
      drawPill(ctx, pillX, midY - 12, yb.compact, {
        font: '700 12px BWMonoBold, BWSansBold',
        bg: mbs.bg,
        fg: mbs.fg,
        border: mbs.border,
        height: 22,
        padX: 7,
        star: mbs.star,
      });
    } else if (sp.isBat) {
      drawBatIcon(ctx, nameX + ctx.measureText(nameStr).width + 18, rowH >= 54 ? midY - 10 : midY, 9, color);
    }

    // Center hairline track through row
    ctx.strokeStyle = palette.rule;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(gridX, midY);
    ctx.lineTo(gridRight, midY);
    ctx.stroke();

    // Half-hour bubbles
    for (let i = 0; i < 48; i++) {
      const cnt = sp.bins[i];
      if (cnt <= 0) continue;
      const bx = gridX + (i + 0.5) * colW;
      const br = minR + (Math.sqrt(cnt) / Math.sqrt(maxCell)) * (maxR - minR);

      // Crisp white halo
      ctx.beginPath();
      ctx.arc(bx, midY, br + 1.5, 0, Math.PI * 2);
      ctx.fillStyle = palette.bg;
      ctx.fill();

      const isHighlight = (sp.yardTier || 0) >= 2;
      ctx.beginPath();
      ctx.arc(bx, midY, br, 0, Math.PI * 2);
      ctx.fillStyle = isHighlight ? palette.liferAccent : color;
      ctx.fill();

      if (isHighlight) {
        ctx.beginPath();
        ctx.arc(bx, midY, br + 3.2, 0, Math.PI * 2);
        ctx.strokeStyle = palette.liferAccent;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      // Print count inside big bubbles
      if (br >= 12.5 && cnt >= 10) {
        ctx.font = '700 12px BWMonoBold, BWSansBold';
        ctx.fillStyle = '#FFFFFF';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(cnt), bx, midY + 0.5);
      }
    }

    // Total count on right
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.font = '700 24px BWMonoBold, BWSansBold';
    ctx.fillStyle = palette.ink;
    ctx.fillText(sp.count.toLocaleString('en-US'), WIDTH - padX, midY);
  }
  ctx.restore();

  return { canvas, ditherRegions: [] };
}

module.exports = { renderMatrixView };
