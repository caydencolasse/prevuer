// Keys that ship inside a build. In this repo it is empty on purpose: people add their own keys
// in Settings › API keys. The Chrome Web Store build replaces this file with the values from
// keys.private.json (which is never committed); see scripts/build-store.mjs.
//
// Anything placed here ships inside the extension, and anyone who installs it can read it.
export const BUILT_IN = {};
