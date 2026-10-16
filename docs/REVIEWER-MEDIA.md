# Preserve the Shopify reviewer walkthrough

The public reviewer page is [scene-studio.online/review/walkthrough-20261016/](https://scene-studio.online/review/walkthrough-20261016/). It was verified on 16 October 2026: all four files matched the reviewed SHA-256 manifest; MIME types, byte-range video seeking, missing-path 404s and application health passed. Browser playback, the 180-second duration, 1600 x 900 video and English captions also passed. This is a genuine captured walkthrough, separate from the illustrative `/demo` page.

## Files and persistent storage

`deploy/Caddyfile` permits only the reviewer page and these four public files:

- `index.html`
- `walkthrough.webm`
- `captions.vtt`
- `capture-provenance.json`

They live at `/config/review-public/walkthrough-20261016/` in the existing **`caddy_config` named Docker volume**. The independently checksummed host copy is `/opt/scene-studio/review-artifacts/walkthrough-20261016/`. The reviewed manifest and before/after configuration are retained in `/opt/scene-studio/backups/reviewer-media-20261016/`. The manifest SHA-256 is `86ac9d45cb79d2613ef27dd32d06bd0c38d0f1f3b3a7449567d9128836ed8613`.

The media is intentionally not bundled into the application image or committed to source. Back up those four reviewed public files and their manifest independently. Do not publish source capture directories, working manifests containing local paths, account credentials, or additional files. The Caddy route has an exact allowlist, no directory browsing, and `noindex` headers; it is publicly accessible without authentication.

## Deployment and recovery

- On the same server, preserve `caddy_config` and the reviewer route when updating the app. Never use `docker compose down -v`; it also destroys other persistent application state. Web/worker image recreation does not need to touch this media.
- **Before moving the domain to a new server**, restore the four files from the reviewed backup into that server's Caddy `caddy_config` volume at the exact path above. Restoring the repository or application image alone does not restore the video. Verify each restored file against the manifest, keep directories traversable (`0755`) and files readable (`0644`), then validate the Caddy configuration.
- When Caddy is running with the existing read-only single-file bind mount, update the host `deploy/Caddyfile` **in place** to preserve its inode. Validate the candidate inside Caddy before changing the live file, confirm the container sees the new bytes, then run `caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile`. Replacing the host pathname atomically can leave the container using the old inode. A deliberate container recreation is an alternative during a planned deployment.
- After restoration or proxy changes, verify the page and four file URLs return 200 with correct MIME types, the WebM supports a `Range` request with 206, unknown reviewer paths return 404, and `/health` plus the homepage still work. Open the page without signing in and check playback and captions before updating DNS or sharing the reviewer URL.
- Retain the versioned URL throughout Shopify review. If a replacement walkthrough is needed, publish a new reviewed version and update the reviewer instructions deliberately.

Caddy retains its existing compression, TLS state and reverse proxy for all other application routes. This route does not expose private image storage or change billing, authentication, workers, or the database.
