// prevueR side panel: screens, navigation, search flow and vueParty.

import { getSettings, saveSettings, effectiveSettings, builtIn, getHistory, getHistoryEntry, addHistory } from '../lib/storage.js';
import { PROVIDERS, providerNeedsKey, generateSummary } from '../lib/ai.js';
import { searchVideos } from '../lib/youtube.js';
import { listWatched, isWatched, toggleWatched } from '../lib/watched.js';
import { detectFromActiveTab } from '../lib/autofill.js';
import { getReviews } from '../lib/reviews.js';
import { parseQuery, episodeCode, describe } from '../lib/media.js';
import { PrevueRError } from '../lib/errors.js';
import { firebaseConfigured } from '../lib/firebase.js';
import {
  REACTIONS, MAX_MESSAGE, createParty, connectParty, partyLink, partyMeta,
  getActiveParty, setActiveParty, clearActiveParty,
} from '../lib/party.js';

const LINKS = {
  privacy: 'https://atitaninc.com/prevuer/privacypolicy',
  faq: 'https://atitaninc.com/prevuer/faq',
  supportEmail: 'info@atitan.tech',
  shortcuts: 'chrome://extensions/shortcuts',
};
const KEY_LINKS = {
  youtube: 'https://console.cloud.google.com/apis/library/youtube.googleapis.com',
};
const HISTORY_PREVIEW_ROWS = 8;
const CLIPS_COLLAPSED = 3;
const OPEN_COMMAND = 'open-prevuer'; // keyboard shortcut command in manifest.json

// prevueR runs in Chrome's side panel. The layout is fluid; below 350px wide (or 500px tall)
// the whole frame zooms down so nothing gets cut off.
const FRAME = { w: 350, h: 500 };

const app = document.getElementById('app');
const asset = (name) => `../assets/${name}`;
let settings = null;
let renderToken = 0; // bumps on every navigation so late async results don't paint stale screens

// ---------- tiny DOM helpers ----------
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
function el(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}
const $ = (root, sel) => root.querySelector(sel);
const $$ = (root, sel) => [...root.querySelectorAll(sel)];

function openTab(url) {
  chrome.tabs.create({ url });
}

// One icon set (Material Symbols Outlined, from the connectR brand kit) at one size, in the
// color of the text around it.
const ic = (name, cls = '') =>
  `<svg class="icon ${cls}" aria-hidden="true" focusable="false"><use href="${asset('icons.svg')}#i-${name}"/></svg>`;

// ---------- shared fragments ----------
// The logo's triangle is transparent; on the dark theme a light disc sits behind it.
const logo = (cls = '') =>
  `<span class="logo ${cls}"><img class="logo-dot" src="${asset('logo-ellipse-dark.svg')}" alt=""><img class="logo-img" src="${asset('logo.png')}" alt="prevueR"></span>`;

const supportFooter = () => `
  <footer class="ftr">
    <a class="support" href="mailto:${LINKS.supportEmail}" target="_blank" rel="noopener">
      ${ic('mail')}<span>Contact support</span>
    </a>
  </footer>`;

const iconButton = (icon, attrs, label) => `<button class="icon-btn" ${attrs} aria-label="${esc(label)}" title="${esc(label)}">${ic(icon)}</button>`;
const backBtn = (to, label = 'Back') => iconButton('arrow_back', `data-go="${to}"`, label);
const settingsBtn = () => iconButton('settings', 'data-go="settings"', 'Settings');

const topbar = ({ back, title = '', end = settingsBtn(), center = '' }) => `
  <header class="topbar">
    ${back ? backBtn(back) : '<span class="icon-btn-spacer"></span>'}
    ${center || `<h1 class="topbar-title">${title}</h1>`}
    ${end === null ? '' : end || '<span class="icon-btn-spacer"></span>'}
  </header>`;

const TYPE = {
  movie: { icon: 'movie', label: 'Movie' },
  tv: { icon: 'tv', label: 'Show' },
  sport: { icon: 'stadium', label: 'Sport' },
};
const typeOf = (t) => TYPE[t] || TYPE.movie;

// Ticket-stub chip: prevueR's one signature detail, used for episode codes and scores.
const stub = (label, value, attrs = '') =>
  `<span class="stub" ${attrs}>${label ? `<span class="stub-label">${label}</span>` : ''}<span class="stub-value">${value}</span></span>`;

function shortDate(ts) {
  const d = new Date(ts);
  if (!ts || Number.isNaN(d.getTime())) return '';
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString([], { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}

function dayGroup(ts) {
  const d = new Date(ts);
  if (!ts || Number.isNaN(d.getTime())) return 'Earlier';
  const start = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(new Date()) - start(d)) / 864e5);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return 'This week';
  return d.toLocaleDateString([], { month: 'long', year: 'numeric' });
}

// One list row per search or watched title. The whole row is the button.
function mediaRow(item, idx, verb = 'Searched') {
  const t = typeOf(item.type);
  const code = episodeCode(item);
  const meta = [t.label, code !== 'N/A' ? code : '', item.date ? `${verb} ${shortDate(item.date)}` : '']
    .filter(Boolean).join(' · ');
  return `
    <li>
      <button class="row" data-view="${idx}">
        <span class="row-lead">${ic(t.icon)}</span>
        <span class="row-text">
          <span class="row-title">${esc(item.title)}</span>
          <span class="row-meta">${esc(meta)}</span>
        </span>
        ${ic('chevron_right', 'row-chevron')}
      </button>
    </li>`;
}

function groupedRows(items, verb) {
  let html = '';
  let current = null;
  items.forEach((it, i) => {
    const g = dayGroup(it.date);
    if (g !== current) {
      if (current !== null) html += '</ul>';
      html += `<h2 class="group-title">${esc(g)}</h2><ul class="list">`;
      current = g;
    }
    html += mediaRow(it, i, verb);
  });
  return current === null ? '' : `${html}</ul>`;
}

const emptyState = (icon, title, text, action = '') => `
  <div class="empty">
    <span class="empty-icon">${ic(icon)}</span>
    <p class="empty-title">${title}</p>
    <p class="empty-text">${text}</p>
    ${action}
  </div>`;

// ---------- navigation ----------
const screens = {};

async function go(name, params = {}) {
  renderToken += 1;
  closeDialog();
  const node = await screens[name](params, renderToken);
  node.dataset.screen = name;
  app.replaceChildren(node);
  node.addEventListener('click', (e) => {
    const target = e.target.closest('[data-go]');
    if (target) {
      e.preventDefault();
      go(target.dataset.go);
    }
  });
  const focus = $(node, '[autofocus]');
  if (focus) focus.focus();
}

function applyTheme() {
  document.documentElement.dataset.theme = settings.theme === 'dark' ? 'dark' : 'light';
}

// ---------- panel size ----------
function fitToPanel() {
  const w = window.innerWidth || FRAME.w;
  const h = window.innerHeight || FRAME.h;
  const scale = Math.min(w / FRAME.w, h / FRAME.h, 1);
  const root = document.documentElement.style;
  root.setProperty('--scale', String(scale));
  root.setProperty('--frame-w', `${w / scale}px`);
  root.setProperty('--frame-h', `${h / scale}px`);
  syncMoreButtons();
}

// ---------- error dialog ----------
function closeDialog() {
  document.querySelectorAll('.modal, .player').forEach((m) => m.remove());
}

// Plain-language error with the way out: open settings, retry, or close.
function showError(err, { retry } = {}) {
  closeDialog();
  const keys = err?.kind === 'missing-key';
  const generic = /API Keys? have not been set/i.test(err?.message || '');
  const title = generic ? 'Add your API keys' : keys ? 'Check your API settings' : 'That didn’t work';
  const msg = generic
    ? 'prevueR needs an AI key to write summaries. Add one in Settings › API keys.'
    : esc(err?.message || 'Something went wrong. Please try again.');
  const modal = el(`
    <div class="modal" role="alertdialog" aria-modal="true" aria-labelledby="dlg-t" aria-describedby="dlg-m">
      <div class="dialog">
        <span class="dialog-icon">${ic('error')}</span>
        <h2 class="dialog-title" id="dlg-t">${title}</h2>
        <p class="dialog-msg" id="dlg-m">${msg}</p>
        <div class="dialog-actions">
          <button class="btn btn-secondary" data-action="close">Close</button>
          ${retry
            ? '<button class="btn btn-primary" data-action="retry">Try again</button>'
            : '<button class="btn btn-primary" data-action="keys">Open API keys</button>'}
        </div>
      </div>
    </div>`);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeDialog();
  });
  $(modal, '[data-action="close"]').addEventListener('click', closeDialog);
  $(modal, '[data-action="keys"]')?.addEventListener('click', () => go('settingsApi'));
  $(modal, '[data-action="retry"]')?.addEventListener('click', () => {
    closeDialog();
    retry();
  });
  app.firstElementChild?.appendChild(modal);
  $(modal, '.btn-primary').focus();
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && document.querySelector('.modal, .player')) {
    e.preventDefault();
    closeDialog();
  }
});

// ---------- in-panel YouTube player ----------
function openPlayer(video) {
  closeDialog();
  const id = encodeURIComponent(video.id);
  const player = el(`
    <div class="player" role="dialog" aria-modal="true" aria-label="${esc(video.title)}">
      <div class="player-box">
        <div class="player-bar">
          <p class="player-title" title="${esc(video.title)}">${esc(video.title)}</p>
          <button class="icon-btn player-close" aria-label="Close video">${ic('close')}</button>
        </div>
        <iframe class="player-frame" src="https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&playsinline=1"
          title="${esc(video.title)}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          referrerpolicy="strict-origin-when-cross-origin"></iframe>
        <div class="player-foot">
          <span class="player-channel">${esc(video.channel)}</span>
          <a class="btn btn-secondary btn-sm" href="https://www.youtube.com/watch?v=${id}" target="_blank" rel="noopener">${ic('open_in_new')}Open on YouTube</a>
        </div>
      </div>
    </div>`);
  player.addEventListener('click', (e) => {
    if (e.target === player) closeDialog();
  });
  $(player, '.player-close').addEventListener('click', closeDialog);
  // Mounted on <body>, outside #app: #app is CSS-zoomed to fit the panel, and an iframe inside a
  // zoomed element gets wrong mouse coordinates, so YouTube never sees the cursor leave and keeps
  // its controls on screen.
  document.body.appendChild(player);
  $(player, '.player-close').focus();
}

// ---------- search flow ----------
async function runSearch(media) {
  settings = await getSettings();
  if (!media.title) return;
  const use = effectiveSettings(settings); // the person's own keys, else the ones this build includes
  const hasYouTube = !!(use.youtubeKey || use.youtubeBaseUrl);
  if (providerNeedsKey(use) && !use.aiKey) {
    showError(new PrevueRError('Your API Keys have not been set', { kind: 'missing-key' }));
    return;
  }
  await go('result', { media });
  const token = renderToken;

  const [sum, vids, revs] = await Promise.allSettled([
    generateSummary(media, use),
    hasYouTube ? searchVideos(media, use) : Promise.resolve(null),
    getReviews(media),
  ]);
  if (token !== renderToken) return; // user navigated away

  const summary = sum.status === 'fulfilled' ? sum.value : null;
  const videos = vids.status === 'fulfilled' ? vids.value : null;
  const reviews = revs.status === 'fulfilled' ? revs.value : null;
  const screen = app.firstElementChild;
  fillSummary(screen, summary, sum.status === 'rejected');
  fillVideos(screen, videos, { failed: vids.status === 'rejected', missingKey: !hasYouTube });
  // Scores are a bonus: if Rotten Tomatoes or Letterboxd can't be read, only the chip says so.
  fillReviews(screen, reviews, revs.status === 'rejected' ? revs.reason : null);

  if (summary || (videos && videos.length)) {
    await addHistory({
      title: media.title,
      season: media.season ?? null,
      episode: media.episode ?? null,
      type: media.type || 'movie',
      summary: summary || '',
      videos: videos || [],
      reviews: reviews || null,
    });
    const saved = $(screen, '.saved-note');
    if (saved) saved.hidden = false;
  }
  const failure = [sum, vids].find((r) => r.status === 'rejected');
  if (failure) showError(failure.reason, failure.reason?.kind === 'missing-key' ? {} : { retry: () => runSearch(media) });
}

function fillSummary(screen, summary, failed) {
  const card = $(screen, '.card-summary');
  const text = $(card, '.summary-text');
  card.classList.remove('is-loading');
  if (summary) {
    text.textContent = summary;
    text.dataset.filled = '';
  } else {
    text.textContent = failed ? 'The AI summary couldn’t be written for this search.' : 'No summary was saved for this search.';
    text.classList.add('is-muted');
  }
  requestAnimationFrame(() => syncMoreButtons(screen));
}

function videoTile(v, i, featured = false) {
  return `
    <a class="clip ${featured ? 'clip--featured' : ''}" data-vid="${i}" href="https://www.youtube.com/watch?v=${encodeURIComponent(v.id)}" target="_blank" rel="noopener">
      <span class="clip-thumb"><img src="${esc(v.thumb)}" alt="" loading="lazy"><span class="clip-play">${ic('play_arrow')}</span></span>
      <span class="clip-title">${esc(v.title)}</span>
    </a>`;
}

function fillVideos(screen, videos, { failed = false, missingKey = false } = {}) {
  const section = $(screen, '.clips');
  const grid = $(section, '.clip-grid');
  const btn = $(section, '[data-toggle="clips"]');
  if (videos && videos.length) {
    grid.innerHTML = videos.map((v, i) => videoTile(v, i, i === 0)).join('');
    // Plain click plays inside prevueR; Cmd/Ctrl/middle-click still opens a YouTube tab.
    grid.onclick = (e) => {
      const a = e.target.closest('[data-vid]');
      if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault();
      openPlayer(videos[Number(a.dataset.vid)]);
    };
    const hidden = Math.max(0, videos.length - CLIPS_COLLAPSED);
    btn.hidden = hidden === 0;
    btn.dataset.more = String(hidden);
    btn.querySelector('.lbl').textContent = `Show ${hidden} more`;
    return;
  }
  btn.hidden = true;
  let note = 'No trailers or clips found for this title.';
  if (missingKey) note = 'Add a YouTube key in <button class="link" data-go="settingsApi">Settings › API keys</button> to see trailers and clips here.';
  else if (failed) note = 'Trailers and clips couldn’t be loaded.';
  grid.innerHTML = `<p class="note">${note}</p>`;
}

// Critic score from Rotten Tomatoes and fan rating from Letterboxd, as stubs under the title.
// The consensus and critic quotes live in the open summary.
const sourceLogo = (name) => `<img class="stub-logo" src="${asset(`logo-${name}.png`)}" alt="">`;
const scoreStub = (logoName, value, label) =>
  `<span class="stub stub--score" aria-label="${esc(label)}">${sourceLogo(logoName)}<span class="stub-value">${value}</span></span>`;

function fillReviews(screen, reviews, error = null) {
  const scores = $(screen, '.scores');
  const panel = $(screen, '.rt-reviews');
  scores.classList.remove('is-loading');
  if (!reviews) {
    scores.innerHTML = error ? stub('', 'Scores unavailable', `title="${esc(error.message || 'request failed')}"`) : '';
    scores.hidden = !error;
    return;
  }
  const rtLabel = `Rotten Tomatoes${reviews.label ? ` · ${reviews.label}` : ''}`;
  const parts = [];
  if (reviews.tomatometer != null) {
    parts.push(`<button class="stub-btn" data-action="reviews" title="${esc(rtLabel)} critic score. Show the critics’ reviews">${scoreStub('rottentomatoes', `${reviews.tomatometer}%`, `${rtLabel} critic score ${reviews.tomatometer}%`)}</button>`);
  }
  if (reviews.fan?.rating != null) {
    const r = reviews.fan.rating.toFixed(1);
    parts.push(`<a class="stub-btn" href="${esc(reviews.fan.url)}" target="_blank" rel="noopener" title="Letterboxd fan rating, out of 5. Open on Letterboxd">${scoreStub('letterboxd', `${r}<span class="stub-of">/5</span>`, `Letterboxd fan rating ${r} out of 5`)}</a>`);
  } else if (reviews.audience != null) {
    // Letterboxd covers films; for shows, fall back to Rotten Tomatoes' audience score.
    parts.push(`<span class="stub-btn" title="${esc(rtLabel)} audience score">${stub('Audience', `${reviews.audience}%`)}</span>`);
  }
  scores.hidden = !parts.length;
  scores.innerHTML = parts.join('');

  const hasPanel = reviews.consensus || reviews.quotes?.length;
  const quotes = (reviews.quotes || []).map((q) => `<blockquote class="quote"><p>“${esc(q.text)}”</p>${q.critic ? `<cite>${esc(q.critic)}</cite>` : ''}</blockquote>`).join('');
  panel.innerHTML = hasPanel
    ? `<h3 class="rt-heading">${sourceLogo('rottentomatoes')}${esc(rtLabel)}</h3>
       ${reviews.consensus ? `<p class="rt-consensus">${esc(reviews.consensus)}</p>` : ''}
       ${quotes}
       ${/^https:\/\/www\.rottentomatoes\.com\//.test(reviews.url || '') ? `<a class="link rt-link" href="${esc(reviews.url)}" target="_blank" rel="noopener">Read more on Rotten Tomatoes${ic('open_in_new')}</a>` : ''}`
    : '';
  const card = $(screen, '.card-summary');
  const open = $(scores, '[data-action="reviews"]');
  if (open && hasPanel) {
    open.onclick = () => {
      if (!card.classList.contains('is-open')) $(card, '[data-toggle="summary"]').click();
      panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    };
    card.dataset.hasReviews = '';
  }
  requestAnimationFrame(() => syncMoreButtons(screen));
}

// "Read more" only shows when there's something hidden, which depends on the panel width.
function syncMoreButtons(screen = app.firstElementChild) {
  if (!screen) return;
  const card = $(screen, '.card-summary:not(.is-open)');
  if (!card) return;
  const text = $(card, '.summary-text');
  const btn = $(card, '[data-toggle="summary"]');
  const clipped = text.scrollHeight > text.clientHeight + 1;
  btn.hidden = !(('filled' in text.dataset && clipped) || 'hasReviews' in card.dataset);
}

function resultBody(media, { meta = '' } = {}) {
  const t = typeOf(media.type);
  const code = episodeCode(media);
  return `
    <div class="body scroll result-body">
      <section class="title-block">
        <p class="eyebrow">${ic(t.icon)}${media.type ? t.label : 'Preview'}${meta ? ` · ${esc(meta)}` : ''}</p>
        <h1 class="media-title">${esc(media.title)}</h1>
        <div class="title-stubs">
          ${code !== 'N/A' ? stub('', esc(code)) : ''}
          <div class="scores is-loading">${scoreStub('rottentomatoes', '··', 'Loading critic score')}${scoreStub('letterboxd', '··', 'Loading fan rating')}</div>
        </div>
      </section>
      <section class="card card-summary is-loading" aria-busy="true">
        <h2 class="section-title">Summary</h2>
        <p class="summary-text">Writing your summary…</p>
        <div class="rt-reviews"></div>
        <button class="btn btn-ghost btn-sm more-btn" data-toggle="summary" aria-expanded="false" hidden>${ic('expand_more')}<span class="lbl">Read more</span></button>
      </section>
      <section class="clips">
        <h2 class="section-title">Trailers and clips</h2>
        <div class="clip-grid">
          <span class="clip clip--featured is-loading"><span class="clip-thumb"></span></span>
          <span class="clip is-loading"><span class="clip-thumb"></span></span>
          <span class="clip is-loading"><span class="clip-thumb"></span></span>
        </div>
        <button class="btn btn-secondary btn-block more-clips" data-toggle="clips" aria-expanded="false" hidden><span class="lbl">Show more</span></button>
      </section>
      <button class="btn btn-secondary btn-block watched-btn" data-action="watched" aria-pressed="false">${ic('visibility')}<span class="lbl">Mark as watched</span></button>
      <p class="saved-note" hidden>${ic('check')}Saved to <button class="link" data-go="history">History</button></p>
    </div>`;
}

// "Mark as watched" keeps prevueR's own Watched list (lib/watched.js).
async function wireWatched(node, media) {
  const btn = $(node, '[data-action="watched"]');
  const paint = (on) => {
    btn.setAttribute('aria-pressed', String(on));
    $(btn, '.lbl').textContent = on ? 'Watched' : 'Mark as watched';
    $(btn, 'use').setAttribute('href', `${asset('icons.svg')}#i-${on ? 'check' : 'visibility'}`);
  };
  paint(await isWatched(media));
  btn.addEventListener('click', async () => paint(await toggleWatched(media)));
}

function wireResultToggles(node) {
  $(node, '[data-toggle="summary"]').addEventListener('click', (e) => {
    const card = $(node, '.card-summary');
    const open = card.classList.toggle('is-open');
    $(e.currentTarget, '.lbl').textContent = open ? 'Show less' : 'Read more';
    e.currentTarget.setAttribute('aria-expanded', String(open));
  });
  $(node, '[data-toggle="clips"]').addEventListener('click', (e) => {
    const section = $(node, '.clips');
    const open = section.classList.toggle('is-open');
    $(e.currentTarget, '.lbl').textContent = open ? 'Show fewer' : `Show ${e.currentTarget.dataset.more} more`;
    e.currentTarget.setAttribute('aria-expanded', String(open));
  });
}

// ---------- Home (hub) ----------
screens.home = async () =>
  el(`
    <main class="screen">
      ${topbar({ end: settingsBtn() })}
      <div class="body hub-body">
        <div class="hub-brand">
          ${logo('logo-hub')}
          <h1 class="hub-name">prevueR</h1>
          <p class="hub-tagline">Recap &amp; watch with friends</p>
        </div>
        <nav class="choices" aria-label="Choose what to do">
          <button class="choice choice--primary" data-go="search">
            <span class="choice-icon">${ic('search')}</span>
            <span class="choice-text"><span class="choice-title">prevueSearch</span><span class="choice-sub">Summaries, scores and trailers for any title</span></span>
            ${ic('chevron_right', 'choice-chevron')}
          </button>
          <button class="choice" data-go="party">
            <span class="choice-icon">${ic('celebration')}</span>
            <span class="choice-text"><span class="choice-title">vueParty</span><span class="choice-sub">Watch in sync and chat with friends</span></span>
            ${ic('chevron_right', 'choice-chevron')}
          </button>
        </nav>
      </div>
      ${supportFooter()}
    </main>`);

// ---------- vueParty ----------
// One party at a time per side panel. The session (Firebase stream + heartbeat) lives here at
// module level so it survives moving between screens; only Leave ends it.
const party = { session: null, view: null, tabId: null, link: '', name: '', onView: null, lastApplied: null };

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab || null;
}

const STEPS = ['Name', 'Invite', 'Watch'];
const steps = (current) => `
  <ol class="steps" aria-label="Step ${current} of ${STEPS.length}">
    ${STEPS.map((s, i) => {
      const n = i + 1;
      const state = n < current ? 'is-done' : n === current ? 'is-current' : '';
      return `<li class="${state}" ${n === current ? 'aria-current="step"' : ''}><span class="step-dot">${n < current ? ic('check') : n}</span>${s}</li>`;
    }).join('')}
  </ol>`;

const partyHero = (title, text) => `
  <div class="party-hero">
    <span class="party-badge">${ic('celebration')}</span>
    <h1 class="page-title">${title}</h1>
    <p class="page-text">${text}</p>
  </div>`;

screens.party = async () => {
  const active = await getActiveParty();
  if (active) return screens.partyChat({ ...active, resume: true });
  const node = el(`
    <main class="screen">
      ${topbar({ back: 'home', title: 'vueParty' })}
      <div class="body scroll">
        ${steps(1)}
        ${partyHero('Start a watch party', 'Open the movie or show in this tab, then give your party a name.')}
        <form class="stack" novalidate>
          <div class="field">
            <label class="field-label" for="f-party">Party name</label>
            <input class="input" id="f-party" name="party" placeholder="Friday movie night" autocomplete="off" maxlength="60" autofocus>
            <p class="field-msg" role="status"></p>
          </div>
          <button class="btn btn-primary btn-block" data-action="next">Next${ic('arrow_forward')}</button>
        </form>
      </div>
    </main>`);
  const form = $(node, 'form');
  const status = $(node, '.field-msg');
  const btn = $(node, '[data-action="next"]');
  const field = $(node, '.field');
  const next = async (e) => {
    e.preventDefault();
    const name = form.party.value.trim();
    field.classList.toggle('is-invalid', !name);
    if (!name) {
      status.textContent = 'Give your party a name first';
      form.party.focus();
      return;
    }
    const tab = await activeTab();
    if (!tab || !/^https?:/.test(tab.url || '')) {
      field.classList.add('is-invalid');
      status.textContent = 'Open the movie or show in this tab first, then press Next';
      return;
    }
    if (!firebaseConfigured()) {
      showError(new PrevueRError('vueParty isn’t set up yet. Add your Firebase config in lib/config.js (see the README).', { service: 'vueParty' }));
      return;
    }
    btn.disabled = true;
    status.textContent = 'Creating your party…';
    try {
      const id = await createParty({ name, url: tab.url });
      const active = { id, name, link: partyLink(tab.url, id), tabId: tab.id };
      await setActiveParty(active);
      go('partyShare', active);
    } catch (err) {
      btn.disabled = false;
      status.textContent = '';
      showError(err, { retry: () => btn.click() });
    }
  };
  form.addEventListener('submit', next);
  form.addEventListener('input', () => {
    field.classList.remove('is-invalid');
    status.textContent = '';
  });
  return node;
};

async function copyText(text, input) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    input?.select();
    return document.execCommand('copy');
  }
}

screens.partyShare = async ({ id, name, link, tabId }) => {
  const node = el(`
    <main class="screen">
      ${topbar({ back: 'home', title: 'vueParty' })}
      <div class="body scroll">
        ${steps(2)}
        ${partyHero(`Invite friends to “${esc(name)}”`, 'Friends need prevueR installed. The link opens this page and invites them in.')}
        <div class="stack">
          <div class="field">
            <label class="field-label" for="f-link">Party link</label>
            <div class="input-group">
              <input class="input" id="f-link" name="link" value="${esc(link)}" readonly>
              <button class="btn btn-secondary btn-sm" data-action="copy">${ic('content_copy')}<span class="lbl">Copy</span></button>
            </div>
          </div>
          <button class="btn btn-primary btn-block" data-action="start">Start party chat${ic('arrow_forward')}</button>
        </div>
      </div>
    </main>`);
  const input = $(node, '[name="link"]');
  input.addEventListener('focus', () => input.select());
  $(node, '[data-action="copy"]').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    const ok = await copyText(link, input);
    b.classList.toggle('is-done', ok);
    $(b, '.lbl').textContent = ok ? 'Copied' : 'Press ⌘C';
    $(b, 'use').setAttribute('href', `${asset('icons.svg')}#i-${ok ? 'check' : 'content_copy'}`);
    setTimeout(() => {
      b.classList.remove('is-done');
      $(b, '.lbl').textContent = 'Copy';
      $(b, 'use').setAttribute('href', `${asset('icons.svg')}#i-content_copy`);
    }, 1800);
  });
  $(node, '[data-action="start"]').addEventListener('click', () => go('partyChat', { id, name, link, tabId }));
  return node;
};

// Content-script helpers: the party is bound to one tab, whose <video> we keep in sync.
const tabMessage = (msg) => chrome.tabs.sendMessage(party.tabId, msg).catch(() => null);

async function applyRemotePlayback(pb) {
  if (!party.session || !pb || pb.by === party.session.uid) return;
  const key = `${pb.state}@${pb.time}@${pb.at}`;
  if (party.lastApplied === key) return;
  party.lastApplied = key;
  const time = party.session.expectedTime(pb);
  // Netflix's player crashes if <video>.currentTime is set directly; seek through its own API.
  let seek = true;
  try {
    const tab = await chrome.tabs.get(party.tabId);
    if (/(^|\.)netflix\.com$/.test(new URL(tab.url).hostname)) {
      seek = false;
      await chrome.scripting.executeScript({
        target: { tabId: party.tabId },
        world: 'MAIN',
        args: [Math.round(time * 1000)],
        func: (ms) => {
          const vp = window.netflix?.appContext?.state?.playerApp?.getAPI?.().videoPlayer;
          const p = vp?.getVideoPlayerBySessionId?.(vp.getAllPlayerSessionIds()[0]);
          if (p && Math.abs(p.getCurrentTime() - ms) > 1500) p.seek(ms);
        },
      });
    }
  } catch { /* tab closed or not scriptable */ }
  await tabMessage({ type: 'party:apply', state: pb.state, time, seek });
}

async function attachTab() {
  const res = await tabMessage({ type: 'party:attach' });
  party.onSync?.(!!res?.hasVideo);
  // Late joiners jump straight to where the party is.
  if (res?.hasVideo && party.view?.playback) {
    party.lastApplied = null;
    applyRemotePlayback(party.view.playback);
  }
}

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type !== 'party:local' || !party.session || sender.tab?.id !== party.tabId) return;
  party.session.setPlayback(msg).catch(() => {});
});

chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (party.session && tabId === party.tabId && info.status === 'complete') attachTab();
});

async function startParty({ id, name, link, tabId }) {
  if (party.session?.id === id) {
    await attachTab(); // back on the chat screen: refresh the sync status
    return;
  }
  party.session?.close();
  Object.assign(party, { session: null, view: null, tabId, link, name, lastApplied: null });
  const session = await connectParty(id, {
    nickname: settings.partyName,
    onUpdate: (view) => {
      party.view = view;
      party.onView?.(view);
      applyRemotePlayback(view.playback);
    },
    onError: (err) => showError(err),
  });
  party.session = session;
  await attachTab();
}

async function leaveParty() {
  await tabMessage({ type: 'party:detach' });
  await party.session?.leave();
  Object.assign(party, { session: null, view: null, tabId: null, onView: null, onSync: null });
  await clearActiveParty();
}

screens.partyChat = async ({ id, name, link, tabId }) => {
  settings = await getSettings();
  const node = el(`
    <main class="screen chat-screen">
      <header class="topbar chat-hdr">
        ${iconButton('arrow_back', 'data-go="home"', 'Back to Home (you stay in the party)')}
        <div class="chat-head">
          <p class="chat-name" title="${esc(name)}">${esc(name)}</p>
          <p class="chat-sub"><span class="live-dot" aria-hidden="true"></span><span class="chat-members">Connecting…</span><span class="chat-sep" aria-hidden="true">·</span><span class="chat-sync">Looking for the video…</span></p>
        </div>
        ${iconButton('link', 'data-action="copy"', 'Copy invite link')}
        <button class="btn btn-secondary btn-sm chat-leave" data-action="leave">${ic('logout')}Leave</button>
      </header>
      <div class="chat-log scroll" role="log" aria-live="polite" aria-label="Party chat">
        <p class="msg-system chat-start">You’re in ${name ? `“${esc(name)}”` : 'the party'}. Play, pause and seek on the party tab stay in sync for everyone.</p>
      </div>
      <footer class="chat-compose">
        <div class="chat-quick" role="group" aria-label="Send a reaction">
          ${REACTIONS.map(([key, emoji]) => `<button class="chat-emoji" data-send="${key}" aria-label="Send ${emoji}">${emoji}</button>`).join('')}
        </div>
        <form class="chat-form">
          <input class="input" name="text" maxlength="${MAX_MESSAGE}" placeholder="Message the party" aria-label="Message" autocomplete="off">
          <button class="icon-btn icon-btn--primary chat-send" aria-label="Send">${ic('send')}</button>
        </form>
      </footer>
      <div class="modal chat-name-gate" hidden>
        <form class="dialog chat-name-card">
          <h2 class="dialog-title">What should friends call you?</h2>
          <p class="dialog-msg">Your name shows next to your messages.</p>
          <input class="input" name="nick" maxlength="24" placeholder="Your name" aria-label="Your name" autocomplete="off" required>
          <button class="btn btn-primary btn-block">Join the chat</button>
        </form>
      </div>
    </main>`);

  const log = $(node, '.chat-log');
  const form = $(node, '.chat-form');
  const items = new Map(); // message id -> element

  const renderMsg = (m) => {
    if (m.kind === 'system') {
      return el(`<p class="msg-system" data-id="${esc(m.id)}">${esc(m.text)}</p>`);
    }
    return el(`
      <div class="msg ${m.mine ? 'is-mine' : ''} ${m.kind === 'emoji' ? 'is-emoji' : ''}" data-id="${esc(m.id)}">
        <p class="msg-meta">${esc(m.mine ? 'You' : m.name)} · ${esc(new Date(m.ts || Date.now()).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))}</p>
        <div class="msg-bubble" tabindex="0">${esc(m.text)}</div>
        <div class="msg-picker" role="group" aria-label="React">
          ${REACTIONS.map(([key, emoji]) => `<button data-react="${key}" aria-label="React ${emoji}">${emoji}</button>`).join('')}
        </div>
        <div class="msg-reactions"></div>
      </div>`);
  };
  const reactionsHtml = (m) =>
    m.reactions.map((r) => `<button class="chip ${r.mine ? 'is-mine' : ''}" data-react="${r.key}" aria-pressed="${r.mine}">${r.emoji} <span class="num">${r.count}</span></button>`).join('');

  const render = (view) => {
    const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
    for (const m of view.messages) {
      let item = items.get(m.id);
      if (!item) {
        item = renderMsg(m);
        items.set(m.id, item);
        log.appendChild(item);
      }
      const chips = $(item, '.msg-reactions');
      if (chips) {
        const html = reactionsHtml(m);
        if (chips.dataset.html !== html) {
          chips.innerHTML = html;
          chips.dataset.html = html;
        }
      }
    }
    const online = view.members.filter((x) => x.online);
    $(node, '.chat-members').textContent = `${online.length} watching`;
    $(node, '.chat-members').title = online.map((x) => x.name).join(', ');
    node.classList.add('is-live');
    if (atBottom) log.scrollTop = log.scrollHeight;
  };

  log.addEventListener('click', (e) => {
    const b = e.target.closest('[data-react]');
    if (b) {
      const msg = b.closest('.msg');
      party.session?.react(msg.dataset.id, b.dataset.react).catch(showError);
      if (b.closest('.msg-picker')) {
        msg.classList.remove('is-picking');
        b.blur(); // :focus-within would keep the picker open
      }
      return;
    }
    const bubble = e.target.closest('.msg-bubble');
    if (bubble) bubble.closest('.msg').classList.toggle('is-picking'); // tap-to-react for touch/keyboard
  });
  $$(node, '[data-send]').forEach((b) => b.addEventListener('click', () => party.session?.sendEmoji(b.dataset.send).catch(showError)));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = form.text.value;
    if (!text.trim() || !party.session) return;
    form.text.value = '';
    await party.session.send(text).catch((err) => {
      form.text.value = text; // keep the message so it can be sent again
      showError(err);
    });
  });
  $(node, '[data-action="copy"]').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    const ok = await copyText(link);
    $(b, 'use').setAttribute('href', `${asset('icons.svg')}#i-${ok ? 'check' : 'link'}`);
    b.title = ok ? 'Link copied' : 'Copy invite link';
    setTimeout(() => {
      $(b, 'use').setAttribute('href', `${asset('icons.svg')}#i-link`);
      b.title = 'Copy invite link';
    }, 1500);
  });
  $(node, '[data-action="leave"]').addEventListener('click', async () => {
    await leaveParty();
    go('party');
  });

  party.onView = (view) => {
    if (node.isConnected) render(view);
  };
  party.onSync = (found) => {
    $(node, '.chat-sync').textContent = found ? 'Video synced' : 'No video on the party tab yet';
    node.classList.toggle('is-synced', found);
  };

  const connect = async () => {
    try {
      await startParty({ id, name, link, tabId });
      if (party.view) render(party.view);
      form.text.focus();
    } catch (err) {
      showError(err, { retry: connect });
    }
  };

  if (settings.partyName) {
    setTimeout(connect, 0);
  } else {
    // First party: ask for a display name before joining.
    const gate = $(node, '.chat-name-gate');
    gate.hidden = false;
    const nameForm = $(gate, 'form');
    setTimeout(() => nameForm.nick.focus(), 0);
    nameForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nick = nameForm.nick.value.trim().slice(0, 24);
      if (!nick) return;
      settings = await saveSettings({ partyName: nick });
      gate.hidden = true;
      connect();
    });
  }
  return node;
};

// A friend clicked "Join party" on an invite link (see background.js / content/party.js).
async function takePendingJoin() {
  const { pendingJoin } = await chrome.storage.session.get('pendingJoin');
  if (!pendingJoin) return false;
  await chrome.storage.session.remove('pendingJoin');
  if (party.session) await leaveParty();
  let link = '';
  try {
    link = partyLink((await chrome.tabs.get(pendingJoin.tabId)).url, pendingJoin.partyId);
  } catch { /* tab gone */ }
  let name = 'vueParty';
  try {
    name = (await partyMeta(pendingJoin.partyId))?.name || name;
  } catch { /* shown as an error once we connect */ }
  const active = { id: pendingJoin.partyId, name, link, tabId: pendingJoin.tabId };
  await setActiveParty(active);
  await go('partyChat', active);
  return true;
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && changes.pendingJoin?.newValue) takePendingJoin();
});

// ---------- prevueSearch ----------
screens.search = async () => {
  settings = await getSettings();
  const historyCount = (await getHistory()).length;
  const watchedCount = (await listWatched()).length;
  const node = el(`
    <main class="screen">
      ${topbar({ back: 'home', title: 'prevueSearch' })}
      <div class="body scroll">
        <form class="stack search-form" role="search" novalidate>
          <div class="field">
            <label class="field-label" for="f-q">What do you want to preview?</label>
            <div class="search-field">
              ${ic('search')}
              <input class="input" id="f-q" type="search" name="q" placeholder="Movie, show or game" autocomplete="off" autofocus>
            </div>
            <p class="field-hint">Add a season and episode, like Severance S1E1</p>
          </div>
          <button class="btn btn-primary btn-block" type="submit" disabled>Search</button>
        </form>
        <div class="or" role="separator"><span>or</span></div>
        <button class="btn btn-secondary btn-block" data-go="create">${ic('manage_search')}Auto Search this tab</button>
        <h2 class="group-title">Your lists</h2>
        <ul class="list">
          <li><button class="row" data-go="history">
            <span class="row-lead">${ic('history')}</span>
            <span class="row-text"><span class="row-title">History</span><span class="row-meta">${historyCount ? `${historyCount} ${historyCount === 1 ? 'search' : 'searches'}` : 'No searches yet'}</span></span>
            ${ic('chevron_right', 'row-chevron')}
          </button></li>
          <li><button class="row" data-go="watched">
            <span class="row-lead">${ic('visibility')}</span>
            <span class="row-text"><span class="row-title">Watched</span><span class="row-meta">${watchedCount ? `${watchedCount} ${watchedCount === 1 ? 'title' : 'titles'}` : 'Nothing marked yet'}</span></span>
            ${ic('chevron_right', 'row-chevron')}
          </button></li>
        </ul>
      </div>
    </main>`);
  const form = $(node, 'form');
  const submit = $(form, '[type="submit"]');
  form.q.addEventListener('input', () => (submit.disabled = !form.q.value.trim()));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = form.q.value.trim();
    if (!q) return;
    const p = parseQuery(q);
    runSearch({ title: p.title || q, season: p.season, episode: p.episode, type: p.type });
  });
  return node;
};

// ---------- Auto Search (Create Search) ----------
// Type comes first because it decides whether season and episode apply at all.
screens.create = async () => {
  const node = el(`
    <main class="screen">
      ${topbar({ back: 'search', title: 'Auto Search' })}
      <div class="body scroll">
        <div class="autofill-bar" role="status">
          <span class="autofill-icon">${ic('manage_search')}</span>
          <span class="autofill-text">Reading this tab…</span>
          <button type="button" class="btn btn-ghost btn-sm" data-action="autofill">${ic('refresh')}Read again</button>
        </div>
        <form class="stack" novalidate>
          <div class="field field-title">
            <label class="field-label" for="f-title">Title</label>
            <input class="input" id="f-title" name="title" placeholder="Movie, show or game" autocomplete="off">
            <p class="field-msg"></p>
          </div>
          <div class="field field-type">
            <span class="field-label" id="type-label">Type</span>
            <div class="seg" role="radiogroup" aria-labelledby="type-label">
              ${Object.entries(TYPE).map(([k, t]) => `<button type="button" class="seg-opt" role="radio" data-type="${k}" aria-checked="${k === 'movie'}">${ic(t.icon)}${t.label}</button>`).join('')}
            </div>
          </div>
          <div class="field-row" data-episode hidden>
            <div class="field field-season">
              <label class="field-label" for="f-season">Season</label>
              <input class="input" id="f-season" name="season" type="number" min="0" inputmode="numeric" placeholder="All">
            </div>
            <div class="field field-episode">
              <label class="field-label" for="f-episode">Episode</label>
              <input class="input" id="f-episode" name="episode" type="number" min="0" inputmode="numeric" placeholder="All">
            </div>
            <p class="field-hint field-row-hint">Leave both blank to preview the whole show</p>
            <p class="field-msg field-row-msg"></p>
          </div>
          <button type="submit" class="btn btn-primary btn-block">Search</button>
        </form>
      </div>
    </main>`);

  const form = $(node, 'form');
  const status = $(node, '.autofill-text');
  const bar = $(node, '.autofill-bar');
  const epRow = $(node, '[data-episode]');
  const state = { type: 'movie' };

  const setType = (type) => {
    state.type = type;
    $$(form, '.seg-opt').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.type === type)));
    epRow.hidden = type !== 'tv';
  };
  $$(form, '.seg-opt').forEach((b) => b.addEventListener('click', () => setType(b.dataset.type)));
  form.addEventListener('input', (e) => {
    const f = e.target.closest('.field, .field-row');
    f?.classList.remove('is-invalid');
    $$(f || form, '.field-msg').forEach((m) => (m.textContent = ''));
  });

  const autofill = async () => {
    bar.classList.add('is-busy');
    bar.classList.remove('is-empty');
    status.textContent = 'Reading this tab…';
    const media = await detectFromActiveTab();
    bar.classList.remove('is-busy');
    if (!media) {
      bar.classList.add('is-empty');
      status.textContent = 'Nothing to fill in from this tab. Type the title below.';
      form.title.focus();
      return;
    }
    form.title.value = media.title;
    setType(media.type || (media.season != null || media.episode != null ? 'tv' : 'movie'));
    form.season.value = media.season ?? '';
    form.episode.value = media.episode ?? '';
    status.textContent = media.source === 'cache' ? 'Filled in from the last title prevueR found' : `Filled in from ${media.source}`;
  };
  $(node, '[data-action="autofill"]').addEventListener('click', autofill);

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const title = form.title.value.trim();
    const num = (f) => {
      const v = form[f].value.trim();
      return v === '' ? null : Number(v);
    };
    const tv = state.type === 'tv';
    const season = tv ? num('season') : null;
    const episode = tv ? num('episode') : null;
    let ok = true;
    if (!title) {
      ok = false;
      $(form, '.field-title').classList.add('is-invalid');
      $(form, '.field-title .field-msg').textContent = 'Enter a title to search';
    }
    if (tv && episode != null && season == null) {
      ok = false;
      epRow.classList.add('is-invalid');
      $(form, '.field-row-msg').textContent = 'Add the season for this episode';
    }
    if (!ok) {
      $(form, '.is-invalid input')?.focus();
      return;
    }
    runSearch({ title, season, episode, type: state.type });
  });

  setTimeout(autofill, 0);
  return node;
};

// ---------- Search Result ----------
screens.result = async ({ media }) => {
  const node = el(`
    <main class="screen">
      ${topbar({
        back: 'search',
        end: null,
        center: `<form class="search-field search-field--bar" role="search">${ic('search')}<input class="input" type="search" name="q" value="${esc(describe(media))}" aria-label="Search again" autocomplete="off"></form>`,
      })}
      ${resultBody(media)}
    </main>`);
  wireResultToggles(node);
  wireWatched(node, media);
  $(node, 'form').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = e.currentTarget.q.value.trim();
    if (!q) return;
    const p = parseQuery(q);
    const sameTitle = p.title.toLowerCase() === media.title.toLowerCase();
    runSearch({ title: p.title || q, season: p.season, episode: p.episode, type: p.type || (sameTitle ? media.type : null) });
  });
  return node;
};

// ---------- Past Search ----------
screens.past = async ({ id, from = 'history' }) => {
  const entry = await getHistoryEntry(id);
  if (!entry) return screens.history();
  const node = el(`
    <main class="screen">
      ${topbar({ back: from, title: 'From your History', end: iconButton('refresh', 'data-action="again"', 'Search again for fresh results') })}
      ${resultBody(entry, { meta: `Searched ${shortDate(entry.date)}` })}
    </main>`);
  wireResultToggles(node);
  wireWatched(node, entry);
  fillSummary(node, entry.summary, false);
  fillVideos(node, entry.videos, {});
  fillReviews(node, entry.reviews || null);
  $(node, '[data-action="again"]').addEventListener('click', () =>
    runSearch({ title: entry.title, season: entry.season, episode: entry.episode, type: entry.type }),
  );
  return node;
};

// ---------- History (recent) ----------
screens.history = async () => {
  const all = await getHistory();
  const items = all.slice(0, HISTORY_PREVIEW_ROWS);
  const node = el(`
    <main class="screen">
      ${topbar({ back: 'search', title: 'History' })}
      <div class="body scroll">
        ${items.length
          ? `<h2 class="group-title">Recent searches</h2><ul class="list">${items.map((it, i) => mediaRow(it, i)).join('')}</ul>
             ${all.length > items.length ? `<button class="btn btn-secondary btn-block" data-go="fullHistory">See all ${all.length} searches</button>` : ''}`
          : emptyState('history', 'No searches yet', 'Every title you preview is saved here, with its summary and clips.', '<button class="btn btn-primary" data-go="search">Search a title</button>')}
      </div>
    </main>`);
  $$(node, '[data-view]').forEach((b) =>
    b.addEventListener('click', () => go('past', { id: items[Number(b.dataset.view)].id, from: 'history' })),
  );
  return node;
};

// ---------- Full History ----------
screens.fullHistory = async () => {
  const items = await getHistory();
  const node = el(`
    <main class="screen">
      ${topbar({ back: 'history', title: 'All searches' })}
      <div class="body scroll">
        ${items.length
          ? groupedRows(items, 'Searched')
          : emptyState('history', 'No searches yet', 'Search a title to start your history.', '<button class="btn btn-primary" data-go="search">Search a title</button>')}
      </div>
    </main>`);
  $$(node, '[data-view]').forEach((b) =>
    b.addEventListener('click', () => go('past', { id: items[Number(b.dataset.view)].id, from: 'fullHistory' })),
  );
  return node;
};

// ---------- Watched (prevueR's own list, kept on this device) ----------
screens.watched = async () => {
  const items = await listWatched();
  const node = el(`
    <main class="screen">
      ${topbar({ back: 'search', title: 'Watched' })}
      <div class="body scroll">
        ${items.length
          ? `<p class="list-caption">Pick a title to preview it again</p>${groupedRows(items, 'Watched')}`
          : emptyState('visibility', 'Nothing marked yet', 'Open any preview and choose Mark as watched. Your list stays on this device.', '<button class="btn btn-primary" data-go="search">Search a title</button>')}
      </div>
    </main>`);
  $$(node, '[data-view]').forEach((b) =>
    b.addEventListener('click', () => {
      const it = items[Number(b.dataset.view)];
      runSearch({ title: it.title, season: it.season, episode: it.episode, type: it.type });
    }),
  );
  return node;
};

// ---------- Settings ----------
function settingsFrame({ title, body, back = 'settings' }) {
  return el(`
    <main class="screen">
      ${topbar({ back, title, end: '' })}
      <div class="body scroll">${body}</div>
    </main>`);
}

function formatShortcut(s) {
  if (!s) return '';
  const map = { '⇧': 'Shift', '⌘': 'Cmd', '⌥': 'Option', '⌃': 'Ctrl' };
  const parts = /[⇧⌘⌥⌃]/.test(s) ? [...s].map((c) => map[c] || c) : s.split('+');
  return parts.map((p) => p.trim()).filter(Boolean);
}
const keycaps = (parts) => (parts.length ? parts.map((p) => `<kbd>${esc(p)}</kbd>`).join('') : 'Not set');

async function currentShortcut() {
  try {
    const cmds = await chrome.commands.getAll();
    return cmds.find((c) => c.name === OPEN_COMMAND)?.shortcut || '';
  } catch {
    return '';
  }
}

screens.settings = async () => {
  settings = await getSettings();
  const shortcut = formatShortcut(await currentShortcut());
  const provider = (PROVIDERS[settings.aiProvider] || PROVIDERS.localai).label.replace(' (default)', '');
  const keyMeta = [
    `AI: ${builtIn.ai && !settings.useOwnAi ? 'included' : provider}`,
    settings.youtubeKey ? 'YouTube added' : builtIn.youtube ? 'YouTube included' : 'No YouTube key',
  ].join(' · ');
  const row = (to, icon, title, meta) => `
    <li><button class="row" data-go="${to}">
      <span class="row-lead">${ic(icon)}</span>
      <span class="row-text"><span class="row-title">${title}</span>${meta ? `<span class="row-meta">${meta}</span>` : ''}</span>
      ${ic('chevron_right', 'row-chevron')}
    </button></li>`;
  let version = '';
  try { version = chrome.runtime.getManifest().version; } catch { /* not in an extension page */ }
  const node = el(`
    <main class="screen">
      ${topbar({ back: 'home', title: 'Settings', end: '' })}
      <div class="body scroll">
        <ul class="list">
          ${row('settingsApi', 'key', 'API keys', esc(keyMeta))}
          ${row('settingsAppearance', 'contrast', 'Appearance', settings.theme === 'dark' ? 'Dark' : 'Light')}
          ${row('settingsShortcut', 'keyboard', 'Shortcut', `<span class="keys">${keycaps(shortcut)}</span>`)}
        </ul>
        <ul class="list">
          ${row('settingsPrivacy', 'lock', 'Privacy', 'Keys and history stay on this device')}
          ${row('settingsSupport', 'help', 'Support and FAQ', '')}
        </ul>
        <div class="about">
          ${logo('logo-about')}
          <p class="about-text"><span class="about-name">prevueR</span>${version ? `<span class="about-version">Version ${esc(version)}</span>` : ''}</p>
        </div>
      </div>
      ${supportFooter()}
    </main>`);
  return node;
};

// Shared by Settings › API keys and the first-launch Welcome screen. `help` adds "get a key" links.
function apiFormHtml({ submit = 'Save', help = false, skip = false } = {}) {
  const opts = Object.entries(PROVIDERS)
    .map(([k, p]) => `<option value="${k}" ${settings.aiProvider === k ? 'selected' : ''}>${esc(p.label)}</option>`)
    .join('');
  const link = (key, label) => (help ? `<button type="button" class="link key-link" data-key-link="${key}">${label}${ic('open_in_new')}</button>` : '');
  const advancedOpen = !!(settings.aiBaseUrl || settings.aiModel);
  return `
    <form class="api-form" autocomplete="off" novalidate>
      <fieldset class="form-group">
        <legend class="group-title">AI summaries</legend>
        ${builtIn.ai ? `
        <p class="field-hint">AI summaries are included. You don’t need a key.</p>
        <label class="check"><input type="checkbox" name="useOwnAi" ${settings.useOwnAi ? 'checked' : ''}><span>Use my own AI provider instead</span></label>` : ''}
        <div class="own-ai stack">
        <div class="field">
          <label class="field-label" for="f-provider">Provider</label>
          <div class="select-wrap"><select class="input" id="f-provider" name="aiProvider">${opts}</select>${ic('expand_more')}</div>
        </div>
        <div class="field">
          <label class="field-label" for="f-aikey">API key</label>
          <input class="input" id="f-aikey" name="aiKey" type="password" value="${esc(settings.aiKey)}" spellcheck="false">
          <p class="field-hint" data-ai-hint></p>
          ${link('ai', 'Get an AI key')}
        </div>
        <details class="advanced" ${advancedOpen ? 'open' : ''}>
          <summary>${ic('expand_more')}Advanced</summary>
          <div class="field" data-show="base">
            <label class="field-label" for="f-base">Server URL</label>
            <input class="input" id="f-base" name="aiBaseUrl" value="${esc(settings.aiBaseUrl)}" spellcheck="false">
          </div>
          <div class="field">
            <label class="field-label" for="f-model">Model</label>
            <input class="input" id="f-model" name="aiModel" placeholder="Picked automatically" value="${esc(settings.aiModel)}" spellcheck="false">
          </div>
        </details>
        </div>
      </fieldset>
      <fieldset class="form-group">
        <legend class="group-title">Trailers and clips</legend>
        <div class="field">
          <label class="field-label" for="f-yt">YouTube API key${builtIn.youtube ? ' (optional)' : ''}</label>
          <input class="input" id="f-yt" name="youtubeKey" type="password" value="${esc(settings.youtubeKey)}" ${builtIn.youtube ? 'placeholder="Included. Paste yours to use it instead"' : ''} spellcheck="false">
          ${link('youtube', 'Get a YouTube key')}
        </div>
      </fieldset>
      <div class="form-actions">
        <p class="save-status" role="status"></p>
        <button type="submit" class="btn btn-primary btn-block">${submit}</button>
        ${skip ? '<button type="button" class="btn btn-ghost btn-block" data-action="skip">Skip for now</button>' : ''}
      </div>
    </form>`;
}

function wireApiForm(node, onSaved) {
  const form = $(node, 'form');
  const sync = () => {
    const p = PROVIDERS[form.aiProvider.value];
    form.aiKey.placeholder = p.needsKey ? 'Paste your key' : 'Optional';
    $(form, '[data-ai-hint]').textContent = p.needsKey
      ? `${p.label} needs your own API key`
      : 'Runs on your computer. No key needed unless your server asks for one.';
    const showBase = form.aiProvider.value === 'localai' || form.aiProvider.value === 'llama';
    $$(form, '[data-show="base"]').forEach((x) => (x.hidden = !showBase));
    form.aiBaseUrl.placeholder = p.base.replace(/^https?:\/\//, '');
    const aiLink = $(form, '[data-key-link="ai"]');
    if (aiLink) aiLink.firstChild.textContent = p.needsKey ? 'Get an AI key' : 'Set up LocalAI';
  };
  form.aiProvider.addEventListener('change', sync);
  sync();
  const own = form.useOwnAi; // only in builds that include AI
  const syncOwn = () => ($(form, '.own-ai').hidden = !!own && !own.checked);
  own?.addEventListener('change', syncOwn);
  syncOwn();

  $$(form, '[data-key-link]').forEach((b) =>
    b.addEventListener('click', () => {
      const k = b.dataset.keyLink;
      openTab(k === 'ai' ? PROVIDERS[form.aiProvider.value].keyUrl : KEY_LINKS[k]);
    }),
  );

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const status = $(form, '.save-status');
    status.classList.remove('is-error', 'is-ok');
    let base = form.aiBaseUrl.value.trim();
    if (base && !/^https?:\/\//.test(base)) base = `http://${base}`;
    if (base && !$(form, '.own-ai').hidden) {
      // Match patterns can't carry a port, so ask for the host; it covers every port.
      let pattern;
      try {
        const u = new URL(base);
        pattern = `${u.protocol}//${u.hostname}/*`;
      } catch {
        status.classList.add('is-error');
        status.textContent = 'That server URL isn’t valid. Try something like localhost:8080/v1';
        form.aiBaseUrl.focus();
        return;
      }
      const granted = await chrome.permissions.request({ origins: [pattern] }).catch(() => false);
      if (!granted) {
        status.classList.add('is-error');
        status.textContent = 'Chrome needs permission to reach that server. Save again and allow it.';
        return;
      }
    }
    settings = await saveSettings({
      aiProvider: form.aiProvider.value,
      aiKey: form.aiKey.value.trim(),
      aiBaseUrl: base,
      aiModel: form.aiModel.value.trim(),
      youtubeKey: form.youtubeKey.value.trim(),
      useOwnAi: !!form.useOwnAi?.checked,
      onboarded: true,
    });
    form.aiBaseUrl.value = base;
    status.classList.add('is-ok');
    status.innerHTML = `${ic('check')}Saved`;
    setTimeout(() => {
      status.textContent = '';
      status.classList.remove('is-ok');
    }, 2400);
    onSaved?.();
  });
  return form;
}

screens.settingsApi = async () => {
  settings = await getSettings();
  const node = settingsFrame({
    title: 'API keys',
    body: `<p class="page-text">Keys are stored only on this device and never synced.</p>${apiFormHtml()}`,
  });
  wireApiForm(node);
  return node;
};

// ---------- Welcome (first launch) ----------
const hasAnyKey = (s) => !!(s.aiKey || s.youtubeKey || builtIn.ai); // a build with AI included needs no setup

screens.welcome = async () => {
  settings = await getSettings();
  const node = el(`
    <main class="screen">
      <div class="body scroll welcome-body">
        <div class="welcome-hero">
          ${logo('logo-welcome')}
          <h1 class="page-title">Set up prevueR</h1>
          <p class="page-text">Add the keys for the parts you want. LocalAI summaries work without a key, and everything can be changed later in Settings.</p>
        </div>
        ${apiFormHtml({ submit: 'Save and continue', help: true, skip: true })}
      </div>
    </main>`);
  wireApiForm(node, () => go('home'));
  $(node, '[data-action="skip"]').addEventListener('click', async () => {
    settings = await saveSettings({ onboarded: true });
    go('home');
  });
  return node;
};

screens.settingsAppearance = async () => {
  settings = await getSettings();
  const opt = (value, icon, label) => `
    <button class="choice choice--radio" role="radio" data-theme-set="${value}" aria-checked="${(settings.theme === 'dark') === (value === 'dark')}">
      <span class="choice-icon">${ic(icon)}</span>
      <span class="choice-text"><span class="choice-title">${label}</span></span>
      <span class="radio-dot" aria-hidden="true"></span>
    </button>`;
  const node = settingsFrame({
    title: 'Appearance',
    body: `
      <div class="choices" role="radiogroup" aria-label="Theme">
        ${opt('light', 'light_mode', 'Light')}
        ${opt('dark', 'dark_mode', 'Dark')}
      </div>`,
  });
  $$(node, '[data-theme-set]').forEach((b) =>
    b.addEventListener('click', async () => {
      settings = await saveSettings({ theme: b.dataset.themeSet });
      applyTheme();
      $$(node, '[data-theme-set]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
    }),
  );
  return node;
};

screens.settingsPrivacy = async () => {
  const node = settingsFrame({
    title: 'Privacy',
    body: `
      <div class="card prose">
        <p>Your API keys, search history and settings are stored only in Chrome on this device.</p>
        <p>When you search, the title goes to the AI provider you picked, to YouTube for clips, and to Rotten Tomatoes and Letterboxd for scores. Your Watched list never leaves this device.</p>
      </div>
      <button class="btn btn-secondary btn-block" data-link="privacy">${ic('open_in_new')}Read the privacy policy</button>`,
  });
  $(node, '[data-link]').addEventListener('click', () => openTab(LINKS.privacy));
  return node;
};

screens.settingsShortcut = async () => {
  const shortcut = formatShortcut(await currentShortcut());
  const node = settingsFrame({
    title: 'Shortcut',
    body: `
      <div class="card shortcut-card">
        <p class="field-label">Open prevueR</p>
        <p class="keys keys--lg">${keycaps(shortcut)}</p>
      </div>
      <button class="btn btn-secondary btn-block" data-link="shortcuts">${ic('open_in_new')}Change in Chrome</button>
      <p class="field-hint center">Chrome keeps extension shortcuts on its own settings page</p>`,
  });
  $(node, '[data-link]').addEventListener('click', () => openTab(LINKS.shortcuts));
  return node;
};

screens.settingsSupport = async () => {
  const node = settingsFrame({
    title: 'Support and FAQ',
    body: `
      <ul class="list">
        <li><button class="row" data-link="support">
          <span class="row-lead">${ic('mail')}</span>
          <span class="row-text"><span class="row-title">Email support</span><span class="row-meta">${LINKS.supportEmail}</span></span>
          ${ic('open_in_new', 'row-chevron')}
        </button></li>
        <li><button class="row" data-link="faq">
          <span class="row-lead">${ic('help')}</span>
          <span class="row-text"><span class="row-title">FAQ</span><span class="row-meta">Answers to common questions</span></span>
          ${ic('open_in_new', 'row-chevron')}
        </button></li>
      </ul>`,
  });
  $(node, '[data-link="support"]').addEventListener('click', () => openTab(`mailto:${LINKS.supportEmail}`));
  $(node, '[data-link="faq"]').addEventListener('click', () => openTab(LINKS.faq));
  return node;
};

// ---------- boot ----------
fitToPanel();
window.addEventListener('resize', fitToPanel);

(async () => {
  settings = await getSettings();
  applyTheme();
  const start = new URLSearchParams(location.search).get('screen');
  if (start && screens[start]) await go(start);
  else if (await takePendingJoin()) { /* joining a friend's party */ }
  else if (await getActiveParty()) await go('party'); // reopened mid-party: back to the chat
  else if (!settings.onboarded && !hasAnyKey(settings)) await go('welcome');
  else await go('home');
})();
