# 11 — Local Windows test launcher

2026-11-12. Added `TEST-SNAP-REALITY.cmd` and **Rebuild local app** to the source-based Electron workflow. The builder alternates between two workspace build directories and switches the active directory after a successful build. It reloads the existing control and output windows. Camera activation remains explicit after a reload. Electron main and preload edits use a fresh launch.

- `npm run validate` passed typecheck, ESLint, 14 unit tests, production build, 11 Chrome tests, two Electron tests and the compatible performance smoke.
- A Windows integration test added a temporary asset after the app was already running. The rebuilt app served it, the native output window kept its ID, and the camera returned to DEMO with its **Start camera** button available. The normal desktop app kept its clean output and release controls.
- The 720p Chrome carousel averaged 30.02 FPS, with a 36.9 ms p95 frame interval and 30.5 ms p95 accepted-trigger-to-draw time. A Neon Energy Trails interval p95 of 55.8 ms returned to 36.9 ms on confirmation. The comparable regression gate passed.
- The test used a synthetic camera. Live OBS capture and physical camera behavior during rebuild remain **NOT VERIFIED**.
