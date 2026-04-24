const dropZone = document.getElementById('dropZone');
const placeholder = document.getElementById('placeholder');
const preview = document.getElementById('preview');
const btnAnalyze = document.getElementById('btnAnalyze');
const btnClear = document.getElementById('btnClear');
const statusEl = document.getElementById('status');
const resultBlock = document.getElementById('resultBlock');
const mainCountry = document.getElementById('mainCountry');
const mainCity = document.getElementById('mainCity');
const mainExplain = document.getElementById('mainExplain');
const mainConfidence = document.getElementById('mainConfidence');
const alternativesList = document.getElementById('alternativesList');
const btnNone = document.getElementById('btnNone');
const feedbackPanel = document.getElementById('feedbackPanel');
const feedbackText = document.getElementById('feedbackText');
const btnRefine = document.getElementById('btnRefine');
const btnValidateMain = document.getElementById('btnValidateMain');
const mapModal = document.getElementById('mapModal');
const mapModalBackdrop = document.getElementById('mapModalBackdrop');
const mapModalClose = document.getElementById('mapModalClose');
const mapModalStatus = document.getElementById('mapModalStatus');
const mapModalTitle = document.getElementById('mapModalTitle');
const mapContainer = document.getElementById('mapContainer');

/** @type {{ base64: string, mime: string } | null} */
let currentImage = null;
/** @type {object | null} */
let lastResult = null;
/** Après une validation enregistrée pour ce résultat, on désactive les boutons « Valider ». */
let validationLocked = false;

function showStatus(message, type = '') {
  statusEl.textContent = message;
  statusEl.classList.remove('hidden', 'error', 'loading');
  if (type) statusEl.classList.add(type);
  statusEl.classList.remove('hidden');
}

function hideStatus() {
  statusEl.classList.add('hidden');
}

function resetResults() {
  closeMapModal();
  resultBlock.classList.add('hidden');
  feedbackPanel.classList.add('hidden');
  feedbackText.value = '';
  lastResult = null;
  alternativesList.innerHTML = '';
}

function setImageFromBlob(blob) {
  const mime = blob.type || 'image/png';
  const reader = new FileReader();
  reader.onload = () => {
    const dataUrl = reader.result;
    if (typeof dataUrl !== 'string') return;
    const comma = dataUrl.indexOf(',');
    const base64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
    currentImage = { base64, mime };
    preview.src = dataUrl;
    preview.classList.remove('hidden');
    placeholder.classList.add('hidden');
    btnAnalyze.disabled = false;
    resetResults();
    hideStatus();
  };
  reader.readAsDataURL(blob);
}

function parseClipboardImage(items) {
  if (!items) return null;
  for (const item of items) {
    if (item.type.startsWith('image/')) return item.getAsFile();
  }
  return null;
}

dropZone.addEventListener('paste', (e) => {
  e.preventDefault();
  const file = parseClipboardImage(e.clipboardData?.items);
  if (file) setImageFromBlob(file);
  else showStatus('Aucune image dans le presse-papiers. Copiez une capture puis réessayez.', 'error');
});

dropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropZone.classList.add('dragover');
});

dropZone.addEventListener('dragleave', () => {
  dropZone.classList.remove('dragover');
});

dropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropZone.classList.remove('dragover');
  const f = e.dataTransfer?.files?.[0];
  if (f && f.type.startsWith('image/')) setImageFromBlob(f);
  else showStatus('Déposez un fichier image (PNG, JPEG, etc.).', 'error');
});

dropZone.addEventListener('click', () => dropZone.focus());

function setValidationButtonsDisabled(disabled) {
  if (btnValidateMain) btnValidateMain.disabled = disabled;
  alternativesList.querySelectorAll('.validate-alt').forEach((b) => {
    b.disabled = disabled;
  });
}

async function persistValidation(pays, ville, detail) {
  if (!window.geoApi?.saveValidation) {
    showStatus('Enregistrement indisponible. Relancez l’application (preload).', 'error');
    return false;
  }
  try {
    await window.geoApi.saveValidation({
      pays,
      ville,
      detail,
    });
    showStatus(
      'Lieu enregistré. Les prochaines analyses incluront ces indices dans le contexte du modèle.',
      ''
    );
    return true;
  } catch (err) {
    showStatus(err.message || String(err), 'error');
    return false;
  }
}

btnValidateMain.addEventListener('click', async () => {
  if (!lastResult || validationLocked) return;
  const pays = lastResult.pays || '';
  const ville = lastResult.ville || '';
  const detail = lastResult.explication_courte || '';
  btnValidateMain.disabled = true;
  const ok = await persistValidation(pays, ville, detail);
  if (ok) {
    validationLocked = true;
    setValidationButtonsDisabled(true);
  } else {
    btnValidateMain.disabled = false;
  }
});

function renderResult(data) {
  lastResult = data;
  validationLocked = false;
  mainCountry.textContent = data.pays || '—';
  mainCity.textContent = data.ville || '—';
  mainExplain.textContent = data.explication_courte || '';
  mainConfidence.textContent = data.confiance || '—';
  if (btnValidateMain) btnValidateMain.disabled = false;

  alternativesList.innerHTML = '';
  const alts = Array.isArray(data.alternatives) ? data.alternatives : [];
  alts.slice(0, 3).forEach((alt, index) => {
    const li = document.createElement('li');
    li.className = 'alt-row';
    const span = document.createElement('span');
    span.className = 'alt-label';
    const p = alt.pays || '—';
    const v = alt.ville || '—';
    span.textContent = `${p} · ${v}`;
    const mapBtn = document.createElement('button');
    mapBtn.type = 'button';
    mapBtn.className = 'map-launch-alt';
    mapBtn.textContent = '🗺';
    mapBtn.title = 'Survolez pour ouvrir la carte (clic aussi)';
    mapBtn.setAttribute('aria-label', 'Voir sur la carte');
    bindMapLaunch(mapBtn, () => p, () => v);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn validate-alt';
    btn.textContent = 'Valider';
    btn.addEventListener('click', async () => {
      if (validationLocked) return;
      btn.disabled = true;
      const note = `Alternative choisie par l'utilisateur (au lieu de l'estimation principale "${data.pays || ''} · ${data.ville || ''}").`;
      const ok = await persistValidation(p, v, note);
      if (ok) {
        validationLocked = true;
        setValidationButtonsDisabled(true);
      } else {
        btn.disabled = false;
      }
    });
    li.appendChild(span);
    li.appendChild(mapBtn);
    li.appendChild(btn);
    alternativesList.appendChild(li);
  });
  if (alts.length === 0) {
    const li = document.createElement('li');
    li.textContent = 'Aucune alternative renvoyée.';
    alternativesList.appendChild(li);
  }

  resultBlock.classList.remove('hidden');
  feedbackPanel.classList.add('hidden');
  feedbackText.value = '';
}

btnAnalyze.addEventListener('click', async () => {
  if (!currentImage) {
    showStatus('Collez ou déposez d’abord une image.', 'error');
    return;
  }
  if (!window.geoApi) {
    showStatus(
      'Pont Electron indisponible (preload). Relancez l’app depuis le dossier du projet : npm start',
      'error'
    );
    return;
  }
  btnAnalyze.disabled = true;
  showStatus('Analyse en cours…', 'loading');
  try {
    const data = await window.geoApi.analyzeImage({
      imageBase64: currentImage.base64,
      mimeType: currentImage.mime,
    });
    renderResult(data);
    hideStatus();
  } catch (err) {
    showStatus(err.message || String(err), 'error');
  } finally {
    btnAnalyze.disabled = false;
  }
});

btnClear.addEventListener('click', () => {
  currentImage = null;
  preview.src = '';
  preview.classList.add('hidden');
  placeholder.classList.remove('hidden');
  btnAnalyze.disabled = true;
  resetResults();
  hideStatus();
});

btnNone.addEventListener('click', () => {
  feedbackPanel.classList.toggle('hidden');
  if (!feedbackPanel.classList.contains('hidden')) feedbackText.focus();
});

btnRefine.addEventListener('click', async () => {
  if (!lastResult) return;
  if (!currentImage || !window.geoApi) {
    showStatus('Image ou pont Electron manquant.', 'error');
    return;
  }
  const hint = feedbackText.value.trim();
  if (!hint) {
    showStatus('Écrivez au moins une précision avant de réanalyser.', 'error');
    return;
  }
  btnRefine.disabled = true;
  showStatus('Nouvelle analyse avec votre contexte…', 'loading');
  try {
    const data = await window.geoApi.analyzeImage({
      imageBase64: currentImage.base64,
      mimeType: currentImage.mime,
      userFeedback: hint,
      previousResult: lastResult,
    });
    renderResult(data);
    hideStatus();
  } catch (err) {
    showStatus(err.message || String(err), 'error');
  } finally {
    btnRefine.disabled = false;
  }
});

/** Carte Leaflet + OSM (tuiles) + géocodage Nominatim (IPC). */
let leafletMap = null;
let mapModalSeq = 0;
const MAP_HOVER_MS = 400;

function destroyLeafletMap() {
  if (leafletMap) {
    leafletMap.remove();
    leafletMap = null;
  }
}

function closeMapModal() {
  if (!mapModal) return;
  mapModalSeq++;
  mapModal.classList.add('hidden');
  destroyLeafletMap();
}

function redPinIcon() {
  return L.divIcon({
    className: 'geo-red-pin-outer',
    html: '<div class="geo-red-pin"></div>',
    iconSize: [28, 32],
    iconAnchor: [14, 30],
  });
}

async function openMapModal(pays, ville) {
  if (typeof L === 'undefined') {
    showStatus('Carte indisponible (Leaflet non chargé).', 'error');
    return;
  }
  if (!mapModal || !mapContainer || !mapModalTitle || !mapModalStatus) return;

  const p = String(pays || '').trim() || '—';
  const v = String(ville || '').trim() || '—';
  if (p === '—' && v === '—') return;

  const mySeq = ++mapModalSeq;
  mapModal.classList.remove('hidden');
  mapModalTitle.textContent = `Carte — ${v}, ${p}`;
  mapModalStatus.textContent = 'Recherche du lieu…';
  destroyLeafletMap();
  mapContainer.replaceChildren();

  try {
    if (!window.geoApi?.geocodePlace) {
      throw new Error('Géocodage indisponible (preload).');
    }
    const geo = await window.geoApi.geocodePlace({ pays: p, ville: v });
    if (mySeq !== mapModalSeq) return;
    if (!geo) {
      mapModalStatus.textContent =
        'Aucun résultat pour ce lieu. Essayez une autre estimation ou précisez via « Aucune des trois ».';
      return;
    }
    mapModalStatus.textContent = geo.label;
    requestAnimationFrame(() => {
      if (mySeq !== mapModalSeq) return;
      leafletMap = L.map(mapContainer, { zoomControl: true }).setView([geo.lat, geo.lon], 13);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        maxZoom: 19,
      }).addTo(leafletMap);
      L.marker([geo.lat, geo.lon], { icon: redPinIcon() }).addTo(leafletMap);
      leafletMap.invalidateSize();
      setTimeout(() => leafletMap?.invalidateSize(), 200);
    });
  } catch (err) {
    if (mySeq !== mapModalSeq) return;
    mapModalStatus.textContent = err.message || String(err);
  }
}

function bindMapLaunch(btn, getPays, getVille) {
  if (!btn) return;
  let hoverTimer = null;
  const clearHover = () => {
    if (hoverTimer) {
      window.clearTimeout(hoverTimer);
      hoverTimer = null;
    }
  };
  const run = () => openMapModal(getPays(), getVille());
  btn.addEventListener('mouseenter', () => {
    clearHover();
    hoverTimer = window.setTimeout(() => {
      hoverTimer = null;
      run();
    }, MAP_HOVER_MS);
  });
  btn.addEventListener('mouseleave', clearHover);
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    clearHover();
    run();
  });
}

bindMapLaunch(document.getElementById('btnMapMain'), () => lastResult?.pays || '', () => lastResult?.ville || '');

if (mapModalBackdrop) mapModalBackdrop.addEventListener('click', closeMapModal);
if (mapModalClose) mapModalClose.addEventListener('click', closeMapModal);

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && mapModal && !mapModal.classList.contains('hidden')) closeMapModal();
});
