import { ExtractedMediaItem, MediaQuality } from '../../shared/types';
import { createDownloadButton } from '../ui/button';
import { openPickerModal } from '../ui/pickerModal';
import { attachVideoControls } from '../ui/videoControls';
import { parseRedditMedia } from '../../parsers/redditParser';

interface PackagedPlaybackSource {
  url?: string;
  dimensions?: { width?: number; height?: number };
  bitrateBps?: number;
}

/**
 * Parses shreddit-player's packaged-media-json into quality entries. Reddit's player
 * loads only the selected rendition, so the higher/lower renditions are only reachable
 * from this attribute. Entries come back highest resolution first.
 */
export function extractPackagedVideoQualities(raw: string | null | undefined): MediaQuality[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    const permutations: any[] = parsed?.playbackMp4s?.permutations || parsed?.playbackMp4?.permutations || [];
    const qualities: MediaQuality[] = [];
    for (const perm of permutations) {
      const source: PackagedPlaybackSource = perm?.source || {};
      if (!source.url) continue;
      const height = source.dimensions?.height;
      const width = source.dimensions?.width;
      qualities.push({
        label: height ? `${height}p` : 'Stream',
        url: source.url,
        width,
        height,
        bitrate: source.bitrateBps
      });
    }
    qualities.sort((a, b) => (b.height || 0) - (a.height || 0));
    return qualities;
  } catch {
    return [];
  }
}

export function setupRedditInjector(
  mediaCache: Map<string, ExtractedMediaItem[]>,
  requestDownload: (items: ExtractedMediaItem[], options?: { forceAll?: boolean }) => Promise<boolean>
) {
  function cleanPostId(rawId: string): string {
    return rawId.replace(/^t3_/, '');
  }

  /**
   * Finds the row of native post actions (vote / comment / share / overflow) inside
   * shreddit-post's shadow root. Reddit renders those controls there, so a button
   * appended to the light-DOM credit bar lands on a separate line and reads as an
   * icon dropped into the metadata strip.
   */
  function findNativeActionRow(postElement: HTMLElement): HTMLElement | null {
    const root = (postElement as any).shadowRoot as ShadowRoot | null;
    if (!root) return null;
    const share = root.querySelector('shreddit-post-share-button');
    if (share) {
      const row = share.parentElement;
      if (row) return row as HTMLElement;
    }
    const overflow = root.querySelector('shreddit-post-overflow-menu');
    if (overflow?.parentElement) return overflow.parentElement as HTMLElement;
    const voteGroup = root.querySelector('.rpl-vote-button-group');
    if (voteGroup?.parentElement) return voteGroup.parentElement as HTMLElement;
    return null;
  }

  function processRedditPost(postElement: HTMLElement) {
    if (postElement.dataset.socInjected) return;

    // Prefer the post's own action row; fall back to the credit bar only when the
    // shadow root has not rendered yet (the observer retries after hydration).
    const nativeRow = findNativeActionRow(postElement);
    const actionRow =
      nativeRow ||
      postElement.querySelector('div[slot="action-row"]') ||
      postElement.querySelector('span[slot="credit-bar"]') ||
      postElement.querySelector('div[slot="credit-bar"]') ||
      postElement.querySelector('.flat-list.buttons');

    if (!actionRow) return;

    const rawId = postElement.getAttribute('id') || postElement.getAttribute('data-fullname') || '';
    const postId = cleanPostId(rawId);

    // Never write `data-soc-injected`: it lands in Reddit's own dataset and changes
    // how the site renders the post. Bookkeeping stays on an expando.
    (postElement as any).__socInjected = true;

    const btn = createDownloadButton({
      platform: 'reddit',
      tooltipText: 'Download Reddit Media',
      onClick: async (_, updateState) => {
        updateState('loading', 'Fetching media...');

        // 1. Try cache
        let items = postId ? mediaCache.get(postId) : undefined;

        // 2. If not in cache, fetch Reddit JSON for post
        if (!items || items.length === 0) {
          const fetched = await fetchPostViaJson(postId, postElement);
          if (fetched && fetched.length > 0) {
            items = fetched;
          }
        }

        // 3. Fallback to direct DOM scraper
        if (!items || items.length === 0) {
          items = extractFromRedditDom(postElement, postId);
        }

        if (!items || items.length === 0) {
          updateState('error', 'No media found');
          return;
        }

        // Fold in the player's packaged renditions so the picker/video controls can
        // offer higher-resolution streams than the JSON fallback names.
        const packagedQualities = extractPackagedVideoQualities(
          postElement.querySelector('shreddit-player')?.getAttribute('packaged-media-json')
        );
        if (packagedQualities.length > 0) {
          items = items.map((item) => {
            if (item.type !== 'video') return item;
            const merged: MediaQuality[] = [...packagedQualities];
            for (const q of item.qualities || []) {
              if (!merged.some((m) => m.url === q.url)) merged.push(q);
            }
            return { ...item, qualities: merged };
          });
        }

        if (items.length > 1) {
          updateState('idle');
          openPickerModal({
            items,
            onDownload: async (selected) => {
              updateState('loading', `Downloading ${selected.length} item(s)...`);
              const ok = await requestDownload(selected, { forceAll: true });
              updateState(ok ? 'success' : 'error', ok ? 'Saved!' : 'Download failed');
            },
            onClose: () => updateState('idle')
          });
          return;
        }

        updateState('loading', 'Downloading...');
        const ok = await requestDownload(items, { forceAll: true });
        if (ok) {
          updateState('success', 'Saved!');
        } else {
          updateState('error', 'Download failed');
        }
      }
    });

    actionRow.appendChild(btn);
  }

  function processRedditVideoPlayers(root: HTMLElement = document.body) {
    // Classic Reddit and standalone <video> tags (shreddit-player already has native player controls)
    const videos = Array.from(root.querySelectorAll('video')) as HTMLVideoElement[];
    videos.forEach((video) => {
      if (video.dataset.socControlsInjected) return;
      if (video.closest('shreddit-player')) return; // Handled by Reddit's native player controls

      const parent = video.parentElement;
      if (!parent) return;

      video.dataset.socControlsInjected = 'true';
      const computedPos = window.getComputedStyle(parent).position;
      if (computedPos === 'static') {
        parent.style.position = 'relative';
      }

      const postEl = video.closest('shreddit-post, div.thing') as HTMLElement | null;
      const rawId = postEl?.getAttribute('id') || postEl?.getAttribute('data-fullname') || '';
      const postId = cleanPostId(rawId);
      const qualities = postId ? mediaCache.get(postId)?.[0]?.qualities : undefined;

      attachVideoControls(video, parent, { qualities });
    });
  }

  async function fetchPostViaJson(postId: string, postElement: HTMLElement): Promise<ExtractedMediaItem[] | undefined> {
    try {
      let permalink = postElement.getAttribute('permalink');
      if (!permalink) {
        const link = postElement.querySelector('a[data-click-id="body"], a[slot="full-post-link"]') as HTMLAnchorElement | null;
        if (link?.pathname) {
          permalink = link.pathname;
        }
      }

      const url = permalink
        ? `${window.location.origin}${permalink.replace(/\/$/, '')}.json`
        : postId
        ? `${window.location.origin}/comments/${postId}.json`
        : null;

      if (!url) return undefined;

      const res = await fetch(url, { headers: { Accept: 'application/json' } });
      if (!res.ok) return undefined;
      const json = await res.json();
      const parsed = parseRedditMedia(json);
      if (parsed.length > 0) {
        return parsed;
      }
    } catch {
      // Fallback
    }
    return undefined;
  }

  function extractFromRedditDom(postElement: HTMLElement, postId: string): ExtractedMediaItem[] {
    const results: ExtractedMediaItem[] = [];
    const id = postId || String(Date.now());
    const author = postElement.getAttribute('author') || 'reddit_user';
    const title = postElement.getAttribute('post-title') || '';

    // Check shreddit-player / video
    const player = postElement.querySelector('shreddit-player') as HTMLElement | null;
    const packagedUrl = player?.getAttribute('packaged-media-json');
    if (packagedUrl) {
      try {
        const parsed = JSON.parse(packagedUrl);
        const sourceUrl = parsed.playbackMp4?.fallbackUrl || parsed.scrubberMedia?.url;
        if (sourceUrl) {
          results.push({
            id,
            platform: 'reddit',
            type: 'video',
            author,
            title,
            url: sourceUrl,
            ext: '.mp4'
          });
          return results;
        }
      } catch {
        // Fallback
      }
    }

    // Direct images in post
    const img = postElement.querySelector('img[src*="i.redd.it"], img[src*="preview.redd.it"]') as HTMLImageElement | null;
    if (img && img.src) {
      results.push({
        id,
        platform: 'reddit',
        type: 'image',
        author,
        title,
        url: img.src,
        ext: '.jpg'
      });
    }

    return results;
  }

  // Initial scan
  document.querySelectorAll('shreddit-post, div.thing').forEach((el) => processRedditPost(el as HTMLElement));
  processRedditVideoPlayers(document.body);

  // MutationObserver
  let debounceTimer: any;
  const pendingNodes: HTMLElement[] = [];

  const observer = new MutationObserver((mutations) => {
    let hasRelevantMutation = false;
    for (const m of mutations) {
      m.addedNodes.forEach((node) => {
        if (node.nodeType === Node.ELEMENT_NODE) {
          const el = node as HTMLElement;
          if (
            el.matches?.('.soc-dl-btn, .soc-video-controls, [data-soc-injected]') ||
            el.closest?.('.soc-dl-btn, .soc-video-controls')
          ) {
            return;
          }
          hasRelevantMutation = true;
          pendingNodes.push(el);
        }
      });
    }

    if (!hasRelevantMutation) return;

    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      const nodesToProcess = pendingNodes.splice(0, pendingNodes.length);
      for (const el of nodesToProcess) {
        if (!el.isConnected) continue;
        if (el.matches?.('shreddit-post, div.thing')) {
          processRedditPost(el);
        } else {
          el.querySelectorAll?.('shreddit-post, div.thing').forEach((p) => processRedditPost(p as HTMLElement));
        }
        if (el.matches?.('shreddit-player, video')) {
          processRedditVideoPlayers(el.parentElement || el);
        } else if (el.querySelector?.('shreddit-player, video')) {
          processRedditVideoPlayers(el);
        }
      }
    }, 100);
  });

  observer.observe(document.body, { childList: true, subtree: true });
}
