# Installable web demo

[Open SNAP//REALITY on Vercel](https://snap-reality-preview.vercel.app).

The web preview opens a generated scene with all 20 effects and Original. Select an effect or press **Space** to advance. Use **Start camera** to try a physical webcam after granting permission, then enable **Show hand detection** to inspect the gesture. Enable the microphone separately for audio-assisted recognition.

In Chrome or Edge, use the browser's install icon or **Install app** when offered. On iPhone or iPad, open the URL in Safari and use **Share → Add to Home Screen**. Installation support depends on the browser and device.

The generated demo works offline after the first successful visit and service worker installation. Model and WASM assets are cached after successful requests. Try camera and segmentation features online before expecting their assets to be available offline. New versions activate after the older app tabs close and the app is reopened.

Frames and inference stay in the browser. The browser preview provides a same-page **Clean OBS output** mode. The Windows application provides the dedicated output and controls windows for OBS.

## Build and test

```powershell
npm ci
npm run build:web
npm run test:pwa
npm run preview
```

`build:web` provisions the checksum-pinned local models, prepares the workers, builds Vite and generates a service worker tied to the build contents. The PWA test exercises the production build, manifest icons, offline reload, effect selection and clean output. The complete iteration gate remains `npm run validate`.

Vercel uses the tracked `vercel.json` to install with `npm ci` and run `npm run build:web`. It serves the static `dist` directory. Deployment credentials are managed by the connected Vercel account.

The preview was deployed from GitHub commit `b7b47fd` on 2026-12-16. Chrome reported no manifest or installability errors on the hosted site in a fresh browser profile. Synthetic camera capture, local hand and segmentation workers, model checksums and offline reload passed. OS installation, physical snap accuracy and OBS Virtual Camera delivery remain unverified.
