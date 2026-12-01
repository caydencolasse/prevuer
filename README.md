# prevueR
SparkNotes for film &amp; entertainment! Get previews &amp; summaries of your favorite media.

# prevueR: Chrome extension

prevueR previews movies, series, TV episodes, events and sports games. Each search gives you an AI summary plus YouTube trailers and clips. The UI has light and dark themes and follows the aTitan style guide: near-black and warm off-white grounds, one blue for the primary action, pill buttons, Poppins and Inter. It was reworked against the UX laws brief (Hick, Fitts, Jakob and the rest) and [unslop](https://github.com/heydamir/unslop) by Damir Sokolovsky (CC BY 4.0).

## Install (developer mode)
1. Go to `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select this `prevueR` folder.
3. Click the toolbar icon or press **Shift+Cmd+P** (Ctrl+Shift+P on Windows/Linux). prevueR opens in Chrome's side panel on the right of the window and stays open while you browse. You can change the shortcut under Settings › Shortcut.

## Set up the APIs (Settings › API's)
The first time you open prevueR, a **Welcome** screen asks for these keys, with links to where you get each one. You can skip it and add them later.

| Service | What to enter | Notes |
|---|---|---|
| AI summary | Provider + key | **LocalAI** is the default and needs no key. Run it at `http://localhost:8080` (or set Server URL). OpenAI, Claude, Gemini and Llama need your own API key. If you leave Model blank, prevueR picks one from the provider's model list. |
| Trailers & Clips | YouTube Data API v3 key | Get one in Google Cloud Console → enable "YouTube Data API v3". Each search uses about 100 quota units. |
| Scores | Nothing | The Rotten Tomatoes critic score and the Letterboxd fan rating are read from each site's public page. No key. |
| Watched | Nothing | prevueR keeps its own Watched list on this device. |

Keys are stored only in `chrome.storage.local` on this device and are never synced.

## Two builds
The code is the same; only `lib/keys.js` differs.

**Developer build (this repo).** `lib/keys.js` is empty, so prevueR asks each person for their own keys in Settings › API keys. Clone, Load unpacked, done.

**Chrome Web Store build.** Your OpenAI and YouTube keys are built in, so people who install it never enter one (they can still switch to their own AI provider in Settings).

1. Copy `keys.private.example.json` to `keys.private.json` and paste your keys in. That file and `dist/` are in `.gitignore`, so they never reach GitHub.
2. Run `node scripts/build-store.mjs`.
3. Upload `dist/prevueR-store-<version>.zip` to the Chrome Web Store. To try it first, Load unpacked `dist/store`.

The script refuses to run if `keys.private.json` could be committed, and it never changes a tracked file.

Keys in the store build are hidden from GitHub, not from the people who install it: an extension is a zip of readable files, and anyone can open it and copy a key. Limit the damage before publishing:
- **YouTube key:** in Google Cloud, restrict it to the YouTube Data API v3 and watch the daily quota (10,000 units is about 100 searches a day across all users until you request more).
- **OpenAI key:** use a separate project key with a monthly spend limit, and set `openaiModel` to a small model.
- **Better:** put both behind a small server you control and set `aiBaseUrl` / `youtubeBaseUrl` in `keys.private.json` to it instead of the keys. Then no key ships at all.

## How it works
- **Home** offers two paths: **prevueSearch** (search bar, Auto Search, History, Watched) and **vueParty** (watch parties).
- **prevueSearch** has one search field with a **Search** button, plus **Auto Search this tab**, which reads the page you're on. The Auto Search form asks for the type first: season and episode only appear for shows, and both can be left blank to preview the whole show.
- **Scores** appear as ticket stubs under the title: the **Rotten Tomatoes critic score** (Tomatometer) and the **Letterboxd fan rating** out of 5, each with its logo. Click the Rotten Tomatoes stub for the critics consensus and quotes; the Letterboxd stub opens the film's page. TV episode searches use that season's score when Rotten Tomatoes has one. Letterboxd covers films, so shows fall back to the Rotten Tomatoes audience score. Scores are saved with each History entry.
- **Search** understands free text such as `How I Met Your Mother s3e21` or `season 3 episode 21`.
- **Auto Search / Autofill** reads the active tab: schema.org JSON-LD, Open Graph, Google result knowledge panels, IMDb, Wikipedia, YouTube, the major streaming players and sports sites. It fills in title, season, episode and type. If the tab has nothing usable, it falls back to the last title it detected.
- **History** stores every search with its summary and clips, so **View** reopens a past search without calling the APIs again. **Full History** scrolls through all of them.
- **Watched** is prevueR's own list. Press **Mark as watched** at the bottom of any preview to add or remove a title. The list stays in Chrome on this device; picking a title runs a fresh search for it.
- **Trailers & Clips play inside prevueR.** Click a thumbnail to play it in the popup. Cmd/Ctrl-click opens it on YouTube instead. YouTube's player won't load without an HTTP Referer, so `background.js` installs a `declarativeNetRequest` rule that adds one to player frames opened by prevueR. Embeds on other sites are not affected.
- **Side panel.** Drag the panel's left edge to resize it. The 350 × 500 design scales to fit the panel and stretches to fill any extra space.
- **Autofill on any tab.** The first time you use Auto Search or Autofill, Chrome asks for permission to read pages. Without it, Autofill can only read the tab where you opened prevueR.
- API failures and missing keys show the centered **ERROR** dialog from the design.

## vueParty (watch parties)
1. Open the movie or show, then go to vueParty, name the party and press **Next**.
2. Copy the link and send it to friends. It's the page you're on plus `#vueparty=<id>`.
3. Press **Start Party Chat**. Friends who open the link with prevueR installed see a **Join party** prompt on the page, and the chat opens in their side panel.
4. Play, pause and seek on any member's player are mirrored to everyone. Netflix is handled through its own player API. The chat has text messages, five quick emoji (👍 ❤️ 😂 😮 😢) you can send, and the same five as reactions on any message. Tap a message to react on touch screens.

The chat lives in the side panel. Closing the panel pauses syncing, and reopening prevueR goes back to the party. **Leave** ends it.

### Firebase setup (one time)
vueParty uses Firebase Realtime Database through its REST API, with no SDK or build step.
1. Create a project at console.firebase.google.com.
2. Go to **Build › Authentication › Sign-in method** and enable **Anonymous**.
3. Go to **Build › Realtime Database** and create a database. Under **Rules**, paste in `database.rules.json` from this repo and publish it. The rules let only signed-in users read a party, and only if they know its ID. Each user can write only their own messages, reactions and member entry.
4. Go to **Project settings › Your apps**, add a Web app, and copy `apiKey` and `databaseURL` into `FIREBASE` in `lib/config.js`.

## Landing page and waitlist (`docs/`)
`docs/index.html` is the prevueR landing and waitlist page, with three tabs in the header that jump to the Chrome Extension, Mobile App (connectR TV, in design) and For Developers sections. It is one self-contained HTML file with its images and fonts beside it. Signups go to a Brevo subscription form, so no API key is in the page.

1. In Brevo, create a contact list (for example "prevueR waitlist"), then **Contacts › Forms › Create a subscription form** that adds to that list. Turn the form's reCAPTCHA off, since the page posts to it directly.
2. In the form's **Share › Get HTML code**, copy the URL inside `action="…"` (it looks like `https://xxxx.sibforms.com/serve/MUIF…`) into `brevoFormUrl` near the bottom of `docs/index.html`.
3. Publish it with GitHub Pages: **Settings › Pages › Deploy from a branch**, branch `main`, folder `/docs`.

At launch, set `chromeStoreUrl` (and `githubUrl`) in the same `CONFIG` block: every waitlist form turns into **Add to Chrome** and **View on GitHub** buttons.

## Files
- `manifest.json`: MV3 manifest, shortcut, permissions
- `popup/`: UI shown in the side panel (`popup.html`, `popup.css`, `popup.js`)
- `lib/`: `ai.js` (providers), `youtube.js`, `watched.js` (the Watched list), `reviews.js` (Rotten Tomatoes and Letterboxd scores), `keys.js` (built-in keys, empty in this repo), `autofill.js` (page scraping), `party.js` + `firebase.js` (vueParty), `config.js` (Firebase project), `storage.js`, `media.js`
- `content/party.js`: runs on every page; shows party invites and syncs the video player
- `database.rules.json`: Firebase security rules for vueParty
- `scripts/build-store.mjs`, `keys.private.example.json`: the Chrome Web Store build (see Two builds)
- `assets/`: `logo.png` (the prevueR mark), `logo-rottentomatoes.png` and `logo-letterboxd.png` (trademarks of their owners, shown only to label where each score comes from), `logo-ellipse-dark.svg` (the light disc behind the mark on the dark theme) and `icons.svg`, a sprite of Material Symbols Outlined icons from the connectR brand kit (Apache 2.0), including the party icon (`#i-celebration`)
- `fonts/`: Poppins SemiBold (wordmark and titles) and Inter (everything else), Latin subset, bundled

## To confirm before publishing
- Scores are read from the public Rotten Tomatoes and Letterboxd pages, not from an official API. Neither site offers one for this, their terms restrict automated access, and a change to either page can break the score until `lib/reviews.js` is updated. When a score can't be read the stub says so and the rest of the preview still works.
- An earlier version committed a RapidAPI key in `lib/config.js`. It is still in this repo's Git history, so revoke it in RapidAPI.
- Chrome asks users to approve **read and change data on all websites**. The party sync script and Autofill need it on whatever streaming site is open.
- The FAQ link points to `https://atitaninc.com/prevuer/faq`, which is a placeholder. Change `LINKS.faq` in `popup/popup.js` if the URL differs.
- Watched is local only. The Younify Connect SDK was evaluated as a streaming-history source, but it is a React Native wrapper around native iOS and Android libraries and cannot run in a Chrome extension. `lib/watched.js` is written so another source can be added by returning the same items from `listWatched()`.
