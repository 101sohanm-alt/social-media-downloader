# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

MV3 Chrome extension (TypeScript + Vite + Vitest/happy-dom) that injects HD media download buttons and a multi-item picker into Instagram, X (Twitter), and Reddit. There is no CI and no linter/formatter — `tsc` and the test suite are the gates.

## Commands

- `npm test` — full suite (`vitest run`); single file: `npx vitest run tests/<name>.test.ts`; watch: `npm run test:watch`
- `npm run build` — the **only** supported build: `tsc --noEmit && node scripts/build.js`. Do not run `vite build` directly; `vite.config.ts` is a stale legacy path and `build.js` invokes Vite with `configFile: false`.
- Manual check: `chrome://extensions` → Load unpacked → this project's `dist/` (never the repo root or `src/`). **Reload the card after every rebuild** — unpacked extensions do not hot-reload.

### `dist/` is per-worktree, and Chrome is loaded from one path

`dist/` is gitignored. A build inside `.claude/worktrees/<name>/` writes to *that worktree's* `dist/`, while Chrome keeps loading `…/social-media-downloader/dist` in the main checkout. After building in a worktree, either rebuild in the main checkout or copy the output across with an **absolute** path (`rsync -a --delete <worktree>/dist/ <repo>/dist/`); a relative path from a worktree resolves under `.claude/` and silently syncs the wrong folder. To build in a worktree without installing deps, symlink first: `ln -s ../../node_modules node_modules` (Vitest then prints a harmless `ENOTDIR` cache warning at the end of a run).

Loading two copies of the extension (e.g. one from a worktree `dist/`) breaks everything: the stale copy injects first, marks posts as handled, and its stylesheet wins. Keep exactly one card in `chrome://extensions`.

## Architecture (execution worlds matter)

- `src/content/main_interceptor.ts` — **MAIN** world at `document_start`. Monkey-patches `fetch`/`XHR`, parses JSON through `src/parsers/*` (pure functions; the main unit-test seam), inspects React fibers (Instagram), and dispatches `__SOC_MEDIA_INTERCEPTED__` via `window` events. A one-shot buffer replays on `__SOC_REQUEST_BUFFER__`.
- `src/content/isolated_bridge.ts` — **ISOLATED** world at `document_idle`. Owns `mediaCache` (`Map<postId, items>`), merges every incoming group, wires `src/content/platforms/{instagram,twitter,reddit}.ts` injectors, and sends `{ action: 'DOWNLOAD_MEDIA', items, forceAll }` to the service worker.
- `src/background/` — service worker: settings/history in `chrome.storage.local`, `chrome.downloads`, and offscreen-document orchestration for Reddit muxing.
- `src/offscreen/dashMuxer.ts` + `mp4box` — remuxes Reddit's separate video/audio streams into one MP4.
- `src/content/ui/` — `button.ts` (states: idle/loading/success/error), `pickerModal.ts`, `videoControls.ts`, `styles.css`.

Injectors and parsers are separated deliberately: extraction logic belongs in `src/parsers/` or `src/shared/` with unit tests, not inline in injectors.

## Hard-won invariants (do not regress)

- **`mediaCache` merges, never overwrites** (`src/shared/mergeMedia.ts`). A later partial intercept (timeline cover only) must not wipe resolved slides; an API refetch is best-effort and can return fewer items than the cache holds. All `mediaCache.set` sites in `src/content/platforms/instagram.ts` must merge via `mergeMediaItems` or be guarded with `length > items.length`.
- **Picker: one tile per item, always.** Missing thumbnails fall back to numbered placeholders. Single instance — call `closePickerModal()` in test `beforeEach`.
- **Never inject into `shreddit-post`'s shadow root.** Content-script CSS cannot cross a shadow boundary, so an injected button there renders with Reddit's default (huge) button styling. Reddit's injector targets the light-DOM `[slot="credit-bar"]`; use `span[slot="credit-bar"]` as the selector. Never write `data-soc-injected` onto host elements (it lands in Reddit's own dataset); use an expando (`__socInjected`) for bookkeeping.
- **Host pages override our CSS with element-level rules.** Reddit sizes every `<button>` at 32px and applies its own font metrics. Single-class selectors lose to those rules, so geometry that must survive goes inline on the element (`width`, `height`, `aspect-ratio`, `padding`, `font-size`, `line-height`). This applies to picker tiles and picker buttons (`pinButtonGeometry` in `pickerModal.ts`).
- **Preview thumbnails must be ≥320px.** Reddit's `media_metadata.p` arrays are ascending by width (first entry is a ~108px crop) and preview images come in two shapes (`u`/`x` for galleries, `url`/`width` elsewhere). `pickPreviewUrl` in `src/parsers/redditParser.ts` handles both and picks a readable size.
- Instagram completeness: `expectedTotal === 1` means **unknown**, not one slide. The swipe-collector (`collectCarouselSlidesBySwiping`) is last-resort for photo carousels only — never for video-only posts (posters ≠ photos). It restores slide position afterwards.
- Modal/dialog clicks must `stopPropagation()` — leaked clicks trigger Instagram timeline navigation.
- happy-dom rects are `0x0`: DOM-image collection must not treat zero-area rects as "too small".
- Filenames flow through `normalizeBatchItems` (`index`/`total`); `mergeMediaItems` renumbers so `total` always matches the held set.
- Destination: downloads go to `~/Downloads/`; a **blank** subfolder means no prefix. `downloadManager.ts` trims and strips slashes, so whitespace-only input means root. A previously **saved** subfolder in `chrome.storage.local` overrides the default.
- `chrome.downloads.download()` resolves when a download **starts**, not when it completes. `erase()` takes no `removeFile`; `SERVER_NOT_FOUND` is not a `DownloadInterruptReason`.

## Reddit media pipeline (current Reddit format)

Reddit serves hosted video as `https://v.redd.it/<id>/CMAF_<N>.mp4` (video-only, fragmented MP4) plus a separate `CMAF_AUDIO_<128|64>.mp4`. Legacy `DASH_<N>.mp4` URLs may appear in cached JSON but 403 on fetch; `src/shared/dashResolver.ts` supports both naming schemes.

- `parseRedditMedia` reads `media.reddit_video` / `secure_media.reddit_video`, builds the quality ladder from `CMAF_<N>`/`DASH_<N>`, caps entries at the source height, strips the fallback-only query from ladder URLs, and resolves `audioUrl`.
- `src/offscreen/dashMuxer.ts` fetches both streams and remuxes with mp4box. mp4box 0.5.4 gotchas: `info.videoTracks[i]` has no `mdia` — read the sample entry via `file.getTrackById(id).mdia.minf.stbl.stsd.entries[0]`; `addTrack` needs a real sample-entry type (`avc1`/`mp4a`) plus `description_boxes` carrying `avcC`/`esds` (passing `type: 'video'` returns `undefined` and silently drops every sample); `esds` has no write method, so pass the parsed box through.
- If no audio stream is reachable, the muxer returns the video with `audioMuxed: false`; history records that as `partial`, not `completed`.
- Tests: `tests/dashMuxer.test.ts` uses synthetic fixtures in `tests/fixtures/reddit/` (real `avcC`/`esds` bytes, stub samples) — no network required.

## Manifest / CSS gotchas

- **`public/manifest.json` is what ships** (`build.js` copies it). Editing `src/manifest.json` does nothing.
- Edit only `src/content/ui/styles.css` — it is copied to `dist/content/{ui/,}styles.css`. `public/content/styles.css` is a stale duplicate.

## Debugging notes

- Verify changes landed in `dist/` **behaviorally**, not by grepping identifiers — the bundle is minified to one line and renames locals. Grep for stable structural markers instead (e.g. `SoundHandler`, `description_boxes`, `shreddit-post-share-button`).
- Content-script bundles: `main_interceptor.js` = MAIN world, `isolated_bridge.js` = ISOLATED world (platform injectors + UI live here).
