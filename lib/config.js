// Built-in service config. Everything here ships inside the extension, so anyone who installs
// it (or reads this repo) can see these values.

// vueParty runs on Firebase Realtime Database with Anonymous sign-in. See README › vueParty
// for setup. Both values come from Firebase console › Project settings › Your apps (web app).
export const FIREBASE = {
  apiKey: '',
  databaseURL: '', // e.g. https://your-project-default-rtdb.firebaseio.com
  authEmulator: '', // dev only: e.g. http://127.0.0.1:9099 to use the Firebase Auth emulator
};
