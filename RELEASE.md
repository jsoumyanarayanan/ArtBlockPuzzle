# Release & Deploy

Art Block Puzzle ships on two channels from one codebase in `base/game/`:
the installable **PWA** (web) and the **Android** app (Capacitor shell).

## 1. PWA (web)

The web build is `base/game/web/` — static files, no build step.

**Automatic:** pushing to `main` runs `.github/workflows/pages.yml`, which
publishes `base/game/web/` to GitHub Pages. Enable it once under
**Settings → Pages → Source: GitHub Actions**.

All asset paths are relative and the service worker scope is `./`, so it works
under a project subpath (e.g. `username.github.io/ArtBlockPuzzle/`).

**After any web change, bump one number:** `BUILD` at the top of
`base/game/web/sw.js`. That is the single cache-busting switch — the new service
worker installs, drops old caches, and serves fresh assets. (The old `?v=`
query strings were removed; they were the cause of the offline white-screen.)

## 2. Android (signed)

### Signing key (you own this — never commit it)

A keystore was generated for you: `base/game/android/release.keystore`, with
`keystore.properties` beside it. **Both are gitignored.** Back them up somewhere
safe (a password manager). If you lose the keystore you can never update the
app on Play under the same listing.

To regenerate instead:

```bash
cd base/game/android
keytool -genkeypair -v -keystore release.keystore -alias artblockpuzzle \
  -keyalg RSA -keysize 2048 -validity 10000
# then copy keystore.properties.example -> keystore.properties and fill it in
```

### Build locally

```bash
cd base/game
npm install
npx cap sync android
cd android
./gradlew bundleRelease assembleRelease
```

Outputs:
- `app/build/outputs/bundle/release/app-release.aab` — upload to Play
- `app/build/outputs/apk/release/app-release.apk` — direct install

### Build in CI

`.github/workflows/android-release.yml` builds the signed AAB + APK when you
push a tag like `v1.0.1` (or run it manually). Add four repository secrets
(**Settings → Secrets and variables → Actions**):

| Secret | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | `base64 -w0 base/game/android/release.keystore` |
| `ANDROID_STORE_PASSWORD` | your keystore password |
| `ANDROID_KEY_ALIAS` | `artblockpuzzle` |
| `ANDROID_KEY_PASSWORD` | your key password |

The workflow writes the keystore from the secret, builds, deletes it, and
uploads the AAB/APK as a run artifact.

### Before each release
- Bump `versionCode` (integer, must increase) and `versionName` in
  `base/game/android/app/build.gradle`.
- Bump `BUILD` in `sw.js` if the web assets changed.
