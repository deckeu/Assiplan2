# Assiplan2

Internet speed test for Linux, Windows and Android. While it runs, a video plays in a portal inside the gauge: 1× at 100 Mbps down and 1× at 30 Mbps up, sound included. Above that it speeds up more gently (2.4× at 500 Mbps down) and the sound keeps its pitch. The portal shuts when the test ends.

## Use your own clip
Open **Clip**, choose a video file from the device. The app cuts out the vehicle and driver on the device (nothing is uploaded) and remembers the result. A clip should be a file you have the right to use, such as one from its owner. Without one, the built-in half Golf plays. **Remove the background** switches between the cut-out vehicle and the full picture.

The built-in clip is `public/clip/cutout.webm` (square VP9 with alpha) and `public/clip/full.webm` (same framing with scenery). Replace both to ship another clip, or remove them to get a hand-drawn buggy. The Golf video is used with permission; that permission does not extend to other projects.

## Website
https://deckeu.github.io/Assiplan2/ is built by `npm run build:web` and published by GitHub Actions on every push to `main`. Website-only files are in `web/`.

## Servers
Tests run against Cloudflare. It limits how much one connection may test; when it refuses, the app switches to the nearest public LibreSpeed server and leaves Cloudflare alone for an hour. The backup list is `src/backup-servers.json`.

## Build
Needs `podman`, plus the Android SDK for the Android build. Everything else is in the container.

    ./docker/run.sh "npm install"
    ./docker/run.sh "npm run dist:linux"
    ./docker/run.sh "npm run dist:win"
    ./docker/run.sh "npm run dist:android"

Speeds: `ONE_X` in `src/main.js`. Test length and streams: top of `src/engine.worker.js`.
