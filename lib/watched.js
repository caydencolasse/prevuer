// prevueR's own Watched list, kept in Chrome on this device. It replaces the Trakt integration:
// no account, no API key, nothing sent anywhere. Titles are added with "Mark as watched" on a
// preview. Another source (for example a streaming-history service) can be added later by
// returning the same { title, type, season, episode, date } items from listWatched().

const LIMIT = 2000;
const same = (a, b) =>
  a.title.toLowerCase() === b.title.toLowerCase() && (a.season ?? null) === (b.season ?? null) && (a.episode ?? null) === (b.episode ?? null);

export async function listWatched() {
  const { watched } = await chrome.storage.local.get('watched');
  return Array.isArray(watched) ? watched : [];
}

export async function isWatched(media) {
  return (await listWatched()).some((w) => same(w, media));
}

// Adds or removes the title; returns true when it is now on the list.
export async function toggleWatched(media) {
  const list = await listWatched();
  const i = list.findIndex((w) => same(w, media));
  if (i >= 0) list.splice(i, 1);
  else {
    list.unshift({
      title: media.title, type: media.type || 'movie',
      season: media.season ?? null, episode: media.episode ?? null, date: Date.now(),
    });
  }
  await chrome.storage.local.set({ watched: list.slice(0, LIMIT) });
  return i < 0;
}
