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

```bash
npm install
npx expo prebuild -p ios
npx expo run:ios
```

Expo SDK 56, standalone npm project with a flat node_modules (deliberately not a
workspace member). Shared packages are vendored under `vendor/`. Native builds go
through EAS; over-the-air JS updates target per-build runtime fingerprints.

## License

Source-available for transparency. All rights reserved by Lam Group Ltd; no
license is granted for reuse or redistribution at this time.
