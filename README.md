# NarraTalk for iOS

NarraTalk is a translation-first messenger built for families and businesses that
live in two languages at once. It was born at a Vietnamese-Canadian wedding studio
in Edmonton, where every conversation crosses between generations, languages, and
vendors, and it is built so that none of that requires a settings screen.

This repository is the iOS client: React Native + Expo, distributed through
TestFlight and the App Store.

## What it does

- **Seamless translation.** Messages arrive in your language. Frequently used
  phrases resolve from on-device translation packs: instant, free, and offline,
  with no text leaving the phone for a cached phrase.
- **Type Vietnamese without the accents.** Write "chuc mung dam cuoi" and send
  "chúc mừng đám cưới". Learned corrections resolve on-device the same way.
- **Calls that feel native.** Voice and video over self-hosted infrastructure,
  with CallKit integration so a locked phone rings like a phone.
- **Stories, moments, and a shared photowall** for the people and events that
  matter.
- **Search that works offline** and forgives missing diacritics everywhere.

## Privacy posture

NarraTalk's translation runs through NarraLanguage, a shared anonymous phrase
cache with strict personal-information filtering before anything is stored, and
the client ships the same filter on-device. The service does not sell data and
does not serve ads. An end-to-end encryption program (MLS-based, sealed by
default) is locked and under way; until that ships, we do not claim E2EE, and
when it ships, the claim will be verifiable rather than promised.

## Development

Prerequisites: macOS with Xcode 16+ and its iOS simulators, Node 20 (`.nvmrc`
is set, so `nvm install` then `nvm use`), and git. Use npm; the lockfile is
`package-lock.json`. CocoaPods is driven by the build step itself.

```bash
git clone https://github.com/lamgroup-ltd/narratalk-ios.git
cd narratalk-ios
nvm use          # Node 20
npm ci
npx expo run:ios # builds the dev client, then starts Metro (first run takes a while)
```

Clone with git rather than downloading a ZIP: the tooling expects a repository,
and you will want `git pull` anyway.

The app talks to production services out of the box; no env file is needed.
Sign in with a NarraNetwork account (create one at accounts.narranetwork.com).

Day to day: `npx expo start` is enough once the dev client is installed; run
`npx expo run:ios` again only after native dependency changes. Start on the
iOS simulator; move to `npx expo run:ios --device` for a physical iPhone once
the simulator works (Mac and phone on the same Wi-Fi).

Expo SDK 56, standalone npm project with a flat node_modules (deliberately not a
workspace member). Shared packages are vendored under `vendor/`. Native builds go
through EAS; over-the-air JS updates target per-build runtime fingerprints.

### If the app cannot reach Metro

Metro prints "waiting" but the app shows "Could not connect to development
server", or a bundle request hangs forever. Work through these in order; they
cover every case we have seen.

1. Test Metro from the same machine (a healthy checkout returns HTTP=200 and
   roughly 17 MB, within seconds on a warm cache, a minute or two cold):

   ```bash
   curl --noproxy '*' -s -o /dev/null --max-time 300 \
     -w "HTTP=%{http_code} size=%{size_download}\n" \
     "http://localhost:8081/.expo/.virtual-metro-entry.bundle?platform=ios&dev=true"
   ```

2. Watchman is the usual culprit when Metro says ready but never serves:
   `watchman watch-del-all`, and if the hang persists `brew uninstall watchman`
   (Metro's built-in watcher handles a repo this size fine).
3. Clear Metro caches: `rm -rf "$TMPDIR"/metro-* "$TMPDIR"/haste-map-*`, then
   `npx expo start -c`.
4. Proxy environments break localhost: `env | grep -i proxy`; if anything is
   set, `export NO_PROXY=localhost,127.0.0.1` and keep `--noproxy '*'` in curl
   tests.
5. Wrong Node: `node -v` must say 20.x (`nvm use`). After switching, delete
   `node_modules` and run `npm ci` again.
6. A physical iPhone cannot reach `localhost`: if the red error screen shows a
   localhost URL on a real device, get the simulator working first, then use
   `npx expo run:ios --device`.

## License

Source-available for transparency. All rights reserved by Lam Group Ltd; no
license is granted for reuse or redistribution at this time.
