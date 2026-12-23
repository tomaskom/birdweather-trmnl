'use strict';

const {
  WIDTH,
  getPalette,
  getSpeciesColor,
  hourToAngle,
  truncateText,
  roundRectPath,
  drawStarIcon,
  drawPill,
  getYardBadge,
  getBadgeStyle,
  drawHeader,
  drawFooter,
  drawSolarAnnulus,
  drawClockBezel,
  drawBatIcon,
  drawMiniSparkline,
  createBaseCanvas,
  loadImage,
} = require('./common');
const { formatDecimalHour } = require('../solar');
const { selectJournalLedgerSpecies } = require('../birdweather');

/**
 * View 4: Naturalist Field Journal
 * Editorial Audubon-inspired layout:
 * - Left column: Featured visitor portrait (selectively 4-bit Floyd-Steinberg dithered
 *   in e-ink mode) + species monograph card + compact 24h mini soundscape dial.
 * - Right column: Top species ledger with inline 48-bin 24h sparklines + recent field log.
 */
async function renderJournalView(snapshot, config = {}, assets = {}) {
  const mode = config.mode === 'color' ? 'color' : 'eink';
  const orientation = 'noon_top';
  const palette = getPalette(mode);
  const { canvas, ctx } = createBaseCanvas(palette);
  const ditherRegions = [];

  const headerBottom = drawHeader(ctx, snapshot, config, palette, 'Naturalist Field Journal');
  const footerTop = drawFooter(ctx, snapshot, config, palette);

  const padX = 52;
  const colGap = 44;
  const leftW = 670;
  const rightX = padX + leftW + colGap;
  const rightW = WIDTH - padX - rightX;

  // =========================================================================
  // LEFT COLUMN: Featured Visitor Plate + Compact 24h Mini-Dial
  // =========================================================================
  const feat = snapshot.featuredSpecies || snapshot.species[0] || null;
  let leftY = headerBottom + 26;

  // Featured Visitor Card
  const hasFooter = Boolean(config.showSensors);
  const plateCardH = hasFooter ? 650 : 676;
  roundRectPath(ctx, padX, leftY, leftW, plateCardH, 14);
  ctx.fillStyle = palette.cardBg;
  ctx.fill();
  ctx.strokeStyle = palette.ruleStrong;
  ctx.lineWidth = 1.8;
  ctx.stroke();

  const imgPad = 22;
  const imgX = padX + imgPad;
  const imgY = leftY + imgPad;
  const imgW = leftW - imgPad * 2;
  const imgH = hasFooter ? 420 : 446;

  // Photo frame (contain-fit so 400x400 square BirdWeather portraits render cleanly with zero cropping)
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

      // Subtle archival mat behind square/portrait plates
      if (dw < imgW - 4 || dh < imgH - 4) {
        roundRectPath(ctx, imgX, imgY, imgW, imgH, 8);
        ctx.fillStyle = palette.surface;
        ctx.fill();
        ctx.strokeStyle = palette.rule;
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      ctx.save();
      roundRectPath(ctx, dx, dy, dw, dh, 6);
      ctx.clip();
      ctx.drawImage(img, dx, dy, dw, dh);
      ctx.restore();

      // Crisp inner border hugging the true photo dimensions
      roundRectPath(ctx, dx, dy, dw, dh, 6);
      ctx.strokeStyle = palette.ruleStrong;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      drewPhoto = true;

      // Mark ONLY the fitted photo rectangle for selective 4-bit Floyd-Steinberg dithering in E-Ink mode
      ditherRegions.push({ x: dx, y: dy, w: dw, h: dh });
    } catch {
      drewPhoto = false;
    }
  }

  if (!drewPhoto) {
    roundRectPath(ctx, imgX, imgY, imgW, imgH, 8);
    ctx.fillStyle = palette.surface;
    ctx.fill();
    ctx.strokeStyle = palette.ruleStrong;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.font = '400 22px BWSerifItalic, BWSans';
    ctx.fillStyle = palette.inkMuted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(feat ? feat.commonName : 'No species detected in window', imgX + imgW / 2, imgY + imgH / 2);
  }
  ctx.restore();

  // Featured species caption block
  const capY = imgY + imgH + 22;
  if (feat) {
    const yb = getYardBadge(feat);
    const bs = getBadgeStyle(yb, palette);
    const badgeLabel = yb
      ? yb.full
      : feat.isBat
        ? 'ULTRASONIC · BAT'
        : 'FEATURED VISITOR';

    drawPill(ctx, imgX, capY, badgeLabel, {
      font: '700 14px BWMonoBold, BWSansBold',
      bg: bs ? bs.bg : feat.isBat ? palette.unusualBg : palette.surface,
      fg: bs ? bs.fg : feat.isBat ? palette.unusualInk : palette.inkSoft,
      border: bs ? bs.border : palette.ruleStrong,
      height: 26,
      padX: 10,
      star: Boolean(bs?.star),
    });

    if (feat.alpha) {
      ctx.font = '700 16px BWMonoBold, BWSansBold';
      ctx.fillStyle = palette.inkMuted;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(feat.alpha, imgX + imgW, capY + 13);
    }

    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.font = '700 36px BWSerifBold, BWSansBold';
    ctx.fillStyle = palette.ink;
    ctx.fillText(truncateText(ctx, feat.commonName, imgW), imgX, capY + 68);

    if (feat.scientificName) {
      ctx.font = '400 22px BWSerifItalic, BWSans';
      ctx.fillStyle = palette.inkSoft;
      ctx.fillText(truncateText(ctx, feat.scientificName, imgW), imgX, capY + 98);
    }

    // Metadata strip
    ctx.strokeStyle = palette.rule;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(imgX, capY + 116);
    ctx.lineTo(imgX + imgW, capY + 116);
    ctx.stroke();

    const metaY = capY + 146;
    const peakStr = feat.peakHour != null ? formatDecimalHour(feat.peakHour) : '--';
    const probStr = feat.weekProbability != null ? `${Math.round(feat.weekProbability * 100)}% prob` : null;
    const fmtTotal = (n) => (n >= 100_000 ? `${Math.round(n / 1000)}k` : n >= 10_000 ? `${(n / 1000).toFixed(1)}k` : n.toLocaleString('en-US'));
    const historyStr = feat.isYardLifer
      ? 'First ever in yard!'
      : [probStr, feat.allTimeCount != null ? `${fmtTotal(feat.allTimeCount)} total` : null]
          .filter(Boolean)
          .join(' · ');
    ctx.font = '700 17px BWMonoBold, BWSansBold';
    ctx.fillStyle = palette.ink;
    ctx.fillText(`${feat.count}× heard`, imgX, metaY);

    ctx.font = '400 16px BWMono, BWSans';
    ctx.fillStyle = palette.inkMuted;
    ctx.textAlign = 'center';
    ctx.fillText(`Peak ${peakStr}`, imgX + imgW * 0.42, metaY);

    ctx.textAlign = 'right';
    ctx.fillText(historyStr, imgX + imgW, metaY);

    // Mini sparkline for featured species
    drawMiniSparkline(ctx, imgX, capY + 160, imgW, 24, feat.bins, snapshot.solar, palette.accentPrimary, palette);
  }

  // Compact 24-Hour Mini Soundscape Dial below featured plate
  const dialCardTop = leftY + plateCardH + 24;
  const dialCardH = footerTop - dialCardTop - 18;
  roundRectPath(ctx, padX, dialCardTop, leftW, dialCardH, 14);
  ctx.fillStyle = palette.surface;
  ctx.fill();
  ctx.strokeStyle = palette.rule;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const miniR = Math.min(164, Math.floor(dialCardH / 2 - 44));
  const miniCx = padX + 214;
  const miniCy = dialCardTop + Math.round(dialCardH / 2);
  const miniInnerR = Math.round(miniR * 0.38);

  drawSolarAnnulus(ctx, miniCx, miniCy, miniInnerR, miniR, snapshot.solar, orientation, palette);

  const maxTotal = Math.max(1, ...snapshot.hourlyTotals);
  const binArc = (Math.PI * 2) / 48;
  for (let i = 0; i < 48; i++) {
    const val = snapshot.hourlyTotals[i];
    if (val <= 0) continue;
    const ang = hourToAngle(i / 2 + 0.25, orientation);
    const a0 = ang - binArc * 0.4;
    const a1 = ang + binArc * 0.4;
    const r1 = miniInnerR + 4 + (Math.sqrt(val) / Math.sqrt(maxTotal)) * (miniR - miniInnerR - 10);
    ctx.save();
    ctx.beginPath();
    ctx.arc(miniCx, miniCy, r1, a0, a1, false);
    ctx.arc(miniCx, miniCy, miniInnerR + 4, a1, a0, true);
    ctx.closePath();
    ctx.fillStyle = palette.accentPrimary;
    ctx.fill();
    ctx.restore();
  }

  ctx.save();
  ctx.fillStyle = palette.surface;
  ctx.beginPath();
  ctx.arc(miniCx, miniCy, miniInnerR, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = palette.ruleStrong;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.restore();

  drawClockBezel(ctx, miniCx, miniCy, miniR, miniInnerR, snapshot.solar, snapshot.localNow, orientation, palette, {
    showAllTwoHours: false,
    labelOffset: 22,
  });

  // Mini dial side readout
  const infoX = padX + 446;
  const infoW = padX + leftW - infoX - 20;
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = '700 16px BWSansBold';
  ctx.fillStyle = palette.inkMuted;
  ctx.fillText('24H RHYTHM', infoX, dialCardTop + 62);

  ctx.font = '700 32px BWMonoBold, BWSansBold';
  ctx.fillStyle = palette.ink;
  ctx.fillText(snapshot.totals.peakHourLabel, infoX, dialCardTop + 106);
  ctx.font = '400 16px BWSans';
  ctx.fillStyle = palette.inkMuted;
  ctx.fillText(`Peak (${snapshot.totals.peakBinCount} / 30m)`, infoX, dialCardTop + 130);

  ctx.strokeStyle = palette.rule;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(infoX, dialCardTop + 154);
  ctx.lineTo(infoX + infoW, dialCardTop + 154);
  ctx.stroke();

  const activeBins = snapshot.hourlyTotals.filter((v) => v > 0).length;
  ctx.font = '700 22px BWMonoBold, BWSansBold';
  ctx.fillStyle = palette.ink;
  ctx.fillText(`${(activeBins / 2).toFixed(1)} hrs`, infoX, dialCardTop + 190);
  ctx.font = '400 16px BWSans';
  ctx.fillStyle = palette.inkMuted;
  ctx.fillText('active acoustic window', infoX, dialCardTop + 214);

  if (snapshot.totals.batCount > 0) {
    ctx.font = '700 18px BWMonoBold, BWSansBold';
    ctx.fillStyle = palette.batColor;
    ctx.fillText(`${snapshot.totals.batCount} bat calls`, infoX, dialCardTop + 256);
  } else {
    const nightTotal = snapshot.hourlyTotals.reduce((acc, v, idx) => {
      const h = idx / 2;
      return acc + (h < snapshot.solar.civilDawn || h >= snapshot.solar.civilDusk ? v : 0);
    }, 0);
    ctx.font = '700 20px BWMonoBold, BWSansBold';
    ctx.fillStyle = palette.inkSoft;
    ctx.fillText(`${nightTotal} nocturnal`, infoX, dialCardTop + 256);
    ctx.font = '400 15px BWSans';
    ctx.fillStyle = palette.inkMuted;
    ctx.fillText('detections after dusk', infoX, dialCardTop + 278);
  }
  ctx.restore();

  // =========================================================================
  // RIGHT COLUMN: Full-Height Species Chorus Ledger (with inline 24h sparklines)
  // =========================================================================
  let ry = headerBottom + 34;
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = '700 18px BWSansBold';
  ctx.fillStyle = palette.inkMuted;
  ctx.fillText('SPECIES CHORUS LEDGER', rightX, ry);

  const sparkW = 370;
  const sparkX = rightX + rightW - sparkW - 92;
  ctx.font = '700 14px BWMonoBold, BWSansBold';
  ctx.fillText('12a', sparkX, ry);
  ctx.textAlign = 'center';
  ctx.fillText('12p', sparkX + sparkW / 2, ry);
  ctx.textAlign = 'right';
  ctx.fillText('12a', sparkX + sparkW, ry);
  ctx.fillText('COUNT', rightX + rightW, ry);
  ry += 14;

  ctx.strokeStyle = palette.ruleStrong;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(rightX, ry);
  ctx.lineTo(rightX + rightW, ry);
  ctx.stroke();
  ry += 4;

  const ledgerMax = Math.max(6, Math.min(28, Number(config.maxSpecies) || 24));
  const { ledgerList, overflowList } = selectJournalLedgerSpecies(snapshot.species, ledgerMax, {
    minDetections: config.featuredMinDetections ?? snapshot.featuredMinDetections ?? 2,
    maxPromoted: config.journalRarePromote ?? 4,
    yardMode: snapshot.yardMode,
  });
  const overflowReserve = overflowList.length > 0 ? 36 : 0;

  const ledgerAvailH = footerTop - ry - overflowReserve - 16;
  const rowH = Math.min(64, Math.floor(ledgerAvailH / Math.max(1, ledgerList.length)));
  const nameFont = rowH >= 52 ? '700 22px BWSansBold' : rowH >= 42 ? '700 20px BWSansBold' : '700 18px BWSansBold';
  const countFont = rowH >= 52 ? '700 23px BWMonoBold, BWSansBold' : rowH >= 42 ? '700 21px BWMonoBold, BWSansBold' : '700 19px BWMonoBold, BWSansBold';
  const rankFont = rowH >= 42 ? '700 16px BWMonoBold, BWSansBold' : '700 15px BWMonoBold, BWSansBold';
  const sparkH = rowH >= 52 ? 28 : rowH >= 42 ? 24 : 20;

  for (let i = 0; i < ledgerList.length; i++) {
    const sp = ledgerList[i];
    const color = getSpeciesColor(sp, i, palette);
    const y = ry + i * rowH;
    const midY = y + rowH / 2;

    if (i % 2 === 1) {
      ctx.fillStyle = palette.surfaceAlt;
      ctx.fillRect(rightX, y, rightW, rowH);
    }

    ctx.strokeStyle = palette.rule;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(rightX, y + rowH);
    ctx.lineTo(rightX + rightW, y + rowH);
    ctx.stroke();

    // Clean sequential rank numeral (lifers already have their badge next to the name)
    const rowBadge = getYardBadge(sp);
    ctx.font = rankFont;
    ctx.fillStyle = rowBadge?.strong ? palette.ink : palette.inkMuted;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(i + 1), rightX + 30, midY);

    // Name + optional badge (clean single-line, no scientific names in ledger)
    const nameX = rightX + 44;
    const badgeW = rowBadge ? (rowBadge.compact.length >= 7 ? 94 : 68) : 0;
    const nameMaxW = sparkX - nameX - badgeW - 20;
    const nameY = midY;

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = nameFont;
    ctx.fillStyle = palette.ink;
    const labelStr = truncateText(ctx, sp.commonName, sp.isBat ? nameMaxW - 24 : nameMaxW);
    ctx.fillText(labelStr, nameX, nameY);

    const nameTw = ctx.measureText(labelStr).width;

    if (rowBadge) {
      const rbs = getBadgeStyle(rowBadge, palette);
      drawPill(ctx, nameX + nameTw + 9, nameY - 10, rowBadge.compact, {
        font: '700 11px BWMonoBold, BWSansBold',
        bg: rbs.bg,
        fg: rbs.fg,
        border: rbs.border,
        height: 20,
        padX: 7,
        star: rbs.star,
      });
    } else if (sp.isBat) {
      drawBatIcon(ctx, nameX + nameTw + 14, nameY, 8.5, color);
    }

    // Inline 24h sparkline
    drawMiniSparkline(ctx, sparkX, midY - sparkH / 2, sparkW, sparkH, sp.bins, snapshot.solar, color, palette);

    // Total count
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.font = countFont;
    ctx.fillStyle = palette.ink;
    ctx.fillText(sp.count.toLocaleString('en-US'), rightX + rightW, midY);
  }

  // Subtle summary footer line if additional low-count species didn't fit
  if (overflowList.length > 0) {
    const moreY = ry + ledgerList.length * rowH + 22;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '400 15px BWSans';
    ctx.fillStyle = palette.inkMuted;
    const moreNames = overflowList.map((s) => `${s.commonName} (${s.count})`).join(' · ');
    const moreLine = `+${overflowList.length} more: ${moreNames}`;
    ctx.fillText(truncateText(ctx, moreLine, rightW), rightX + 6, moreY);
  }
  ctx.restore();

  return { canvas, ditherRegions };
}

module.exports = { renderJournalView };
