(() => {
  'use strict';

  const state = {
    profiles: [],
    currentProfileId: null,
    views: [],
    publicBaseUrl: window.location.origin,
    device: 'x',         // 'x' | 'og'
    savedDevice: 'x',
    renderMode: 'color', // 'color' | 'eink' | 'compare'
    layout: 'gallery',   // 'gallery' | 'spotlight'
    dirty: false,
    savedFingerprint: null,
    cacheBust: Date.now(),
    snapshot: null,
  };

  const els = {
    profileSelect: document.getElementById('profile-select'),
    inputName: document.getElementById('input-name'),
    inputStations: document.getElementById('input-stations'),
    inputView: document.getElementById('input-view'),
    inputPeriod: document.getElementById('input-period'),
    inputClassification: document.getElementById('input-classification'),
    inputYardMode: document.getElementById('input-yard-mode'),
    inputAnnualCast: document.getElementById('input-annual-cast'),
    inputTempUnit: document.getElementById('input-temp-unit'),
    inputMaxSpecies: document.getElementById('input-max-species'),
    maxSpeciesVal: document.getElementById('max-species-val'),
    inputMinConfidence: document.getElementById('input-min-confidence'),
    minConfidenceVal: document.getElementById('min-confidence-val'),
    inputMinProbability: document.getElementById('input-min-probability'),
    minProbabilityVal: document.getElementById('min-probability-val'),
    inputFeaturedMinDet: document.getElementById('input-featured-min-det'),
    featuredMinDetVal: document.getElementById('featured-min-det-val'),
    inputJournalPromote: document.getElementById('input-journal-promote'),
    journalPromoteVal: document.getElementById('journal-promote-val'),
    inputShowSensors: document.getElementById('input-show-sensors'),
    inputRefreshRate: document.getElementById('input-refresh-rate'),
    btnSave: document.getElementById('btn-save'),
    btnDelete: document.getElementById('btn-delete'),
    btnNewProfile: document.getElementById('btn-new-profile'),
    btnRefresh: document.getElementById('btn-refresh'),
    liveStatus: document.getElementById('live-status'),
    yardSummary: document.getElementById('yard-summary'),
    yardHighlights: document.getElementById('yard-highlights'),
    urlRedirect: document.getElementById('url-redirect'),
    urlAlias: document.getElementById('url-alias'),
    endpointsTitle: document.getElementById('endpoints-title'),
    aliasLabel: document.getElementById('alias-label'),
    endpointNote: document.getElementById('endpoint-note'),
    galleryContainer: document.getElementById('gallery-container'),
    spotlightContainer: document.getElementById('spotlight-container'),
    deviceToggle: document.getElementById('device-toggle'),
    modeToggle: document.getElementById('mode-toggle'),
    layoutToggle: document.getElementById('layout-toggle'),
    toast: document.getElementById('toast'),
  };

  let toastTimer = null;
  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 2400);
  }

  function setDirty(flag) {
    state.dirty = flag;
    els.btnSave.textContent = flag ? 'Save Profile' : 'Saved';
    els.btnSave.classList.toggle('dirty', flag);
    els.btnSave.disabled = !flag;
  }

  function getComparableConfigJson() {
    const cfg = getFormConfig();
    return JSON.stringify({
      id: cfg.id,
      name: cfg.name,
      device: cfg.device,
      stationIds: cfg.stationIds,
      view: cfg.view,
      periodHours: cfg.periodHours,
      classification: cfg.classification,
      yardMode: cfg.yardMode,
      annualCast: cfg.annualCast,
      tempUnit: cfg.tempUnit,
      maxSpecies: cfg.maxSpecies,
      minConfidence: cfg.minConfidence,
      minProbability: cfg.minProbability,
      featuredMinDetections: cfg.featuredMinDetections,
      journalRarePromote: cfg.journalRarePromote,
      showSensors: cfg.showSensors,
      refreshRateSec: cfg.refreshRateSec,
    });
  }

  function syncDirtyState() {
    if (state.savedFingerprint === null) {
      setDirty(true);
      return;
    }
    setDirty(getComparableConfigJson() !== state.savedFingerprint);
  }

  function getFormConfig() {
    return {
      id: state.currentProfileId || 'custom',
      name: els.inputName.value.trim() || 'BirdWeather',
      stationIds: els.inputStations.value
        .split(/[\s,]+/)
        .map((s) => {
          const m = s.match(/stations\/(\d+)/i);
          return m ? m[1] : s.replace(/^#/, '').trim();
        })
        .filter((s) => /^\d+$/.test(s)),
      device: state.device === 'og' ? 'og' : 'x',
      view: els.inputView.value,
      mode: state.renderMode === 'color' ? 'color' : 'eink',
      periodHours: Number(els.inputPeriod.value) || 24,
      classification: els.inputClassification.value,
      yardMode: els.inputYardMode.value,
      annualCast: els.inputAnnualCast.value,
      dialOrientation: 'noon_top',
      tempUnit: els.inputTempUnit.value,
      maxSpecies: Number(els.inputMaxSpecies.value) || 24,
      minConfidence: (Number(els.inputMinConfidence.value) || 50) / 100,
      minProbability: (Number(els.inputMinProbability.value) || 0) / 100,
      featuredMinDetections: Number(els.inputFeaturedMinDet.value) || 2,
      journalRarePromote: Number(els.inputJournalPromote.value ?? 4),
      showSensors: els.inputShowSensors.checked,
      refreshRateSec: Number(els.inputRefreshRate.value) || 900,
    };
  }

  function buildRenderUrl(viewId, mode, forceRefresh = false) {
    const cfg = getFormConfig();
    const qs = new URLSearchParams({
      stationIds: (cfg.stationIds.length ? cfg.stationIds : ['7795']).join(','),
      name: cfg.name,
      device: cfg.device,
      view: viewId,
      mode,
      periodHours: String(cfg.periodHours),
      maxSpecies: String(cfg.maxSpecies),
      minConfidence: String(cfg.minConfidence),
      minProbability: String(cfg.minProbability),
      featuredMinDetections: String(cfg.featuredMinDetections),
      journalRarePromote: String(cfg.journalRarePromote),
      classification: cfg.classification,
      yardMode: cfg.yardMode,
      annualCast: cfg.annualCast,
      dialOrientation: cfg.dialOrientation,
      tempUnit: cfg.tempUnit,
      showSensors: String(cfg.showSensors),
      _t: String(state.cacheBust),
    });
    if (forceRefresh) qs.set('refresh', '1');
    return `/api/render.png?${qs.toString()}`;
  }

  function updateEndpointUrls() {
    const id = encodeURIComponent(state.currentProfileId || 'delaveaga');
    const base = state.publicBaseUrl;
    const isOg = state.device === 'og';
    const viewId = els.inputView.value || 'journal';

    els.urlRedirect.textContent = `${base}/api/trmnl/redirect/${id}?device=${state.device}&view=${encodeURIComponent(viewId)}`;
    els.urlAlias.textContent = `${base}/api/render/${id}.png?mode=eink&device=${state.device}&view=${encodeURIComponent(viewId)}`;

    if (els.endpointsTitle) {
      els.endpointsTitle.textContent = isOg ? 'TRMNL OG Endpoints' : 'TRMNL X Endpoints';
    }
    if (els.aliasLabel) {
      els.aliasLabel.textContent = isOg
        ? 'Direct 800×480 2-Bit PNG (Alias)'
        : 'Direct 1872×1404 4-Bit PNG (Alias)';
    }
    if (els.endpointNote) {
      els.endpointNote.innerHTML = isOg
        ? 'TRMNL OG renders at native <strong>800×480</strong> (2-bit / 4-shade grayscale, &lt;90 KB). Use <strong>Copy OG URL</strong> on any chart card to add multiple views/stations to your TRMNL playlist.'
        : 'TRMNL X renders at native <strong>1872×1404</strong> (4-bit / 16-level grayscale). Use <strong>Copy X URL</strong> on any chart card—or switch to <strong>TRMNL OG</strong> above—to mix stations and views across devices.';
    }
  }

  function populateProfileSelect() {
    els.profileSelect.innerHTML = '';
    for (const p of state.profiles) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = `${p.name} (#${(p.stationIds || []).join(', #')})`;
      els.profileSelect.appendChild(opt);
    }
    if (state.currentProfileId) {
      els.profileSelect.value = state.currentProfileId;
    }
  }

  function loadProfileIntoForm(profile) {
    if (!profile) return;
    state.currentProfileId = profile.id;
    state.device = profile.device === 'og' ? 'og' : 'x';
    state.savedDevice = state.device;
    updateSegmentedUI(els.deviceToggle, 'device', state.device);
    els.profileSelect.value = profile.id;
    els.inputName.value = profile.name || profile.id;
    els.inputStations.value = (profile.stationIds || ['7795']).join(', ');
    els.inputView.value = profile.view || 'orbital';
    els.inputPeriod.value = String(profile.periodHours || 24);
    els.inputClassification.value = profile.classification || 'all';
    els.inputYardMode.value = profile.yardMode || 'highlight';
    els.inputAnnualCast.value = profile.annualCast || 'balanced';
    els.inputTempUnit.value = profile.tempUnit || 'F';
    els.inputMaxSpecies.value = String(profile.maxSpecies || 24);
    els.maxSpeciesVal.textContent = String(profile.maxSpecies || 24);
    const confPct = Math.round(((profile.minConfidence ?? 0.7) > 1 ? profile.minConfidence : (profile.minConfidence ?? 0.7) * 100));
    els.inputMinConfidence.value = String(Math.max(50, Math.min(95, confPct)));
    els.minConfidenceVal.textContent = `${els.inputMinConfidence.value}%`;
    const probPct = Math.round(((profile.minProbability ?? 0) > 1 ? profile.minProbability : (profile.minProbability ?? 0) * 100));
    els.inputMinProbability.value = String(Math.max(0, Math.min(95, probPct)));
    els.minProbabilityVal.textContent = `${els.inputMinProbability.value}%`;
    const featMin = Math.max(1, Math.min(20, Math.round(Number(profile.featuredMinDetections) || 2)));
    els.inputFeaturedMinDet.value = String(featMin);
    els.featuredMinDetVal.textContent = `${featMin}+`;
    const promoteMax = profile.journalRarePromote != null && Number.isFinite(Number(profile.journalRarePromote))
      ? Math.max(0, Math.min(10, Math.round(Number(profile.journalRarePromote))))
      : 4;
    els.inputJournalPromote.value = String(promoteMax);
    els.journalPromoteVal.textContent = String(promoteMax);
    els.inputShowSensors.checked = Boolean(profile.showSensors);
    els.inputRefreshRate.value = String(profile.refreshRateSec || 900);
    state.savedFingerprint = getComparableConfigJson();
    setDirty(false);
    updateEndpointUrls();
  }

  function formatCompactCount(n) {
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
    if (n >= 10_000) return `${Math.round(n / 1_000)}k`;
    return n.toLocaleString();
  }

  function renderYardPanel(snapshot) {
    if (!snapshot) return;
    const at = snapshot.allTime || {};
    const since = at.earliestDetectionAt
      ? new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric' }).format(new Date(at.earliestDetectionAt))
      : null;

    els.yardSummary.innerHTML =
      `<strong>${at.species || snapshot.totals.species} all-time yard species</strong>` +
      (at.detections ? ` · ${formatCompactCount(at.detections)} detections` : '') +
      (since ? `<br><small>Station history since ${since}</small>` : '') +
      (snapshot.lifeListConnected
        ? `<br><span class="status-pill live" style="margin-top:4px;">me-api</span><strong>${snapshot.lifeListCount}</strong> world life list species synced`
        : '');

    const highlights = snapshot.yardHighlights || [];
    if (snapshot.yardMode === 'off') {
      els.yardHighlights.classList.add('hidden');
      return;
    }

    els.yardHighlights.classList.remove('hidden');
    if (highlights.length === 0) {
      els.yardHighlights.innerHTML =
        '<div class="detected-lifers-title">Life &amp; Yard Watch</div>' +
        '<div style="font-size:12px;color:#4c5954;">All species heard in this window are regular visitors on your list.</div>';
      return;
    }

    const wl = snapshot.totals.worldLiferCount || 0;
    const yl = snapshot.totals.yardLiferCount || 0;
    const yr = snapshot.totals.yardRareCount || 0;
    const unc = snapshot.totals.uncommonCount || 0;
    const summaryParts = [];
    if (wl) summaryParts.push(`${wl} Lifer${wl === 1 ? '' : 's'}`);
    if (yl) summaryParts.push(`${yl} Yard 1st`);
    if (yr) summaryParts.push(`${yr} Rare`);
    if (unc) summaryParts.push(`${unc} Uncommon`);

    els.yardHighlights.innerHTML = `<div class="detected-lifers-title">★ ${summaryParts.join(' · ')}</div>`;
    for (const sp of highlights.slice(0, 7)) {
      const row = document.createElement('div');
      row.className = 'lifer-row';
      const tagClass = sp.yardTier >= 2 ? 'strong' : 'rare';
      const tagText = sp.isWorldLifer
        ? 'LIFER'
        : sp.isYardLifer
          ? 'YARD 1ST'
          : sp.isProbRare || sp.isYardRare
            ? 'RARE'
            : sp.isFirstIn30d
              ? '1ST IN 30D'
              : 'UNCOMMON';
      const probTxt = sp.weekProbability != null ? `${Math.round(sp.weekProbability * 100)}% prob` : null;
      const sub = sp.isWorldLifer
        ? `${sp.count}× heard · not on your life list!`
        : sp.isYardLifer
          ? `${sp.count}× heard · first time ever in yard!`
          : [ `${sp.count}× heard`, probTxt, sp.allTimeCount != null ? `${sp.allTimeCount.toLocaleString()} total` : null ]
              .filter(Boolean)
              .join(' · ');
      row.innerHTML = `
        <div>
          <strong>${sp.commonName}</strong>
          <small>${sub}</small>
        </div>
        <span class="tier-tag ${tagClass}">${tagText}</span>
      `;
      els.yardHighlights.appendChild(row);
    }
  }

  async function fetchSnapshotMeta(forceRefresh = false) {
    const cfg = getFormConfig();
    const qs = new URLSearchParams({
      stationIds: (cfg.stationIds.length ? cfg.stationIds : ['7795']).join(','),
      periodHours: String(cfg.periodHours),
      classification: cfg.classification,
      minConfidence: String(cfg.minConfidence),
      minProbability: String(cfg.minProbability),
      featuredMinDetections: String(cfg.featuredMinDetections),
      yardMode: cfg.yardMode,
    });
    if (forceRefresh) qs.set('refresh', '1');

    els.liveStatus.textContent = 'Fetching live BirdWeather data…';
    try {
      const res = await fetch(`/api/snapshot?${qs.toString()}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Snapshot failed');
      state.snapshot = data.snapshot;
      renderYardPanel(data.snapshot);
      const s = data.snapshot;
      const online = s.primaryStation?.isOnline;
      const pill = `<span class="status-pill ${online ? 'live' : 'offline'}">${online ? 'Live' : 'Offline'}</span>`;
      let envLine = '';
      if (s.sensors) {
        const temp = cfg.tempUnit === 'C'
          ? `${s.sensors.tempC?.toFixed(1)}°C`
          : `${Math.round(s.sensors.tempF)}°F`;
        envLine = `<br>PUC: ${temp} · ${Math.round(s.sensors.humidity ?? 0)}% RH · ${s.sensors.soundDb?.toFixed(1) ?? '--'} dB`;
      }
      els.liveStatus.innerHTML =
        `${pill}<strong>${s.title}</strong><br>` +
        `<strong>${s.totals.detections.toLocaleString()}</strong> detections · <strong>${s.totals.species}</strong> species · Peak ${s.totals.peakHourLabel}` +
        envLine;
    } catch (err) {
      els.liveStatus.innerHTML = `<span class="status-pill offline">Error</span> ${err.message}`;
    }
  }

  function createViewCard(viewMeta, isSpotlight = false) {
    const activeView = els.inputView.value;
    const isSelected = activeView === viewMeta.id;
    const isOg = state.device === 'og';
    const dimLabel = isOg ? '800×480' : '1872×1404';
    const deviceLabel = isOg ? 'TRMNL OG' : 'TRMNL X';
    const einkSpec = isOg ? '2-bit Grayscale PNG (4 shades)' : '4-bit Grayscale PNG (16 shades)';
    const card = document.createElement('article');
    card.className = `view-card${isSelected ? ' selected' : ''}`;

    const head = document.createElement('div');
    head.className = 'view-card-head';
    head.innerHTML = `
      <div>
        <h3>${viewMeta.name}</h3>
        <p>${viewMeta.description}</p>
      </div>
      <div class="view-card-actions">
        <button type="button" class="btn-mini active-pick" data-action="copy-redirect" title="Copy TRMNL Cloud Redirect plugin URL for this station, device, and chart">
          Copy ${isOg ? 'OG' : 'X'} URL
        </button>
        <button type="button" class="btn-mini" data-action="pick" title="Set as this profile's default chart">
          ${isSelected ? '✓ Default' : 'Set Default'}
        </button>
        ${!isSpotlight ? '<button type="button" class="btn-mini" data-action="zoom">Spotlight</button>' : ''}
        <a class="btn-mini" target="_blank" rel="noopener" href="${buildRenderUrl(viewMeta.id, state.renderMode === 'color' ? 'color' : 'eink')}">${dimLabel} ↗</a>
      </div>
    `;
    card.appendChild(head);

    if (state.renderMode === 'compare') {
      const pair = document.createElement('div');
      pair.className = `compare-pair${isOg ? ' device-og' : ''}`;
      const colorUrl = buildRenderUrl(viewMeta.id, 'color');
      const einkUrl = buildRenderUrl(viewMeta.id, 'eink');
      pair.innerHTML = `
        <div class="compare-col">
          <span>Web Color</span>
          <img src="${colorUrl}" alt="${viewMeta.name} (Web Color)" class="loading">
        </div>
        <div class="compare-col">
          <span>${deviceLabel} · ${isOg ? '4-Shade' : '16-Shade'} E-Ink</span>
          <img src="${einkUrl}" alt="${viewMeta.name} (${deviceLabel} E-Ink)" class="loading">
        </div>
      `;
      pair.querySelectorAll('img').forEach((img) => {
        img.addEventListener('load', () => img.classList.remove('loading'));
        img.addEventListener('click', () => {
          if (!isSpotlight) openSpotlight(viewMeta.id);
        });
      });
      card.appendChild(pair);
    } else {
      const frame = document.createElement('div');
      frame.className = `preview-frame${state.renderMode === 'eink' ? ' eink-bezel' : ''}${isOg ? ' device-og' : ''}`;
      const img = document.createElement('img');
      img.className = 'loading';
      img.alt = viewMeta.name;
      img.src = buildRenderUrl(viewMeta.id, state.renderMode);
      img.addEventListener('load', () => img.classList.remove('loading'));
      frame.addEventListener('click', () => {
        if (!isSpotlight) openSpotlight(viewMeta.id);
      });
      frame.appendChild(img);
      card.appendChild(frame);
    }

    const foot = document.createElement('div');
    foot.className = 'view-card-foot';
    foot.innerHTML = `
      <span>${isOg ? '800 × 480 (5:3 TRMNL OG)' : '1872 × 1404 (4:3 TRMNL X)'}</span>
      <span>${state.renderMode === 'eink' ? einkSpec : state.renderMode === 'compare' ? `Color vs ${isOg ? '2-bit' : '4-bit'} E-Ink` : 'Web Color Preview'}</span>
    `;
    card.appendChild(foot);

    head.querySelector('[data-action="copy-redirect"]').addEventListener('click', async () => {
      const id = encodeURIComponent(state.currentProfileId || 'delaveaga');
      const url = `${state.publicBaseUrl}/api/trmnl/redirect/${id}?device=${state.device}&view=${encodeURIComponent(viewMeta.id)}`;
      try {
        await navigator.clipboard.writeText(url);
        const profileName = els.inputName.value.trim() || state.currentProfileId || 'profile';
        const suffix = state.dirty ? ' (remember to Save Profile for unsaved edits)' : '';
        showToast(`Copied ${deviceLabel} Redirect URL: ${profileName} · ${viewMeta.shortName}${suffix}`);
      } catch {
        window.prompt(`Copy ${deviceLabel} Redirect URL:`, url);
      }
    });

    head.querySelector('[data-action="pick"]').addEventListener('click', () => {
      els.inputView.value = viewMeta.id;
      syncDirtyState();
      updateEndpointUrls();
      renderStage();
      showToast(`Set "${viewMeta.shortName}" as default — click Save Profile to store`);
    });

    const zoomBtn = head.querySelector('[data-action="zoom"]');
    if (zoomBtn) {
      zoomBtn.addEventListener('click', () => openSpotlight(viewMeta.id));
    }

    return card;
  }

  function openSpotlight(viewId) {
    els.inputView.value = viewId;
    state.layout = 'spotlight';
    updateSegmentedUI(els.layoutToggle, 'layout', 'spotlight');
    syncDirtyState();
    updateEndpointUrls();
    renderStage();
  }

  function renderStage() {
    if (state.layout === 'gallery') {
      els.galleryContainer.classList.remove('hidden');
      els.spotlightContainer.classList.add('hidden');
      els.galleryContainer.innerHTML = '';
      for (const v of state.views) {
        els.galleryContainer.appendChild(createViewCard(v, false));
      }
    } else {
      els.galleryContainer.classList.add('hidden');
      els.spotlightContainer.classList.remove('hidden');
      els.spotlightContainer.innerHTML = '';

      const tabs = document.createElement('div');
      tabs.className = 'spotlight-tabs';
      for (const v of state.views) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = v.name;
        if (v.id === els.inputView.value) b.classList.add('active');
        b.addEventListener('click', () => {
          els.inputView.value = v.id;
          syncDirtyState();
          updateEndpointUrls();
          renderStage();
        });
        tabs.appendChild(b);
      }
      els.spotlightContainer.appendChild(tabs);

      const activeMeta = state.views.find((v) => v.id === els.inputView.value) || state.views[0];
      if (activeMeta) {
        els.spotlightContainer.appendChild(createViewCard(activeMeta, true));
      }
    }
  }

  function updateSegmentedUI(container, attr, value) {
    container.querySelectorAll('button').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset[attr] === value);
    });
  }

  let debounceTimer = null;
  function scheduleRefresh(refetchSnapshot = false) {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(async () => {
      state.cacheBust = Date.now();
      if (refetchSnapshot) await fetchSnapshotMeta(false);
      renderStage();
    }, 260);
  }

  function wireEvents() {
    els.deviceToggle.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-device]');
      if (!btn) return;
      const next = btn.dataset.device === 'og' ? 'og' : 'x';
      if (next === state.device) return;
      state.device = next;
      updateSegmentedUI(els.deviceToggle, 'device', state.device);
      syncDirtyState();
      updateEndpointUrls();
      state.cacheBust = Date.now();
      renderStage();
    });

    els.modeToggle.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-mode]');
      if (!btn) return;
      state.renderMode = btn.dataset.mode;
      updateSegmentedUI(els.modeToggle, 'mode', state.renderMode);
      renderStage();
    });

    els.layoutToggle.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-layout]');
      if (!btn) return;
      state.layout = btn.dataset.layout;
      updateSegmentedUI(els.layoutToggle, 'layout', state.layout);
      renderStage();
    });

    els.profileSelect.addEventListener('change', async () => {
      const p = state.profiles.find((x) => x.id === els.profileSelect.value);
      if (!p) return;
      loadProfileIntoForm(p);
      state.cacheBust = Date.now();
      await fetchSnapshotMeta(false);
      renderStage();
    });

    const dataInputs = [
      els.inputStations,
      els.inputPeriod,
      els.inputClassification,
      els.inputYardMode,
    ];
    dataInputs.forEach((el) => {
      el.addEventListener('change', () => {
        syncDirtyState();
        scheduleRefresh(true);
      });
    });

    els.inputStations.addEventListener('input', syncDirtyState);
    els.inputName.addEventListener('input', syncDirtyState);

    const styleInputs = [
      els.inputName,
      els.inputView,
      els.inputAnnualCast,
      els.inputTempUnit,
      els.inputShowSensors,
      els.inputRefreshRate,
    ];
    styleInputs.forEach((el) => {
      el.addEventListener('change', () => {
        syncDirtyState();
        updateEndpointUrls();
        scheduleRefresh(false);
      });
    });

    els.inputMaxSpecies.addEventListener('input', () => {
      els.maxSpeciesVal.textContent = els.inputMaxSpecies.value;
      syncDirtyState();
      scheduleRefresh(false);
    });

    els.inputMinConfidence.addEventListener('input', () => {
      els.minConfidenceVal.textContent = `${els.inputMinConfidence.value}%`;
      syncDirtyState();
      scheduleRefresh(true);
    });

    els.inputMinProbability.addEventListener('input', () => {
      els.minProbabilityVal.textContent = `${els.inputMinProbability.value}%`;
      syncDirtyState();
      scheduleRefresh(true);
    });

    els.inputFeaturedMinDet.addEventListener('input', () => {
      els.featuredMinDetVal.textContent = `${els.inputFeaturedMinDet.value}+`;
      syncDirtyState();
      scheduleRefresh(true);
    });

    els.inputJournalPromote.addEventListener('input', () => {
      els.journalPromoteVal.textContent = els.inputJournalPromote.value;
      syncDirtyState();
      scheduleRefresh(false);
    });

    els.btnRefresh.addEventListener('click', async () => {
      state.cacheBust = Date.now();
      await fetchSnapshotMeta(true);
      renderStage();
      showToast('Refreshed live data from BirdWeather');
    });

    els.btnNewProfile.addEventListener('click', () => {
      const slug = window.prompt('New profile ID (e.g., camp-corvid or bat-night):');
      if (!slug) return;
      const clean = slug.toLowerCase().replace(/[^a-z0-9-_]+/g, '-').replace(/^-+|-+$/g, '');
      if (!clean) return;
      state.currentProfileId = clean;
      els.inputName.value = slug.trim();
      state.savedFingerprint = null;
      setDirty(true);
      updateEndpointUrls();
      showToast(`Editing new profile "${clean}" — click Save Profile to store`);
    });

    els.btnSave.addEventListener('click', async () => {
      const cfg = getFormConfig();
      const id = state.currentProfileId || 'delaveaga';
      try {
        const res = await fetch(`/api/profiles/${encodeURIComponent(id)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(cfg),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Save failed');

        const idx = state.profiles.findIndex((p) => p.id === data.profile.id);
        if (idx >= 0) state.profiles[idx] = data.profile;
        else state.profiles.push(data.profile);

        populateProfileSelect();
        loadProfileIntoForm(data.profile);
        showToast(`Saved profile "${data.profile.name}"`);
      } catch (err) {
        showToast(`Save error: ${err.message}`);
      }
    });

    els.btnDelete.addEventListener('click', async () => {
      if (state.profiles.length <= 1) {
        showToast('Keep at least one profile.');
        return;
      }
      const id = state.currentProfileId;
      if (!id || !window.confirm(`Delete profile "${id}"?`)) return;
      const res = await fetch(`/api/profiles/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (res.ok) {
        state.profiles = state.profiles.filter((p) => p.id !== id);
        populateProfileSelect();
        loadProfileIntoForm(state.profiles[0]);
        await fetchSnapshotMeta(false);
        renderStage();
        showToast(`Deleted "${id}"`);
      }
    });

    document.querySelectorAll('.btn-copy').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const target = document.getElementById(btn.dataset.copy);
        if (!target) return;
        try {
          await navigator.clipboard.writeText(target.textContent);
          showToast('Copied URL to clipboard');
        } catch {
          showToast('Copy failed — select and copy manually');
        }
      });
    });
  }

  async function init() {
    wireEvents();
    const [infoRes, profRes] = await Promise.all([
      fetch('/api/config-info'),
      fetch('/api/profiles'),
    ]);
    const info = await infoRes.json();
    const profData = await profRes.json();

    state.publicBaseUrl = info.publicBaseUrl || window.location.origin;
    state.views = info.views || [];
    state.profiles = profData.profiles || [];

    populateProfileSelect();
    if (state.profiles.length) {
      loadProfileIntoForm(state.profiles[0]);
    }
    await fetchSnapshotMeta(false);
    renderStage();
  }

  init();
})();
