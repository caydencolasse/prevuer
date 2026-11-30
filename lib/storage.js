// Persistent state for prevueR. API keys stay in chrome.storage.local (never synced).

import { BUILT_IN } from './keys.js';

export const DEFAULT_SETTINGS = {
  theme: 'light',            // 'light' | 'dark'
  aiProvider: 'localai',     // 'localai' | 'openai' | 'anthropic' | 'gemini' | 'llama'
  aiKey: '',
  aiBaseUrl: '',             // blank = provider default
  aiModel: '',               // blank = auto-pick from the provider's model list
  youtubeKey: '',
  useOwnAi: false,           // store build only: use the provider above instead of the included AI
  partyName: '',             // your display name in vueParty chats
  onboarded: false,          // set once the first-launch API key prompt is saved or skipped
};

const HISTORY_LIMIT = 500;

export async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return { ...DEFAULT_SETTINGS, ...(settings || {}) };
}

// What a build includes (empty in the public repo, filled in the Web Store build).
export const builtIn = {
  ai: !!(BUILT_IN.openaiKey || BUILT_IN.aiBaseUrl),
  youtube: !!(BUILT_IN.youtubeKey || BUILT_IN.youtubeBaseUrl),
};

// The settings API calls should use: the person's own keys where they set them, otherwise the
// build's. Never saved, and never shown in a form.
export function effectiveSettings(s) {
  const out = { ...s };
  if (builtIn.ai && !s.useOwnAi) {
    Object.assign(out, {
      aiProvider: 'openai',
      aiKey: BUILT_IN.openaiKey || 'proxy',
      aiBaseUrl: BUILT_IN.aiBaseUrl || '',
      aiModel: BUILT_IN.openaiModel || '',
    });
  }
  if (!s.youtubeKey && builtIn.youtube) {
    out.youtubeKey = BUILT_IN.youtubeKey || '';
    out.youtubeBaseUrl = BUILT_IN.youtubeBaseUrl || '';
  }
  return out;
}

export async function saveSettings(patch) {
  const next = { ...(await getSettings()), ...patch };
  await chrome.storage.local.set({ settings: next });
  return next;
}

export async function getHistory() {
  const { history } = await chrome.storage.local.get('history');
  return Array.isArray(history) ? history : [];
}

export async function getHistoryEntry(id) {
  return (await getHistory()).find((h) => h.id === id) || null;
}

export async function addHistory(entry) {
  const history = await getHistory();
  const record = {
    id: crypto.randomUUID(),
    date: Date.now(),
    ...entry,
  };
  history.unshift(record);
  await chrome.storage.local.set({ history: history.slice(0, HISTORY_LIMIT) });
  return record;
}

export async function updateHistory(id, patch) {
  const history = await getHistory();
  const i = history.findIndex((h) => h.id === id);
  if (i === -1) return null;
  history[i] = { ...history[i], ...patch };
  await chrome.storage.local.set({ history });
  return history[i];
}

// Last thing autofill detected, so the Create Search form can fall back to it
// when the current tab has nothing recognisable.
export async function getLastDetected() {
  const { lastDetected } = await chrome.storage.local.get('lastDetected');
  return lastDetected || null;
}

export async function setLastDetected(media) {
  await chrome.storage.local.set({ lastDetected: { ...media, at: Date.now() } });
}
