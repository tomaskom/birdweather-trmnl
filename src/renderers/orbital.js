'use strict';

const {
  WIDTH,
  HEIGHT,
  getPalette,
  getSpeciesColor,
  hourToAngle,
  truncateText,
  roundRectPath,
  drawPill,
  getYardBadge,
  getBadgeStyle,
  drawHeader,
  drawFooter,
  drawSolarAnnulus,
  drawClockBezel,
  drawBatIcon,
  createBaseCanvas,
} = require('./common');
const { formatDecimalHour } = require('../solar');

/**
 * View 1: 24-Hour Orbital Soundscape
 * Concentric 24-hour clock rings where each top species orbits on its own track,
 * with count-proportional beads marking the exact half-hours it was heard.
 */
function renderOrbitalView(snapshot, config = {}) {
  const mode = config.mode === 'color' ? 'color' : 'eink';
  const orientation = config.dialOrientation || 'noon_top';
  const palette = getPalette(mode);
  const { canvas, ctx } = createBaseCanvas(palette);

  const headerBottom = drawHeader(ctx, snapshot, config, palette, '24-Hour Orbital Soundscape');
  const footerTop = drawFooter(ctx, snapshot, config, palette);

  const maxRings = Math.max(4, Math.min(14, Number(config.maxSpecies) || 12));
  const ringSpecies = snapshot.species.slice(0, maxRings);
  const nRings = ringSpecies.length;

  // Dial geometry (left 2/3 of canvas)
  const dialTop = headerBottom + 18;
  const dialBottom = footerTop - 18;
  const dialAvailH = dialBottom - dialTop;
  const cx = 635;
  const cy = Math.round(dialTop + dialAvailH / 2);
  const outerBezelR = Math.min(542, Math.floor(dialAvailH / 2 - 44));
  const coronaOuterR = outerBezelR - 6;
  const coronaInnerR = outerBezelR - 56;
  const trackOuterR = coronaInnerR - 18;
  const trackInnerR = 148;

  // 1. Astronomical solar shading across the orbital zone
  drawSolarAnnulus(ctx, cx, cy, trackInnerR - 14, outerBezelR, snapshot.solar, orientation, palette);

  // Subtle divider circle between orbital tracks and outer acoustic corona
  ctx.save();
  ctx.strokeStyle = palette.ruleStrong;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(cx, cy, coronaInnerR, 0, Math.PI * 2);
  ctx.stroke();

  // Inner core disk (clean white/paper disk)
  ctx.fillStyle = palette.bg;
  ctx.beginPath();
  ctx.arc(cx, cy, trackInnerR - 14, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = palette.ruleStrong;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();

  // 2. Subtle hourly radial guide lines every 3 hours
  ctx.save();
  for (let h = 0; h < 24; h += 3) {
    const ang = hourToAngle(h, orientation);
    ctx.strokeStyle = h % 6 === 0 ? palette.ruleStrong : palette.rule;
    ctx.lineWidth = h % 6 === 0 ? 1.1 : 0.75;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(ang) * (trackInnerR - 14), cy + Math.sin(ang) * (trackInnerR - 14));
    ctx.lineTo(cx + Math.cos(ang) * outerBezelR, cy + Math.sin(ang) * outerBezelR);
    ctx.stroke();
  }
  ctx.restore();

  // 3. Outer 48-bin total activity corona
  const maxBinTotal = Math.max(1, ...snapshot.hourlyTotals);
  const binArc = (Math.PI * 2) / 48;
  ctx.save();
  for (let i = 0; i < 48; i++) {
    const val = snapshot.hourlyTotals[i];
    if (val <= 0) continue;
    const h = i / 2;
    const angCenter = hourToAngle(h + 0.25, orientation);
    const a0 = angCenter - binArc * 0.39;
    const a1 = angCenter + binArc * 0.39;
    const barLen = Math.max(5, (Math.sqrt(val) / Math.sqrt(maxBinTotal)) * (coronaOuterR - coronaInnerR - 4));
    const r1 = coronaInnerR + 2 + barLen;

    ctx.beginPath();
    ctx.arc(cx, cy, r1, a0, a1, false);
    ctx.arc(cx, cy, coronaInnerR + 2, a1, a0, true);
    ctx.closePath();
    ctx.fillStyle = palette.coronaFill;
    ctx.fill();
    ctx.strokeStyle = palette.coronaStroke;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  ctx.restore();

  // 4. Concentric species orbital tracks & count-proportional beads
  // Global max single-bin count across plotted species (sqrt scale for crisp dynamic range)
  let maxSpeciesBin = 1;
  for (const sp of ringSpecies) {
    for (let i = 0; i < 48; i++) {
      if (sp.bins[i] > maxSpeciesBin) maxSpeciesBin = sp.bins[i];
    }
  }

  const ringStep = nRings > 1 ? (trackOuterR - trackInnerR) / (nRings - 1) : 0;
  const maxBeadR = Math.min(14.5, Math.max(7.5, ringStep * 0.44));
  const minBeadR = 3.2;

  for (let idx = 0; idx < nRings; idx++) {
    const sp = ringSpecies[idx];
    // Rank 1 (most active) sits on outermost orbital track for most visual room
    const r = nRings === 1 ? (trackOuterR + trackInnerR) / 2 : trackOuterR - idx * ringStep;
    const color = getSpeciesColor(sp, idx, palette);

    // Hairline orbital track
    ctx.save();
    ctx.strokeStyle = palette.rule;
    ctx.lineWidth = idx % 2 === 0 ? 1.1 : 0.85;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();

    // Draw beads for each active half-hour bin
    for (let b = 0; b < 48; b++) {
      const cnt = sp.bins[b];
      if (cnt <= 0) continue;
      const ang = hourToAngle(b / 2 + 0.25, orientation);
      const bx = cx + Math.cos(ang) * r;
      const by = cy + Math.sin(ang) * r;
      const ratio = Math.sqrt(cnt) / Math.sqrt(maxSpeciesBin);
      const br = minBeadR + ratio * (maxBeadR - minBeadR);

      // White halo keeps beads crisp over twilight/night shading
      ctx.beginPath();
      ctx.arc(bx, by, br + 1.6, 0, Math.PI * 2);
      ctx.fillStyle = palette.bg;
      ctx.fill();

      // Bead fill
      const isHighlightBead = sp.yardTier >= 2;
      ctx.beginPath();
      ctx.arc(bx, by, br, 0, Math.PI * 2);
      ctx.fillStyle = isHighlightBead ? palette.liferAccent : color;
      ctx.fill();

      // Yard Lifer / 1st in 30d indicator: crisp outer target ring around bead
      if (isHighlightBead) {
        ctx.beginPath();
        ctx.arc(bx, by, br + 3.4, 0, Math.PI * 2);
        ctx.strokeStyle = palette.liferAccent;
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }

      // Bat indicator: tiny bright inner dot on bat beads
      if (sp.isBat && br >= 5) {
        ctx.beginPath();
        ctx.arc(bx, by, Math.max(1.8, br * 0.34), 0, Math.PI * 2);
        ctx.fillStyle = palette.bg;
        ctx.fill();
      }
    }

    // Subtle track rank numeral right at the bottom-left / quiet axis (3:00a for noon_top, 3:00p for midnight_top)
    const labelHour = orientation === 'noon_top' ? 2.5 : 14.5;
    const la = hourToAngle(labelHour, orientation);
    const lx = cx + Math.cos(la) * r;
    const ly = cy + Math.sin(la) * r;
    ctx.fillStyle = palette.bg;
    ctx.beginPath();
    ctx.arc(lx, ly, 9.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = '700 13px BWMonoBold, BWSansBold';
    ctx.fillStyle = palette.inkSoft;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(idx + 1), lx, ly + 0.5);

    ctx.restore();
  }

  // 5. Outer 24-hour clock bezel, sunrise/sunset lines, and current time pointer
  drawClockBezel(ctx, cx, cy, outerBezelR, trackInnerR - 14, snapshot.solar, snapshot.localNow, orientation, palette);

  // 6. Center Core Typography
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = palette.ink;
  ctx.font = '700 50px BWMonoBold, BWSansBold';
  ctx.fillText(snapshot.totals.detections.toLocaleString('en-US'), cx, cy - 28);

  ctx.font = '700 18px BWSansBold';
  ctx.fillStyle = palette.inkMuted;
  ctx.fillText('DETECTIONS', cx, cy + 8);

  ctx.strokeStyle = palette.rule;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx - 58, cy + 28);
  ctx.lineTo(cx + 58, cy + 28);
  ctx.stroke();

  ctx.font = '700 24px BWSerifBold, BWSansBold';
  ctx.fillStyle = palette.ink;
  ctx.fillText(`${snapshot.totals.species} species`, cx, cy + 52);

  if (snapshot.totals.peakBinCount > 0) {
    ctx.font = '400 16px BWMono, BWSans';
    ctx.fillStyle = palette.inkMuted;
    ctx.fillText(`Peak ${snapshot.totals.peakHourLabel}`, cx, cy + 79);
  }
  ctx.restore();

  // 7. Right-Hand Panel: Orbital Key & Notable Visitors
  const panelX = 1235;
  const panelW = WIDTH - 52 - panelX;
  let curY = headerBottom + 26;

  ctx.save();
  ctx.font = '700 18px BWSansBold';
  ctx.fillStyle = palette.inkMuted;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('ORBITAL TRACKS  (OUTER → INNER)', panelX, curY + 14);
  curY += 32;

  const maxCount = Math.max(1, ...ringSpecies.map((s) => s.count || 0));
  const rowH = Math.min(62, Math.floor((footerTop - curY - 235) / Math.max(1, nRings)));

  for (let idx = 0; idx < nRings; idx++) {
    const sp = ringSpecies[idx];
    const color = getSpeciesColor(sp, idx, palette);
    const ry = curY + idx * rowH;

    // Alternating subtle row wash
    if (idx % 2 === 1) {
      roundRectPath(ctx, panelX - 8, ry + 2, panelW + 16, rowH - 4, 8);
      ctx.fillStyle = palette.surfaceAlt;
      ctx.fill();
    }

    // Track number circle badge
    const badge = getYardBadge(sp);
    const badgeCx = panelX + 16;
    const badgeCy = ry + rowH * 0.48;
    ctx.beginPath();
    ctx.arc(badgeCx, badgeCy, 14, 0, Math.PI * 2);
    ctx.fillStyle = badge?.strong ? palette.liferBg : color;
    ctx.fill();
    ctx.font = '700 15px BWMonoBold, BWSansBold';
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(idx + 1), badgeCx, badgeCy + 0.5);

    // Species common name + optional bat/yard-rarity badge
    const nameX = panelX + 42;
    const countColW = 86;
    const peakColW = 72;
    const tagSpace = badge ? (badge.strong ? 96 : 62) : 0;
    const nameMaxW = panelW - 42 - countColW - peakColW - tagSpace - 14;

    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.font = '700 22px BWSansBold';
    ctx.fillStyle = palette.ink;
    const labelStr = truncateText(ctx, sp.commonName, sp.isBat ? nameMaxW - 26 : nameMaxW);
    ctx.fillText(labelStr, nameX, ry + rowH * 0.46);

    if (badge) {
      const tw = ctx.measureText(labelStr).width;
      const obs = getBadgeStyle(badge, palette);
      drawPill(ctx, nameX + tw + 8, ry + rowH * 0.46 - 18, badge.compact, {
        font: '700 11px BWMonoBold, BWSansBold',
        bg: obs.bg,
        fg: obs.fg,
        border: obs.border,
        height: 20,
        padX: 7,
        star: obs.star,
      });
    } else if (sp.isBat) {
      const tw = ctx.measureText(labelStr).width;
      drawBatIcon(ctx, nameX + tw + 14, ry + rowH * 0.36, 9, color);
    }

    // Proportional mini bar under species name
    const barY = ry + rowH * 0.66;
    const barMaxW = nameMaxW - 10;
    const barW = Math.max(8, (Math.sqrt(sp.count) / Math.sqrt(maxCount)) * barMaxW);
    ctx.fillStyle = palette.rule;
    ctx.fillRect(nameX, barY, barMaxW, 4);
    ctx.fillStyle = color;
    ctx.fillRect(nameX, barY, barW, 4);

    // Peak hour
    ctx.font = '400 16px BWMono, BWSans';
    ctx.fillStyle = palette.inkMuted;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const peakTxt = sp.peakHour != null ? formatDecimalHour(sp.peakHour) : '--';
    ctx.fillText(peakTxt, panelX + panelW - countColW - 6, badgeCy);

    // Count
    ctx.font = '700 23px BWMonoBold, BWSansBold';
    ctx.fillStyle = palette.ink;
    ctx.fillText(sp.count.toLocaleString('en-US'), panelX + panelW, badgeCy);
  }

  curY += nRings * rowH + 22;

  // 8. Bottom-Right Callout Card: Notable / Nocturnal / Beyond Top N
  const boxH = Math.max(150, footerTop - curY - 18);
  roundRectPath(ctx, panelX - 6, curY, panelW + 12, boxH, 12);
  ctx.fillStyle = palette.surface;
  ctx.fill();
  ctx.strokeStyle = palette.rule;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  let ny = curY + 28;
  ctx.font = '700 16px BWSansBold';
  ctx.fillStyle = palette.inkSoft;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('YARD LIFERS, RARE & NOCTURNAL', panelX + 14, ny);
  ny += 28;

  // Pick interesting highlights: Yard Lifers -> 1st in 30d -> Yard Rare -> Bats -> Nocturnal -> beyond top N
  const highlights = [];
  const seen = new Set();
  const candidates = [
    ...(snapshot.yardHighlights || []),
    ...snapshot.species.filter((s) => s.isBat),
    ...snapshot.species.filter((s) => s.nocturnalRatio >= 0.4),
    ...snapshot.species.slice(nRings),
  ];
  for (const sp of candidates) {
    if (seen.has(sp.id)) continue;
    seen.add(sp.id);
    highlights.push(sp);
    if (highlights.length >= 4) break;
  }

  if (highlights.length === 0) {
    ctx.font = '400 18px BWSans';
    ctx.fillStyle = palette.inkMuted;
    ctx.fillText('All detected species are shown on the orbital rings above.', panelX + 14, ny + 8);
  } else {
    const hRow = Math.min(34, Math.floor((boxH - 64) / highlights.length));
    for (let i = 0; i < highlights.length; i++) {
      const sp = highlights[i];
      const y = ny + i * hRow;
      const yb = getYardBadge(sp);
      const ybs = getBadgeStyle(yb, palette);
      const tag = yb
        ? yb.short
        : sp.isBat
          ? 'BAT'
          : sp.nocturnalRatio >= 0.4
            ? 'NIGHT'
            : 'ALSO';
      const pillW = drawPill(ctx, panelX + 14, y - 16, tag, {
        font: '700 12px BWMonoBold, BWSansBold',
        bg: ybs ? ybs.bg : tag === 'BAT' ? palette.unusualBg : palette.bg,
        fg: ybs ? ybs.fg : tag === 'BAT' ? palette.unusualInk : palette.inkSoft,
        border: ybs ? ybs.border : palette.ruleStrong,
        height: 24,
        padX: 8,
        star: Boolean(ybs?.star),
      });

      ctx.font = '700 19px BWSansBold';
      ctx.fillStyle = palette.ink;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      const rightMeta = sp.isYardLifer
        ? `${sp.count}× · 1st ever!`
        : sp.allTimeCount != null && sp.yardTier > 0
          ? `${sp.count}× · ${sp.allTimeCount} total`
          : `${sp.count}× · ${sp.peakHour != null ? formatDecimalHour(sp.peakHour) : ''}`;
      ctx.font = '400 15px BWMono, BWSans';
      const metaW = ctx.measureText(rightMeta).width;
      ctx.font = '700 19px BWSansBold';
      const maxW = panelW - pillW - metaW - 40;
      ctx.fillText(truncateText(ctx, sp.commonName, Math.max(80, maxW)), panelX + 14 + pillW + 10, y + 1);

      ctx.font = '400 15px BWMono, BWSans';
      ctx.fillStyle = palette.inkMuted;
      ctx.textAlign = 'right';
      ctx.fillText(rightMeta, panelX + panelW - 8, y + 1);
    }
  }

  // Tiny legend for bead size & daylight shading under the dial (left corner)
  const legY = footerTop - 32;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = '400 15px BWSans';
  ctx.fillStyle = palette.inkMuted;
  ctx.fillText('Bead size = half-hour count (√ scale)', 52, legY);

  // Shading swatches
  let sx = 350;
  const swatches = [
    { label: 'Day', fill: palette.dayFill },
    { label: 'Twilight', fill: palette.twilightFill },
    { label: 'Night', fill: palette.nightFill },
  ];
  for (const sw of swatches) {
    ctx.fillStyle = sw.fill;
    ctx.strokeStyle = palette.ruleStrong;
    ctx.lineWidth = 1;
    ctx.fillRect(sx, legY - 7, 16, 14);
    ctx.strokeRect(sx, legY - 7, 16, 14);
    ctx.fillStyle = palette.inkMuted;
    ctx.fillText(sw.label, sx + 22, legY);
    sx += 22 + ctx.measureText(sw.label).width + 18;
  }

  ctx.restore();

  return { canvas, ditherRegions: [] };
}

module.exports = { renderOrbitalView };
