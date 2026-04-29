// ani-cli web client — Netflix-style SPA
const $ = (id) => document.getElementById(id);

const els = {
  query: $('query'),
  mode: $('mode'),
  quality: $('quality'),
  searchBtn: $('searchBtn'),
  logoBtn: $('logoBtn'),
  main: $('mainView'),
  status: $('globalStatus'),
  cookieInput: $('cookieInput'),
  saveCookieBtn: $('saveCookieBtn'),
  clearCookieBtn: $('clearCookieBtn'),
  sessionState: $('sessionState'),
  sessionToggleBtn: $('sessionToggleBtn'),
  sessionCloseBtn: $('sessionCloseBtn'),
  sessionDrawer: $('sessionDrawer'),
  sessionBackdrop: $('sessionBackdrop'),
};

const state = {
  view: 'home',         // 'home' | 'search' | 'detail'
  homeRows: null,
  searchQuery: '',
  searchResults: [],
  show: null,           // detail object {id,title,description,thumbnail,episodeList,...}
  episode: null,
  hls: null,
};

// --- Utilities -------------------------------------------------------------

function setStatus(text) { els.status.textContent = text; }

async function api(path, options) {
  const res = await fetch(path, options);
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(payload.error || `Request failed (${res.status})`);
  return payload;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function destroyHls() {
  if (state.hls) { state.hls.destroy(); state.hls = null; }
}

// --- Continue-watching history (localStorage) ------------------------------

const HISTORY_KEY = 'jc5e:history';
const HISTORY_MAX = 24;
const HISTORY_MIN_SECS = 10;          // ignore very short watches
const HISTORY_FINISH_RATIO = 0.92;    // treat as finished past this ratio

function loadHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}

function saveHistory(list) {
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, HISTORY_MAX))); }
  catch { /* ignore quota errors */ }
}

function getHistoryEntry(showId, episode) {
  return loadHistory().find((e) => e.showId === showId && String(e.episode) === String(episode)) || null;
}

function recordProgress(show, episode, position, duration) {
  if (!show || !episode) return;
  const list = loadHistory().filter((e) => e.showId !== show.id);
  const ratio = duration > 0 ? position / duration : 0;
  const finished = ratio >= HISTORY_FINISH_RATIO;
  list.unshift({
    showId: show.id,
    title: show.title,
    thumbnail: show.thumbnail || null,
    totalEpisodes: show.episodes || (show.episodeList ? show.episodeList.length : 0),
    episode: String(episode),
    position: finished ? 0 : Math.max(0, Math.floor(position)),
    duration: Math.max(0, Math.floor(duration || 0)),
    finished,
    updatedAt: Date.now(),
  });
  saveHistory(list);
}

function removeHistory(showId) {
  saveHistory(loadHistory().filter((e) => e.showId !== showId));
}

function continueCard(entry) {
  const pct = entry.duration > 0 ? Math.min(100, Math.round((entry.position / entry.duration) * 100)) : 0;
  const thumb = entry.thumbnail
    ? `<img src="${escapeHtml(entry.thumbnail)}" alt="" loading="lazy" class="absolute inset-0 h-full w-full object-cover" onerror="this.remove()" />`
    : `<span class="absolute inset-0 grid place-items-center bg-gradient-to-br from-brand-500 to-brand-700 text-4xl font-extrabold text-white/40">${escapeHtml((entry.title[0] || '?').toUpperCase())}</span>`;
  return `
    <div class="continue-card group relative w-64 sm:w-72 flex-shrink-0 overflow-hidden rounded-lg border border-white/5 bg-ink-900 transition hover:-translate-y-1 hover:border-white/20 hover:shadow-2xl hover:shadow-black/60">
      <button data-continue-id="${escapeHtml(entry.showId)}" data-continue-ep="${escapeHtml(entry.episode)}" class="block w-full text-left">
        <div class="relative aspect-video w-full overflow-hidden">
          ${thumb}
          <div class="absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-transparent"></div>
          <span class="absolute left-2 top-2 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-semibold text-white backdrop-blur">Ep ${escapeHtml(entry.episode)}${entry.totalEpisodes ? ` / ${entry.totalEpisodes}` : ''}</span>
          <span class="absolute inset-0 grid place-items-center opacity-0 transition group-hover:opacity-100">
            <span class="grid h-12 w-12 place-items-center rounded-full bg-white/90 text-ink-950 shadow-xl">
              <svg viewBox="0 0 24 24" class="h-5 w-5 fill-current"><path d="M8 5v14l11-7z"/></svg>
            </span>
          </span>
          <div class="absolute inset-x-0 bottom-0 p-2">
            <p class="clamp-2 text-xs font-semibold leading-snug text-white">${escapeHtml(entry.title)}</p>
          </div>
        </div>
        <div class="h-1 w-full bg-white/10">
          <div class="h-full bg-brand-500" style="width:${pct}%"></div>
        </div>
      </button>
      <button data-remove-continue="${escapeHtml(entry.showId)}" title="Remove from Continue Watching" class="absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-full bg-black/70 text-white/80 opacity-0 transition hover:bg-red-600 hover:text-white group-hover:opacity-100">
        <svg viewBox="0 0 24 24" class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
      </button>
    </div>`;
}

function bindContinueClicks(root) {
  root.querySelectorAll('[data-continue-id]').forEach((el) => {
    el.addEventListener('click', () => openDetail(el.dataset.continueId, { autoEpisode: el.dataset.continueEp }));
  });
  root.querySelectorAll('[data-remove-continue]').forEach((el) => {
    el.addEventListener('click', (ev) => {
      ev.stopPropagation();
      removeHistory(el.dataset.removeContinue);
      if (state.view === 'home') renderHome();
    });
  });
}

// --- Card / Row templates --------------------------------------------------

function posterCard(item, { width = 'w-40 sm:w-44 md:w-48' } = {}) {
  const thumb = item.thumbnail
    ? `<img src="${escapeHtml(item.thumbnail)}" alt="" loading="lazy" class="absolute inset-0 h-full w-full object-cover" onerror="this.remove()" />`
    : `<span class="absolute inset-0 grid place-items-center bg-gradient-to-br from-brand-500 to-brand-700 text-5xl font-extrabold text-white/40">${escapeHtml((item.title[0] || '?').toUpperCase())}</span>`;
  const score = item.score ? `<span class="absolute right-2 top-2 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-bold text-amber-400 backdrop-blur">★ ${item.score.toFixed(1)}</span>` : '';
  const eps = `<span class="absolute left-2 top-2 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-semibold text-white backdrop-blur">${item.episodes} ep</span>`;
  return `
    <button data-show-id="${escapeHtml(item.id)}" class="show-card group ${width} flex-shrink-0 overflow-hidden rounded-lg border border-white/5 bg-ink-900 text-left transition hover:-translate-y-1 hover:border-white/20 hover:shadow-2xl hover:shadow-black/60">
      <div class="relative aspect-[2/3] w-full overflow-hidden">
        ${thumb}
        ${eps}
        ${score}
        <div class="absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-black/90 via-black/40 to-transparent"></div>
        <div class="absolute inset-x-0 bottom-0 p-2">
          <p class="clamp-2 text-xs font-semibold leading-snug text-white">${escapeHtml(item.title)}</p>
        </div>
      </div>
    </button>`;
}

function gridCard(item) {
  return posterCard(item, { width: '' });
}

function bindCardClicks(root) {
  root.querySelectorAll('[data-show-id]').forEach((el) => {
    el.addEventListener('click', () => openDetail(el.dataset.showId));
  });
}

// --- Views -----------------------------------------------------------------

async function renderHome() {
  state.view = 'home';
  els.main.innerHTML = `<div class="py-20 text-center text-sm text-zinc-500">Loading home...</div>`;
  setStatus('Loading home...');

  try {
    if (!state.homeRows) {
      const data = await api(`/api/home?mode=${els.mode.value}`);
      state.homeRows = data.rows || [];
    }
    const rows = state.homeRows;
    if (!rows.length) {
      els.main.innerHTML = `<div class="py-20 text-center text-sm text-zinc-500">No content available. Check your session.</div>`;
      return;
    }

    // Hero from first item of first row
    const featured = rows[0]?.items[0];
    const heroHtml = featured ? renderHero(featured) : '';

    const history = loadHistory();
    const continueHtml = history.length ? `
      <section class="mt-8 animate-fadeIn">
        <h2 class="mb-3 text-lg font-bold tracking-tight md:text-xl">Continue Watching</h2>
        <div class="row-scroll -mx-4 flex gap-3 overflow-x-auto px-4 pb-3 md:-mx-6 md:px-6">
          ${history.map(continueCard).join('')}
        </div>
      </section>` : '';

    const rowsHtml = rows.map((row) => `
      <section class="mt-10 animate-fadeIn">
        <h2 class="mb-3 text-lg font-bold tracking-tight md:text-xl">${escapeHtml(row.title)}</h2>
        <div class="row-scroll -mx-4 flex gap-3 overflow-x-auto px-4 pb-3 md:-mx-6 md:px-6">
          ${row.items.map((item) => posterCard(item)).join('')}
        </div>
      </section>
    `).join('');

    els.main.innerHTML = `${heroHtml}${continueHtml}${rowsHtml}`;
    bindCardClicks(els.main);
    bindContinueClicks(els.main);
    setStatus(`Loaded ${rows.reduce((n, r) => n + r.items.length, 0)} titles across ${rows.length} rows.`);
  } catch (err) {
    els.main.innerHTML = `<div class="py-20 text-center text-sm text-red-400">${escapeHtml(err.message)}</div>`;
    setStatus(err.message);
  }
}

function renderHero(item) {
  const bg = item.thumbnail ? `style="background-image:url('${escapeHtml(item.thumbnail)}')"` : '';
  return `
    <section class="relative -mx-4 mb-2 overflow-hidden md:-mx-6">
      <div class="relative h-[42vh] min-h-[280px] w-full overflow-hidden">
        <div class="backdrop-img absolute inset-0" ${bg}></div>
        <div class="absolute inset-0 bg-gradient-to-t from-ink-950 via-ink-950/70 to-transparent"></div>
        <div class="absolute inset-0 bg-gradient-to-r from-ink-950/90 via-ink-950/30 to-transparent"></div>
        <div class="relative mx-auto flex h-full max-w-7xl flex-col justify-end px-4 pb-8 md:px-6 md:pb-10">
          <p class="text-[10px] font-semibold uppercase tracking-[0.2em] text-brand-400">Featured</p>
          <h1 class="mt-2 max-w-2xl text-3xl font-extrabold leading-tight md:text-5xl">${escapeHtml(item.title)}</h1>
          <p class="clamp-3 mt-3 max-w-xl text-sm text-zinc-300 md:text-base">${escapeHtml(item.description || 'No synopsis available.')}</p>
          <div class="mt-5 flex items-center gap-2">
            <button data-show-id="${escapeHtml(item.id)}" class="show-card inline-flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-bold text-ink-950 shadow-md transition hover:bg-zinc-200">
              <svg viewBox="0 0 24 24" class="h-4 w-4 fill-current"><path d="M8 5v14l11-7z" /></svg> View
            </button>
            ${item.score ? `<span class="rounded-full bg-black/40 px-3 py-1 text-xs font-semibold text-amber-400">★ ${item.score.toFixed(1)}</span>` : ''}
            <span class="rounded-full bg-black/40 px-3 py-1 text-xs font-semibold text-zinc-300">${item.episodes} episodes</span>
          </div>
        </div>
      </div>
    </section>`;
}

async function renderSearch(q) {
  state.view = 'search';
  state.searchQuery = q;
  els.main.innerHTML = `<div class="py-20 text-center text-sm text-zinc-500">Searching...</div>`;
  setStatus(`Searching for "${q}"...`);

  try {
    const data = await api(`/api/search?q=${encodeURIComponent(q)}&mode=${els.mode.value}`);
    state.searchResults = data.items || [];
    const items = state.searchResults;

    els.main.innerHTML = `
      <div class="mt-6 mb-4 flex items-end justify-between">
        <div>
          <p class="text-[10px] font-semibold uppercase tracking-[0.2em] text-brand-400">Search</p>
          <h1 class="mt-1 text-2xl font-extrabold md:text-3xl">Results for "${escapeHtml(q)}"</h1>
        </div>
        <span class="text-xs text-zinc-500">${items.length} title(s)</span>
      </div>
      ${items.length === 0
        ? `<div class="rounded-xl border border-dashed border-white/10 bg-ink-900/40 p-10 text-center text-sm text-zinc-500">No results found.</div>`
        : `<div class="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            ${items.map(gridCard).join('')}
          </div>`}
    `;
    bindCardClicks(els.main);
    setStatus(`Found ${items.length} title(s).`);
  } catch (err) {
    els.main.innerHTML = `<div class="py-20 text-center text-sm text-red-400">${escapeHtml(err.message)}</div>`;
    setStatus(err.message);
  }
}

async function openDetail(id, opts = {}) {
  state.view = 'detail';
  state.episode = null;
  destroyHls();
  els.main.innerHTML = `<div class="py-20 text-center text-sm text-zinc-500">Loading...</div>`;
  setStatus('Loading details...');
  window.scrollTo({ top: 0, behavior: 'smooth' });

  try {
    const show = await api(`/api/show?id=${encodeURIComponent(id)}&mode=${els.mode.value}`);
    state.show = show;

    // Auto-resume from history (or explicit episode passed in)
    const wantEp = opts.autoEpisode || (loadHistory().find((e) => e.showId === show.id) || {}).episode;
    if (wantEp && show.episodeList.includes(String(wantEp))) {
      state.episode = String(wantEp);
    }

    renderDetail();
    setStatus(`Loaded ${show.episodeList.length} episode(s).`);
  } catch (err) {
    els.main.innerHTML = `<div class="py-20 text-center text-sm text-red-400">${escapeHtml(err.message)}</div>`;
    setStatus(err.message);
  }
}

function renderDetail() {
  const show = state.show;
  if (!show) return;
  const bg = show.thumbnail ? `style="background-image:url('${escapeHtml(show.thumbnail)}')"` : '';
  const meta = [
    show.type,
    show.season,
    show.status,
    show.episodes ? `${show.episodes} ep` : null,
  ].filter(Boolean).join(' · ');
  const genres = (show.genres || []).slice(0, 6)
    .map((g) => `<span class="rounded-full border border-white/10 bg-ink-800 px-2.5 py-1 text-[11px] font-medium text-zinc-300">${escapeHtml(g)}</span>`)
    .join('');

  const playerSection = state.episode ? `
    <section id="playerSection" class="animate-fadeQuick mb-6 overflow-hidden rounded-2xl border border-white/5 bg-black shadow-2xl">
      <div class="aspect-video w-full bg-black">
        <video id="player" class="h-full w-full bg-black" controls autoplay preload="metadata"></video>
      </div>
      <div class="flex items-center justify-between gap-3 px-4 py-3 text-xs text-zinc-400">
        <span>Now playing — Episode ${escapeHtml(state.episode)}</span>
        <button id="closePlayerBtn" class="rounded-full border border-white/10 px-3 py-1 text-[11px] font-semibold transition hover:border-white/30 hover:text-white">Close player</button>
      </div>
    </section>` : '';

  const epGrid = show.episodeList.length === 0
    ? `<p class="text-sm text-zinc-500">No episodes listed.</p>`
    : `<div class="grid grid-cols-4 gap-2 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10">
        ${show.episodeList.map((ep) => {
          const active = state.episode === ep;
          return `<button data-ep="${escapeHtml(ep)}" class="ep-btn rounded-md border px-2 py-2 text-xs font-semibold transition ${active ? 'border-brand-500 bg-brand-500 text-white shadow-md shadow-brand-700/30' : 'border-white/10 bg-ink-800 text-zinc-300 hover:border-brand-500/50 hover:text-white'}">${escapeHtml(ep)}</button>`;
        }).join('')}
      </div>`;

  els.main.innerHTML = `
    <button id="backBtn" class="mt-4 inline-flex items-center gap-1 rounded-full border border-white/10 bg-ink-800/60 px-3 py-1.5 text-xs font-semibold text-zinc-300 transition hover:border-white/30 hover:text-white">
      <svg viewBox="0 0 24 24" class="h-3 w-3" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>
      Back
    </button>

    <section class="relative mt-4 -mx-4 overflow-hidden rounded-none md:-mx-6 md:rounded-2xl">
      <div class="relative min-h-[320px] w-full overflow-hidden md:min-h-[360px]">
        <div class="backdrop-img absolute inset-0" ${bg}></div>
        <div class="absolute inset-0 bg-gradient-to-t from-ink-950 via-ink-950/80 to-ink-950/40"></div>
        <div class="relative grid gap-6 p-5 md:grid-cols-[220px_1fr] md:p-8">
          <div class="hidden overflow-hidden rounded-xl border border-white/10 shadow-2xl shadow-black/60 md:block">
            ${show.thumbnail
              ? `<img src="${escapeHtml(show.thumbnail)}" alt="" class="aspect-[2/3] w-full object-cover" />`
              : `<div class="aspect-[2/3] w-full bg-gradient-to-br from-brand-500 to-brand-700"></div>`}
          </div>
          <div class="flex flex-col">
            <p class="text-[10px] font-semibold uppercase tracking-[0.2em] text-brand-400">${escapeHtml(meta || 'Anime')}</p>
            <h1 class="mt-1 text-3xl font-extrabold leading-tight md:text-4xl">${escapeHtml(show.title)}</h1>
            ${show.nativeTitle && show.nativeTitle !== show.title ? `<p class="mt-1 text-sm text-zinc-400">${escapeHtml(show.nativeTitle)}</p>` : ''}
            <div class="mt-3 flex flex-wrap items-center gap-2">
              ${show.score ? `<span class="rounded-full bg-amber-400/10 px-3 py-1 text-xs font-bold text-amber-400">★ ${show.score.toFixed(1)}</span>` : ''}
              ${genres}
            </div>
            <p class="clamp-6 mt-4 max-w-3xl whitespace-pre-line text-sm leading-relaxed text-zinc-300">${escapeHtml(show.description || 'No synopsis available.')}</p>
            <div class="mt-5 flex flex-wrap items-center gap-2">
              <button id="playFirstBtn" class="inline-flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-bold text-ink-950 shadow-md transition hover:bg-zinc-200" ${show.episodeList.length ? '' : 'disabled'}>
                <svg viewBox="0 0 24 24" class="h-4 w-4 fill-current"><path d="M8 5v14l11-7z" /></svg>
                ${state.episode ? `Resume Ep ${escapeHtml(state.episode)}` : 'Watch Ep 1'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>

    <div class="mt-8">${playerSection}</div>

    <section class="mt-2">
      <div class="mb-3 flex items-end justify-between">
        <h2 class="text-lg font-bold tracking-tight">Episodes</h2>
        <span class="text-xs text-zinc-500">${show.episodeList.length} available</span>
      </div>
      ${epGrid}
    </section>
  `;

  $('backBtn').addEventListener('click', goBack);
  $('playFirstBtn')?.addEventListener('click', () => {
    const ep = state.episode || show.episodeList[0];
    if (ep) selectEpisode(ep);
  });
  $('closePlayerBtn')?.addEventListener('click', () => {
    state.episode = null;
    destroyHls();
    renderDetail();
  });
  els.main.querySelectorAll('.ep-btn').forEach((b) =>
    b.addEventListener('click', () => selectEpisode(b.dataset.ep))
  );

  if (state.episode) attachStream();
}

function goBack() {
  destroyHls();
  state.episode = null;
  state.show = null;
  if (state.searchQuery) renderSearch(state.searchQuery);
  else renderHome();
}

async function selectEpisode(ep) {
  state.episode = ep;
  renderDetail(); // re-render to show player + active state
}

function attachProgressTracker(player) {
  const show = state.show;
  const ep = state.episode;
  if (!show || !ep || !player) return;

  const saved = getHistoryEntry(show.id, ep);

  // Restore saved position once metadata is ready (skip if near the end).
  const tryResume = () => {
    if (!saved || !saved.position) return;
    if (saved.duration && saved.position >= saved.duration - 5) return;
    try { player.currentTime = saved.position; } catch { /* ignore */ }
  };
  if (player.readyState >= 1) tryResume();
  else player.addEventListener('loadedmetadata', tryResume, { once: true });

  // Throttle progress writes to ~once every 5 seconds, plus on pause/end/unload.
  let lastSave = 0;
  const persist = () => {
    if (!Number.isFinite(player.currentTime) || player.currentTime < HISTORY_MIN_SECS) return;
    recordProgress(show, ep, player.currentTime, player.duration || 0);
  };
  const onTimeUpdate = () => {
    const now = Date.now();
    if (now - lastSave < 5000) return;
    lastSave = now;
    persist();
  };

  player.addEventListener('timeupdate', onTimeUpdate);
  player.addEventListener('pause', persist);
  player.addEventListener('ended', persist);
  window.addEventListener('beforeunload', persist);
}

async function attachStream() {
  const show = state.show;
  const ep = state.episode;
  if (!show || !ep) return;
  setStatus(`Resolving stream for episode ${ep}...`);
  const player = $('player');
  if (!player) return;

  try {
    const params = new URLSearchParams({
      id: show.id, episode: ep, mode: els.mode.value, quality: els.quality.value,
    });
    const data = await api(`/api/stream?${params}`);
    const rawUrl = data.selected.url;
    const ref = data.selected.referrer || '';
    const proxied = `/api/proxy?url=${encodeURIComponent(rawUrl)}${ref ? `&ref=${encodeURIComponent(ref)}` : ''}`;
    const isHls = rawUrl.includes('.m3u8') || data.selected.type === 'hls' || data.selected.type === 'm3u8';

    destroyHls();

    if (isHls && window.Hls && Hls.isSupported()) {
      const hls = new Hls({ enableWorker: true });
      state.hls = hls;
      hls.loadSource(proxied);
      hls.attachMedia(player);
      hls.on(Hls.Events.MANIFEST_PARSED, () => player.play().catch(() => {}));
    } else {
      player.src = proxied;
      player.play().catch(() => {});
    }

    attachProgressTracker(player);
    setStatus(`Playing ${show.title} — Episode ${ep} (${data.selected.quality || 'auto'}).`);
  } catch (err) {
    setStatus(err.message);
  }
}

// --- Session / cookies -----------------------------------------------------

function renderSessionState({ cookieConfigured, source, userAgentSource }) {
  if (!cookieConfigured) { els.sessionState.textContent = 'No cookie configured.'; return; }
  const from = source && source !== 'none' ? ` (${source})` : '';
  const ua = userAgentSource && userAgentSource !== 'default' ? `, UA: ${userAgentSource}` : '';
  els.sessionState.textContent = `Cookie configured${from}${ua}.`;
}

async function refreshSession() {
  try { renderSessionState(await api('/api/session')); }
  catch { renderSessionState({ cookieConfigured: false }); }
}

async function importBrowser(browser) {
  setStatus(`Importing cookies from ${browser}...`);
  try {
    const result = await api('/api/session/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ browser, userAgent: navigator.userAgent }),
    });
    els.cookieInput.value = '';
    renderSessionState(result);
    setStatus(`Imported ${result.cookieCount} cookie(s) from ${result.browser}.`);
  } catch (err) { setStatus(err.message); }
}

async function saveCookie(cookie) {
  await api('/api/session/cookie', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cookie, userAgent: navigator.userAgent }),
  });
  await refreshSession();
}

// --- Drawer ----------------------------------------------------------------

function openDrawer() {
  els.sessionBackdrop.classList.remove('hidden');
  els.sessionDrawer.classList.remove('hidden');
  requestAnimationFrame(() => els.sessionDrawer.classList.add('drawer-open'));
}
function closeDrawer() {
  els.sessionDrawer.classList.remove('drawer-open');
  setTimeout(() => {
    els.sessionDrawer.classList.add('hidden');
    els.sessionBackdrop.classList.add('hidden');
  }, 300);
}

// --- Wire events -----------------------------------------------------------

function runSearch() {
  const q = els.query.value.trim();
  if (!q) { setStatus('Type something to search.'); return; }
  renderSearch(q);
}

els.searchBtn.addEventListener('click', runSearch);
els.query.addEventListener('keydown', (e) => { if (e.key === 'Enter') runSearch(); });
els.logoBtn.addEventListener('click', () => { els.query.value = ''; state.searchQuery = ''; renderHome(); });
els.mode.addEventListener('change', () => {
  state.homeRows = null;
  if (state.view === 'home') renderHome();
  else if (state.view === 'search' && state.searchQuery) renderSearch(state.searchQuery);
  else if (state.view === 'detail' && state.show) openDetail(state.show.id);
});

els.sessionToggleBtn.addEventListener('click', openDrawer);
els.sessionCloseBtn.addEventListener('click', closeDrawer);
els.sessionBackdrop.addEventListener('click', closeDrawer);

document.querySelectorAll('.session-import').forEach((btn) =>
  btn.addEventListener('click', () => importBrowser(btn.dataset.browser))
);

els.saveCookieBtn.addEventListener('click', async () => {
  try { await saveCookie(els.cookieInput.value.trim()); setStatus('Cookie saved.'); }
  catch (err) { setStatus(err.message); }
});
els.clearCookieBtn.addEventListener('click', async () => {
  els.cookieInput.value = '';
  try { await saveCookie(''); setStatus('Cookie removed.'); }
  catch (err) { setStatus(err.message); }
});

// Init
refreshSession();
renderHome();

