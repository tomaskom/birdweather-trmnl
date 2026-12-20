'use strict';

const {
  WIDTH,
  getPalette,
  getSpeciesColor,
  hourToAngle,
  truncateText,
  roundRectPath,
  drawStarIcon,
  drawHeader,
  drawFooter,
  drawSolarAnnulus,
  drawClockBezel,
  drawBatIcon,
  createBaseCanvas,
} = require('./common');
const { formatDecimalHour } = require('../solar');

/**
 * View 2: 24-Hour Acoustic Rose
 * Bold radial burst clock with stacked 48-bin petals radiating from an inner solar dial
 * plus peak-species callouts anchored to key hours — built to read cleanly from across a room.
 */
function renderRoseView(snapshot, config = {}) {
  const mode = config.mode === 'color' ? 'color' : 'eink';
  const orientation = config.dialOrientation || 'noon_top';
  const palette = getPalette(mode);
  const { canvas, ctx } = createBaseCanvas(palette);

  const headerBottom = drawHeader(ctx, snapshot, config, palette, '24-Hour Acoustic Rose');
  const footerTop = drawFooter(ctx, snapshot, config, palette);

  const dialTop = headerBottom + 18;
  const dialBottom = footerTop - 18;
  const dialAvailH = dialBottom - dialTop;
  const cx = 620;
  const cy = Math.round(dialTop + dialAvailH / 2);
  const outerBezelR = Math.min(445, Math.floor(dialAvailH / 2 - 96));
  const petalMaxR = outerBezelR - 14;
  const petalInnerR = 176;
  const solarInnerR = 124;

  // 1. Inner solar ring + subtle full-dial solar backdrop
  drawSolarAnnulus(ctx, cx, cy, petalInnerR, outerBezelR, snapshot.solar, orientation, palette);

  // Stronger twilight/night ring inside the hub rim
  drawSolarAnnulus(ctx, cx, cy, solarInnerR, petalInnerR, snapshot.solar, orientation, palette);

  // Concentric reference rings (25%, 50%, 75%, 100% scale)
  ctx.save();
  const maxBinTotal = Math.max(1, ...snapshot.hourlyTotals);
  const sqrtMax = Math.sqrt(maxBinTotal);
  for (const frac of [0.33, 0.66, 1.0]) {
    const r = petalInnerR + frac * (petalMaxR - petalInnerR);
    ctx.strokeStyle = palette.rule;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 6]);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // Inner solid hub
  ctx.fillStyle = palette.bg;
  ctx.beginPath();
  ctx.arc(cx, cy, solarInnerR, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = palette.ruleStrong;
  ctx.lineWidth = 1.8;
  ctx.stroke();

  ctx.strokeStyle = palette.ruleStrong;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(cx, cy, petalInnerR, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // 2. Stacked 48-bin petals: Top 6 species + Other
  const topStackCount = 6;
  const topStack = snapshot.species.slice(0, topStackCount);
  const topStackIds = new Set(topStack.map((s) => s.id));
  const binArc = (Math.PI * 2) / 48;

  // Track top-species per bin for callout placement
  const binPeaks = [];

  for (let b = 0; b < 48; b++) {
    const total = snapshot.hourlyTotals[b];
    if (total <= 0) continue;

    const h = b / 2;
    const angCenter = hourToAngle(h + 0.25, orientation);
    const a0 = angCenter - binArc * 0.42;
    const a1 = angCenter + binArc * 0.42;
    const totalLen = Math.max(12, (Math.sqrt(total) / sqrtMax) * (petalMaxR - petalInnerR));

    // Break down this bin by topStack + other
    const segments = [];
    let accounted = 0;
    for (let i = 0; i < topStack.length; i++) {
      const c = topStack[i].bins[b] || 0;
      if (c > 0) {
        segments.push({ count: c, color: getSpeciesColor(topStack[i], i, palette), species: topStack[i] });
        accounted += c;
      }
    }
    const other = Math.max(0, total - accounted);
    if (other > 0) {
      segments.push({
        count: other,
        color: mode === 'color' ? '#B9B1A1' : '#AAAAAA',
        species: null,
      });
    }

    let curR = petalInnerR + 2;
    for (const seg of segments) {
      const segLen = (seg.count / total) * totalLen;
      const nextR = curR + segLen;
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, nextR, a0, a1, false);
      ctx.arc(cx, cy, curR, a1, a0, true);
      ctx.closePath();
      ctx.fillStyle = seg.color;
      ctx.fill();
      ctx.strokeStyle = palette.bg;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.restore();
      curR = nextR;
    }

    // Find dominant species in this bin (including species outside top 6!)
    let dom = null;
    let domC = 0;
    for (const sp of snapshot.species) {
      if (sp.bins[b] > domC) {
        domC = sp.bins[b];
        dom = sp;
      }
    }
    if (dom) {
      binPeaks.push({
        bin: b,
        hour: h,
        ang: angCenter,
        tipR: curR,
        total,
        dom,
        domCount: domC,
        isNocturnal: h < snapshot.solar.civilDawn || h >= snapshot.solar.civilDusk,
      });
    }
  }

  // 3. Outer 24-hour bezel
  drawClockBezel(ctx, cx, cy, outerBezelR, petalInnerR, snapshot.solar, snapshot.localNow, orientation, palette, {
    labelOffset: 28,
  });

  // 4. Smart peak-hour species callouts on the outer perimeter (no collisions, yard lifers prioritized)
  const sortedPeaks = [...binPeaks].sort((a, b) => {
    const tierBoostA = Math.max(0, ...snapshot.species.filter((s) => s.bins[a.bin] > 0).map((s) => s.yardTier || 0)) * 75;
    const tierBoostB = Math.max(0, ...snapshot.species.filter((s) => s.bins[b.bin] > 0).map((s) => s.yardTier || 0)) * 75;
    const scoreA = a.total + tierBoostA + (a.isNocturnal ? 45 : 0) + (a.dom.isBat ? 80 : 0);
    const scoreB = b.total + tierBoostB + (b.isNocturnal ? 45 : 0) + (b.dom.isBat ? 80 : 0);
    return scoreB - scoreA;
  });

  const chosenCallouts = [];
  const usedSpeciesIds = new Set();
  for (const p of sortedPeaks) {
    if (chosenCallouts.length >= 5) break;
    // Prefer highest-tier unused yard highlight in this bin, otherwise highest-count unused species
    let pickSp = null;
    let pickCnt = 0;
    for (const sp of snapshot.species) {
      if (usedSpeciesIds.has(sp.id) || sp.bins[p.bin] <= 0) continue;
      if (!pickSp) {
        pickSp = sp;
        pickCnt = sp.bins[p.bin];
      } else if ((sp.yardTier || 0) > (pickSp.yardTier || 0)) {
        pickSp = sp;
        pickCnt = sp.bins[p.bin];
      } else if ((sp.yardTier || 0) === (pickSp.yardTier || 0) && sp.bins[p.bin] > pickCnt) {
        pickSp = sp;
        pickCnt = sp.bins[p.bin];
      }
    }
    if (!pickSp) continue;

    const tooClose = chosenCallouts.some((c) => {
      let diff = Math.abs(c.ang - p.ang);
      if (diff > Math.PI) diff = Math.PI * 2 - diff;
      return diff < 0.62; // ~36 degrees
    });
    if (tooClose) continue;

    chosenCallouts.push({ ...p, dom: pickSp, domCount: pickCnt });
    usedSpeciesIds.add(pickSp.id);
  }

  ctx.save();
  for (const c of chosenCallouts) {
    const startR = outerBezelR + 2;
    const endR = outerBezelR + 54;
    const x0 = cx + Math.cos(c.ang) * startR;
    const y0 = cy + Math.sin(c.ang) * startR;
    const x1 = cx + Math.cos(c.ang) * endR;
    const y1 = cy + Math.sin(c.ang) * endR;

    const onRight = Math.cos(c.ang) >= 0;
    const availW = onRight ? Math.max(80, 1220 - (x1 + 10)) : Math.max(80, (x1 - 10) - 54);
    if (availW < 105 || y1 < headerBottom + 28 || y1 > footerTop - 28) continue;

    ctx.strokeStyle = palette.inkSoft;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();

    ctx.fillStyle = palette.ink;
    ctx.beginPath();
    ctx.arc(x0, y0, 3.2, 0, Math.PI * 2);
    ctx.fill();

    const textX = x1 + (onRight ? 8 : -8);
    ctx.textAlign = onRight ? 'left' : 'right';
    ctx.textBaseline = 'middle';
    ctx.font = '700 16px BWSansBold';
    const isStarCallout = (c.dom.yardTier || 0) >= 2;
    ctx.fillStyle = isStarCallout ? palette.liferAccent : palette.ink;
    const starOffset = isStarCallout ? 16 : 0;
    const shortName = truncateText(ctx, c.dom.commonName, Math.min(200, availW - starOffset));
    if (isStarCallout) {
      const tw = ctx.measureText(shortName).width;
      const starCx = onRight ? textX + 6 : textX - tw - 10;
      drawStarIcon(ctx, starCx, y1 - 8, 6.5, palette.liferAccent);
      ctx.fillText(shortName, onRight ? textX + 16 : textX, y1 - 8);
    } else {
      ctx.fillText(shortName, textX, y1 - 8);
    }

    ctx.font = '400 14px BWMono, BWSans';
    ctx.fillStyle = palette.inkMuted;
    ctx.fillText(`${formatDecimalHour(c.hour)} · ${c.domCount}×`, textX, y1 + 10);
  }
  ctx.restore();

  // 5. Center Hub Summary
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = palette.ink;
  ctx.font = '700 44px BWMonoBold, BWSansBold';
  ctx.fillText(snapshot.totals.peakHourLabel, cx, cy - 22);

  ctx.font = '700 15px BWSansBold';
  ctx.fillStyle = palette.inkMuted;
  ctx.fillText('PEAK CHORUS', cx, cy + 10);

  ctx.font = '400 18px BWMono, BWSans';
  ctx.fillStyle = palette.inkSoft;
  ctx.fillText(`${snapshot.totals.peakBinCount} / 30m`, cx, cy + 38);
  ctx.restore();

  // 6. Right Panel: Key Stats + Stacked Legend + Recent Detections Feed
  const panelX = 1260;
  const panelW = WIDTH - 52 - panelX;
  let curY = headerBottom + 26;

  // Stat cards row
  const cardGap = 14;
  const cardW = (panelW - cardGap) / 2;
  const cardH = 92;
  const statCards = [
    { label: 'TOTAL DETECTIONS', value: snapshot.totals.detections.toLocaleString('en-US') },
    { label: 'UNIQUE SPECIES', value: String(snapshot.totals.species) },
  ];
  for (let i = 0; i < 2; i++) {
    const sx = panelX + i * (cardW + cardGap);
    roundRectPath(ctx, sx, curY, cardW, cardH, 10);
    ctx.fillStyle = palette.surface;
    ctx.fill();
    ctx.strokeStyle = palette.rule;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.font = '700 14px BWSansBold';
    ctx.fillStyle = palette.inkMuted;
    ctx.fillText(statCards[i].label, sx + 18, curY + 28);

    ctx.font = '700 38px BWMonoBold, BWSansBold';
    ctx.fillStyle = palette.ink;
    ctx.fillText(statCards[i].value, sx + 18, curY + 74);
  }
  curY += cardH + 28;

  // Stacked Petal Legend (Top 6 + Other)
  ctx.font = '700 17px BWSansBold';
  ctx.fillStyle = palette.inkMuted;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('TOP CHORUS CONTRIBUTORS', panelX, curY);
  curY += 20;

  const legRowH = 54;
  const maxSpCount = Math.max(1, ...topStack.map((s) => s.count || 0));
  for (let i = 0; i < topStack.length; i++) {
    const sp = topStack[i];
    const color = getSpeciesColor(sp, i, palette);
    const ry = curY + i * legRowH;

    // Color swatch
    roundRectPath(ctx, panelX, ry + 11, 20, 20, 4);
    ctx.fillStyle = color;
    ctx.fill();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.font = '700 21px BWSansBold';
    const isStarSp = (sp.yardTier || 0) >= 2;
    ctx.fillStyle = isStarSp ? palette.liferAccent : palette.ink;
    const nameStr = truncateText(ctx, sp.commonName, panelW - (isStarSp ? 162 : 140));
    if (isStarSp) {
      drawStarIcon(ctx, panelX + 40, ry + 19, 7, palette.liferAccent);
      ctx.fillText(nameStr, panelX + 54, ry + 26);
    } else {
      ctx.fillText(nameStr, panelX + 32, ry + 26);
    }

    if (sp.isBat) {
      drawBatIcon(ctx, panelX + 32 + ctx.measureText(nameStr).width + 14, ry + 20, 9, color);
    }

    // Mini proportional bar
    const bw = Math.max(8, (sp.count / maxSpCount) * (panelW - 145));
    ctx.fillStyle = palette.rule;
    ctx.fillRect(panelX + 32, ry + 36, panelW - 145, 4);
    ctx.fillStyle = color;
    ctx.fillRect(panelX + 32, ry + 36, bw, 4);

    // Count & pct
    const pct = snapshot.totals.detections > 0 ? Math.round((sp.count / snapshot.totals.detections) * 100) : 0;
    ctx.textAlign = 'right';
    ctx.font = '700 21px BWMonoBold, BWSansBold';
    ctx.fillStyle = palette.ink;
    ctx.fillText(sp.count.toLocaleString('en-US'), panelX + panelW, ry + 26);

    ctx.font = '400 14px BWMono, BWSans';
    ctx.fillStyle = palette.inkMuted;
    ctx.fillText(`${pct}%`, panelX + panelW, ry + 45);
  }

  // "All Other Species" row
  const otherSpeciesCount = Math.max(0, snapshot.species.length - topStack.length);
  const otherDetections = snapshot.species
    .slice(topStack.length)
    .reduce((acc, s) => acc + s.count, 0);
  const otherY = curY + topStack.length * legRowH;
  if (otherSpeciesCount > 0) {
    roundRectPath(ctx, panelX, otherY + 11, 20, 20, 4);
    ctx.fillStyle = mode === 'color' ? '#B9B1A1' : '#AAAAAA';
    ctx.fill();
    ctx.textAlign = 'left';
    ctx.font = '400 19px BWSans';
    ctx.fillStyle = palette.inkSoft;
    ctx.fillText(`Other (${otherSpeciesCount} species)`, panelX + 32, otherY + 26);

    ctx.textAlign = 'right';
    ctx.font = '700 20px BWMonoBold, BWSansBold';
    ctx.fillStyle = palette.inkSoft;
    ctx.fillText(otherDetections.toLocaleString('en-US'), panelX + panelW, otherY + 26);
  }

  curY = otherY + 62;

  // Recent Detections Log
  ctx.strokeStyle = palette.rule;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(panelX, curY);
  ctx.lineTo(panelX + panelW, curY);
  ctx.stroke();
  curY += 28;

  ctx.textAlign = 'left';
  ctx.font = '700 17px BWSansBold';
  ctx.fillStyle = palette.inkMuted;
  ctx.fillText('RECENT FIELD LOG', panelX, curY);
  curY += 22;

  // Deduplicate consecutive identical species so feed stays lively
  const recent = [];
  for (const d of snapshot.recentDetections || []) {
    if (recent.length > 0 && recent[recent.length - 1].speciesId === d.speciesId) continue;
    recent.push(d);
    if (recent.length >= 6) break;
  }

  const availFeedH = footerTop - curY - 16;
  const feedRowH = Math.min(44, Math.floor(availFeedH / Math.max(1, recent.length)));
  for (let i = 0; i < recent.length; i++) {
    const d = recent[i];
    const y = curY + i * feedRowH + feedRowH * 0.5;
    const isTop = topStackIds.has(d.speciesId);

    ctx.font = '700 16px BWMonoBold, BWSansBold';
    ctx.fillStyle = palette.inkMuted;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(d.localTimeStr || '--', panelX, y);

    ctx.font = isTop ? '700 19px BWSansBold' : '400 19px BWSans';
    ctx.fillStyle = palette.ink;
    ctx.fillText(truncateText(ctx, d.commonName, panelW - 180), panelX + 94, y);

    const confPct = `${Math.round(d.confidence * 100)}%`;
    ctx.font = '400 15px BWMono, BWSans';
    ctx.fillStyle = palette.inkMuted;
    ctx.textAlign = 'right';
    ctx.fillText(confPct, panelX + panelW, y);
  }

  return { canvas, ditherRegions: [] };
}

module.exports = { renderRoseView };
