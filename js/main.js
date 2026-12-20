import { SAMPLE_SITES } from './config/services.js';
import { queryHeritageLayers } from './services/arcgisClient.js';
import { geocodeQuery } from './services/geocoder.js';
import { evaluateConstraints } from './analysis/spatialEngine.js';
import { MapController } from './map/mapController.js';
import { ResultsView } from './ui/resultsView.js';
import { downloadMarkdown, downloadPDF, downloadGeoJSON } from './ui/exporter.js';

const state = {
  siteFeature: null,
  bufferMeters: 500,
  results: null,
  dataCentreMeta: null,
};

let resultsView = null;

const map = new MapController('map', {
  onSiteChanged: async (feature) => {
    state.siteFeature = feature;
    await runScreening();
  },
  onAssetClicked: (feature) => {
    resultsView?.showTerrainProfile(state.siteFeature, feature);
  },
});

resultsView = new ResultsView('results-container', {
  onSelectAsset: (feature) => map.focusAsset(feature),
  onFilterCategory: (category) => map.syncPillFilter(category),
  onExportMarkdown: () => downloadMarkdown(state),
  onExportPDF: () => downloadPDF(state, map.captureSnapshot()),
  onExportGeoJSON: () => downloadGeoJSON(state),
});

async function runScreening() {
  if (!state.siteFeature) return;
  resultsView.setLoading(true);

  const { buffered, features, herCoverage, errors } = await queryHeritageLayers(
    state.siteFeature,
    state.bufferMeters
  );
  const analysis = evaluateConstraints(state.siteFeature, features, state.bufferMeters);

  state.results = { ...analysis, herCoverage, errors };
  map.renderResults(buffered, analysis.assets);
  resultsView.render(state);
}

// ---------------------------------------------------------------------------
// First-Use Open Data Disclaimer Modal & Intro.js Guided Tour
// ---------------------------------------------------------------------------
const WELCOME_STORAGE_KEY = 'hcs_welcome_seen_v1';

function startIntroTour() {
  if (typeof window.introJs !== 'function') return;

  const isCompact = window.innerWidth < 768;

  const candidateSteps = [
    {
      element: '#search-form',
      title: '1. Search Any UK Site',
      intro:
        'Enter a UK postcode, town name, or WGS84 coordinates to jump straight to a site and run an automated heritage constraints screen.',
      position: 'bottom',
    },
    {
      element: '#buffer-select',
      title: '2. Adjust Screening Radius',
      intro:
        'Change the search buffer from 250 m up to 2,000 m to evaluate nearby designated heritage assets and setting impacts.',
      position: 'bottom',
    },
    {
      element: '#draw-btn',
      title: '3. Define a Red-Line Boundary',
      intro:
        'Sketch your own red-line site polygon directly on the map or upload a GeoJSON boundary for accurate area and intersection checks.',
      position: 'bottom',
    },
    {
      element: '#sample-select',
      title: '4. Explore Sample Heritage Sites',
      intro:
        'Jump straight to pre-loaded case studies—such as Berkhamsted Castle, Stonehenge, Bath Spa Core, or Housesteads Fort—to see complex designations in action.',
      position: 'bottom',
    },
    {
      title: '5. Interactive Map & Asset Inspection',
      intro:
        'Click anywhere on the map to drop a site pin, or click any colored polygon or marker to inspect its designation record and generate a sightline height profile.',
    },
    {
      element: '.maplibregl-ctrl-bottom-right',
      title: '6. Toggle Map Key & Layers',
      intro:
        'Open the Map Key to toggle individual Historic England layers, Listed Building grades (I, II*, II), and ADS grey literature on or off.',
      position: 'top',
    },
    {
      element: '#results-pane',
      title: '7. Height Charts, Summary & Exports',
      intro:
        'Selecting an asset opens its terrain elevation & sightline height chart alongside designation details—and you can export the full brief as PDF, Markdown, or GeoJSON.',
      position: isCompact ? 'top' : 'left',
    },
  ];

  // Keep floating steps (no element) plus steps whose target elements are visible
  const visibleSteps = candidateSteps.filter((step) => {
    if (!step.element) return true;
    const el = document.querySelector(step.element);
    return el && el.offsetParent !== null;
  });

  const activateFirstResultCard = () => {
    const firstCard = document.querySelector('#results-container [data-idx="0"]');
    if (firstCard) {
      firstCard.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      firstCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return true;
    }

    const firstAsset = state.results?.assets?.[0];
    if (firstAsset && state.siteFeature) {
      map.focusAsset(firstAsset);
      resultsView?.showTerrainProfile(state.siteFeature, firstAsset);
      return true;
    }
    return false;
  };

  const tour = window.introJs().setOptions({
    steps: visibleSteps,
    showProgress: true,
    showBullets: false,
    scrollToElement: false,
    exitOnOverlayClick: true,
    nextLabel: 'Next →',
    prevLabel: '← Back',
    doneLabel: 'Finish',
  });

  tour.onafterchange(function (targetElement) {
    if (targetElement?.id !== 'results-pane') return;

    if (!activateFirstResultCard()) {
      setTimeout(activateFirstResultCard, 400);
    }
  });

  tour.start();
}

function initFirstUseModal() {
  const overlay = document.getElementById('welcome-modal-overlay');
  const tourBtn = document.getElementById('welcome-tour-btn');
  const skipBtn = document.getElementById('welcome-skip-btn');

  if (!overlay) return;

  const closeWelcome = (launchTour = false) => {
    overlay.classList.add('hidden');
    try {
      localStorage.setItem(WELCOME_STORAGE_KEY, '1');
    } catch {
      // Ignore storage restrictions in private browsing
    }
    if (launchTour) {
      requestAnimationFrame(() => startIntroTour());
    }
  };

  tourBtn?.addEventListener('click', () => closeWelcome(true));
  skipBtn?.addEventListener('click', () => closeWelcome(false));

  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeWelcome(false);
  });

  let hasSeen = false;
  try {
    hasSeen = localStorage.getItem(WELCOME_STORAGE_KEY) === '1';
  } catch {
    hasSeen = false;
  }

  if (!hasSeen) {
    overlay.classList.remove('hidden');
    tourBtn?.focus();
  }
}

document.getElementById('tour-btn')?.addEventListener('click', () => {
  startIntroTour();
});

// ---------------------------------------------------------------------------
// Centered Screen Feedback Overlay (Search & GeoJSON Errors)
// ---------------------------------------------------------------------------
const searchForm = document.getElementById('search-form');
const searchInput = document.getElementById('search-input');
let dismissTimer = null;

function getOrCreateFeedbackModal() {
  let overlay = document.getElementById('search-feedback-overlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'search-feedback-overlay';
    overlay.setAttribute('role', 'alertdialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'search-feedback-title');
    overlay.className =
      'hidden fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 backdrop-blur-2xs p-4';

    overlay.innerHTML = `
      <div class="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 shadow-2xl space-y-3 text-slate-900">
        <div class="flex items-start gap-3">
          <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-rose-100 text-rose-600 font-bold text-sm">
            !
          </div>
          <div class="space-y-1 min-w-0 flex-1">
            <h3 id="search-feedback-title" class="text-sm font-semibold text-slate-900">
              Location Not Found
            </h3>
            <p id="search-feedback-text" class="text-xs leading-relaxed text-slate-600"></p>
          </div>
        </div>
        <div class="flex justify-end pt-1">
          <button
            type="button"
            id="search-feedback-close"
            class="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-400"
          >
            Try Again
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);
  }

  if (!overlay.dataset.backdropBound) {
    overlay.dataset.backdropBound = 'true';
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) clearSearchError();
    });
  }

  return overlay;
}

function showSearchError(message, title = 'Location Not Found') {
  clearTimeout(dismissTimer);

  const overlay = getOrCreateFeedbackModal();
  const titleEl = overlay.querySelector('#search-feedback-title');
  const textEl = overlay.querySelector('#search-feedback-text');
  const closeBtn = overlay.querySelector('#search-feedback-close');

  if (titleEl) titleEl.textContent = title;
  if (textEl) textEl.textContent = message;

  overlay.classList.remove('hidden');
  searchInput?.classList.add('border-rose-500', 'ring-2', 'ring-rose-200');
  closeBtn?.focus();

  dismissTimer = setTimeout(clearSearchError, 6000);
}

function clearSearchError() {
  clearTimeout(dismissTimer);
  const overlay = document.getElementById('search-feedback-overlay');
  if (overlay && !overlay.classList.contains('hidden')) {
    overlay.classList.add('hidden');
    searchInput?.focus();
  }
  searchInput?.classList.remove('border-rose-500', 'ring-2', 'ring-rose-200');
}

document.addEventListener('click', (e) => {
  if (e.target?.id === 'search-feedback-close') clearSearchError();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    clearSearchError();
    const welcomeOverlay = document.getElementById('welcome-modal-overlay');
    if (welcomeOverlay && !welcomeOverlay.classList.contains('hidden')) {
      welcomeOverlay.classList.add('hidden');
      try {
        localStorage.setItem(WELCOME_STORAGE_KEY, '1');
      } catch {}
    }
  }
});

searchInput?.addEventListener('input', () => {
  searchInput.classList.remove('border-rose-500', 'ring-2', 'ring-rose-200');
});

searchForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearSearchError();

  const query = searchInput?.value?.trim();
  if (!query) {
    showSearchError(
      'Enter a UK postcode, town, or WGS84 coordinates (e.g. HP4 2EL).',
      'Search Query Required'
    );
    return;
  }

  const submitBtn = searchForm.querySelector('button[type="submit"]');
  const originalBtnText = submitBtn?.textContent;
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = 'Locating...';
  }

  try {
    const point = await geocodeQuery(query);
    point.properties = { ...(point.properties || {}), label: query };
    map.setSite(point, { fly: true, zoom: 15 });
  } catch (err) {
    const friendlyMessage =
      err?.message && !/failed to fetch/i.test(err.message)
        ? `${err.message}. Check the postcode or try a nearby town name.`
        : 'Unable to reach the geocoding service right now. Try clicking directly on the map.';
    showSearchError(friendlyMessage, 'Location Not Found');
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = originalBtnText;
    }
  }
});

document.getElementById('buffer-select')?.addEventListener('change', async (e) => {
  state.bufferMeters = Number(e.target.value);
  if (state.siteFeature) await runScreening();
});

document.getElementById('draw-btn')?.addEventListener('click', () => {
  map.startDrawing();
});

document.getElementById('sample-select')?.addEventListener('change', (e) => {
  clearSearchError();
  const sample = SAMPLE_SITES[e.target.value];
  if (!sample) return;
  map.setSite(turf.point(sample.center), { fly: true, zoom: sample.zoom });
});

document.getElementById('geojson-input')?.addEventListener('change', async (e) => {
  clearSearchError();
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const feature = parsed.type === 'FeatureCollection' ? parsed.features[0] : parsed;
    if (!feature) {
      showSearchError(
        'The uploaded GeoJSON file does not contain any valid features.',
        'Invalid GeoJSON File'
      );
      return;
    }
    map.setSite(feature, { fly: true, zoom: 15 });
  } catch {
    showSearchError(
      'Could not parse that GeoJSON file. Check that it is valid JSON.',
      'Invalid GeoJSON File'
    );
  }
});

// Load proposed data centres GeoJSON
let dataCentreFeatures = [];
fetch('./data/england-data-centres.geojson')
  .then((res) => (res.ok ? res.json() : null))
  .then((geojson) => {
    if (!geojson) return;
    state.dataCentreMeta = geojson.metadata || null;
    dataCentreFeatures = geojson.features || [];
    map.setDataCentres(geojson);

    const sourceEl = document.getElementById('dc-overlay-source');
    if (sourceEl && state.dataCentreMeta) {
      sourceEl.textContent = `Source: England’s Data Centre Map and Tracker${
        state.dataCentreMeta.accessed ? `, accessed ${state.dataCentreMeta.accessed}` : ''
      }`;
    }
  })
  .catch((err) => console.warn('Could not load data centres GeoJSON:', err));

function renderNearbyDataCentres(originLngLat, label) {
  const listEl = document.getElementById('dc-overlay-list');
  const statusEl = document.getElementById('dc-overlay-status');
  if (!listEl || !statusEl) return;

  if (!dataCentreFeatures.length) {
    statusEl.textContent = 'Data centres are still loading...';
    listEl.innerHTML = '';
    return;
  }

  const origin = turf.point([originLngLat.lng, originLngLat.lat]);
  const nearest = dataCentreFeatures
    .map((f) => ({
      feature: f,
      distanceKm: turf.distance(origin, f, { units: 'kilometers' }),
    }))
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, 15);

  statusEl.textContent = `Showing 15 nearest to ${label}`;
  listEl.innerHTML = nearest
    .map(({ feature, distanceKm }) => {
      const p = feature.properties || {};
      const cap = p.capacity_mw != null && p.capacity_mw !== '' ? ` · ${p.capacity_mw} MW` : '';
      return `
        <button
          type="button"
          data-dc-id="${p.id || ''}"
          class="w-full text-left px-3 py-2 hover:bg-cyan-50/70 transition-colors space-y-0.5"
        >
          <div class="flex items-start justify-between gap-2">
            <span class="text-xs font-medium text-slate-900 leading-snug">${p.name || 'Unnamed'}</span>
            <span class="text-[11px] font-semibold text-cyan-700 shrink-0">${distanceKm.toFixed(1)} km</span>
          </div>
          <div class="text-[11px] text-slate-500">${p.stage || 'Unknown'}${cap}${p.council ? ` · ${p.council}` : ''}</div>
        </button>
      `;
    })
    .join('');

  listEl.querySelectorAll('[data-dc-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-dc-id');
      const feature = dataCentreFeatures.find((f) => f.properties?.id === id);
      if (!feature) return;
      const overlay = document.getElementById('dc-overlay');
      if (overlay) {
        overlay.classList.add('hidden');
        overlay.classList.remove('flex');
      }
      const coords = feature.geometry.coordinates;
      map.setSite(turf.point(coords, { ...feature.properties, _isDataCentre: true }), {
        fly: true,
        zoom: 14,
      });
    });
  });
}

document.getElementById('btn-dc-near-me')?.addEventListener('click', () => {
  const overlay = document.getElementById('dc-overlay');
  if (!overlay) return;
  const willOpen = overlay.classList.contains('hidden');
  overlay.classList.toggle('hidden', !willOpen);
  overlay.classList.toggle('flex', willOpen);
  if (willOpen) {
    renderNearbyDataCentres(map.map.getCenter(), 'current map centre');
  }
});

document.getElementById('dc-overlay-close')?.addEventListener('click', () => {
  const overlay = document.getElementById('dc-overlay');
  if (!overlay) return;
  overlay.classList.add('hidden');
  overlay.classList.remove('flex');
});

document.getElementById('dc-use-map-center')?.addEventListener('click', () => {
  renderNearbyDataCentres(map.map.getCenter(), 'current map centre');
});

document.getElementById('dc-use-location')?.addEventListener('click', () => {
  const statusEl = document.getElementById('dc-overlay-status');
  if (!navigator.geolocation) {
    if (statusEl) statusEl.textContent = 'Geolocation is not supported by your browser.';
    return;
  }
  if (statusEl) statusEl.textContent = 'Locating you...';
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const lngLat = { lng: pos.coords.longitude, lat: pos.coords.latitude };
      map.map.flyTo({ center: [lngLat.lng, lngLat.lat], zoom: 10 });
      renderNearbyDataCentres(lngLat, 'your location');
    },
    (err) => {
      if (statusEl) statusEl.textContent = `Location unavailable (${err.message}).`;
    },
    { enableHighAccuracy: false, timeout: 8000 }
  );
});

// Initialize first-use modal and automatically screen a default site on page load
initFirstUseModal();
map.setSite(turf.point(SAMPLE_SITES.berkhamsted.center), {
  fly: true,
  zoom: SAMPLE_SITES.berkhamsted.zoom,
});