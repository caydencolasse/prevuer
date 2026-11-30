// Scores read straight from the public pages, with no API key:
//   Critic score: Rotten Tomatoes (Tomatometer), plus the critics consensus and a few quotes.
//   Fan rating:   Letterboxd (average member rating out of 5). Films only.
// Runs in the side panel, which has DOMParser. Each parser tries the page's embedded JSON first
// and falls back to markup, so a site redesign degrades to "no score" instead of an error.

import { PrevueRError } from './errors.js';

const RT = 'https://www.rottentomatoes.com';
const LB = 'https://letterboxd.com';
const MAX_QUOTES = 3;

async function getPage(url, service) {
  let res;
  try {
    res = await fetch(url, { credentials: 'omit' }); // never send the user's cookies
  } catch {
    throw new PrevueRError(`Couldn't reach ${service}`, { service });
  }
  if (res.status === 404) return null;
  if (!res.ok) throw new PrevueRError(`${service} didn't answer (HTTP ${res.status})`, { service });
  // Drop inline event handlers (onload="…" and the like) before parsing: Chrome blocks them in an
  // extension page anyway, but each one it blocks is logged as an error against prevueR.
  const html = (await res.text()).replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  return { doc: new DOMParser().parseFromString(html, 'text/html'), url: res.url || url };
}

const norm = (s) =>
  String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim().replace(/^the /, '');
const num = (v) => {
  const n = parseFloat(String(v ?? '').replace('%', ''));
  return Number.isFinite(n) ? n : null;
};
const attr = (el, name) => el.getAttribute(name) ?? el.getAttribute(name.replace(/-/g, '')) ?? '';
function jsonFrom(doc, selector) {
  for (const s of doc.querySelectorAll(selector)) {
    try {
      return JSON.parse(s.textContent.replace(/\/\*[\s\S]*?\*\//g, '')); // Letterboxd wraps it in CDATA comments
    } catch { /* try the next one */ }
  }
  return null;
}

// ---------- Rotten Tomatoes ----------
function pickRtResult(doc, media) {
  const want = norm(media.title);
  const sections = media.type === 'tv' ? ['tvSeries'] : media.type === 'movie' ? ['movie'] : ['movie', 'tvSeries'];
  let best = null;
  for (const type of sections) {
    const rows = doc.querySelectorAll(`search-page-result[type="${type}"] search-page-media-row`);
    [...rows].forEach((row, i) => {
      const link = row.querySelector('a[slot="title"]');
      const href = link?.getAttribute('href') || '';
      if (!/rottentomatoes\.com\/(m|tv)\//.test(href)) return;
      const name = norm(link.textContent);
      let rank = name === want ? 100 : name.startsWith(want) || want.startsWith(name) ? 40 : name.includes(want) ? 20 : 0;
      if (!rank) return;
      if (attr(row, 'tomatometer-score')) rank += 5; // scored titles beat obscure namesakes
      rank -= i * 0.5;                               // then RT's own order
      if (!best || rank > best.rank) {
        best = {
          rank, url: href.replace(/\/$/, ''), isTv: type === 'tvSeries', title: link.textContent.trim(),
          score: num(attr(row, 'tomatometer-score')),
          year: num(attr(row, 'release-year')) || num(attr(row, 'start-year')),
        };
      }
    });
  }
  return best;
}

function readRtPage(doc) {
  const card = jsonFrom(doc, '#media-scorecard-json') || {};
  const ld = jsonFrom(doc, 'script[type="application/ld+json"]') || {};
  const quotes = [...doc.querySelectorAll('review-card-critic')]
    .map((c) => ({
      text: c.querySelector('[slot="review"]')?.textContent.trim() || '',
      critic: [c.querySelector('[slot="name"]'), c.querySelector('[slot="publication"]')]
        .map((x) => x?.textContent.trim()).filter(Boolean).join(', '),
    }))
    .filter((q) => q.text)
    .slice(0, MAX_QUOTES);
  return {
    tomatometer: num(card.criticsScore?.scorePercent) ?? num(ld.aggregateRating?.ratingValue),
    audience: num(card.audienceScore?.scorePercent),
    consensus: doc.querySelector('#critics-consensus p')?.textContent.replace(/\s+/g, ' ').trim() || '',
    quotes,
  };
}

async function rottenTomatoes(media) {
  const search = await getPage(`${RT}/search?search=${encodeURIComponent(media.title)}`, 'Rotten Tomatoes');
  const hit = search && pickRtResult(search.doc, media);
  if (!hit) return null;

  // For an episode or season search, use that season's score when RT has a page for it.
  let page = null;
  let label = hit.isTv ? 'Series' : '';
  if (hit.isTv && media.season != null) {
    page = await getPage(`${hit.url}/s${String(media.season).padStart(2, '0')}`, 'Rotten Tomatoes').catch(() => null);
    if (page) label = `Season ${media.season}`;
  }
  if (!page) page = await getPage(hit.url, 'Rotten Tomatoes');
  const data = page ? readRtPage(page.doc) : { quotes: [], consensus: '' };
  const tomatometer = data.tomatometer ?? hit.score;
  if (tomatometer == null && data.audience == null) return null;
  return { ...data, tomatometer, label, title: hit.title, year: hit.year, isTv: hit.isTv, url: page?.url || hit.url };
}

// ---------- Letterboxd ----------
const lbSlug = (title) =>
  String(title).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/&/g, ' and ').replace(/['’.]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function readLbPage(page) {
  const ld = jsonFrom(page.doc, 'script[type="application/ld+json"]') || {};
  const meta = (sel) => page.doc.querySelector(sel)?.getAttribute('content') || '';
  const og = meta('meta[property="og:title"]');
  const rating = num(ld.aggregateRating?.ratingValue) ?? num(meta('meta[name="twitter:data2"]'));
  return {
    rating,
    count: num(ld.aggregateRating?.ratingCount),
    title: ld.name || og.replace(/\s*\(\d{4}\)\s*$/, ''),
    year: num((og.match(/\((\d{4})\)\s*$/) || [])[1]),
    url: page.url,
  };
}

// Letterboxd's film URL is the title as a slug; a same-named film from another year gets "-<year>".
async function letterboxd(title, year) {
  const slug = lbSlug(title);
  if (!slug) return null;
  const tries = [`${LB}/film/${slug}/`];
  if (year) tries.push(`${LB}/film/${slug}-${year}/`);
  let fallback = null;
  for (const url of tries) {
    const page = await getPage(url, 'Letterboxd');
    if (!page) continue;
    const film = readLbPage(page);
    if (film.rating == null || norm(film.title) !== norm(title)) continue;
    if (!year || !film.year || Math.abs(film.year - year) <= 1) return film;
    fallback = fallback || film;
  }
  return year ? null : fallback;
}

// Returns { tomatometer, audience, fan: { rating, count, url } | null, consensus, quotes, label,
// title, url } or null when neither site has the title. Sports and live events are skipped.
export async function getReviews(media) {
  if (media.type === 'sport') return null;
  const rt = await rottenTomatoes(media).catch((err) => ({ error: err }));
  const isTv = rt && !rt.error ? rt.isTv : media.type === 'tv';
  const title = (rt && !rt.error && rt.title) || media.title;
  const fan = isTv ? null : await letterboxd(title, rt && !rt.error ? rt.year : null).catch(() => null);

  if (rt?.error && !fan) throw rt.error;
  if ((!rt || rt.error) && !fan) return null;
  const base = rt && !rt.error ? rt : { tomatometer: null, audience: null, consensus: '', quotes: [], label: '', title, url: '' };
  return { ...base, fan: fan ? { rating: fan.rating, count: fan.count, url: fan.url } : null };
}
