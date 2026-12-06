import { ExtractedMediaItem } from '../shared/types';
import { mergeMediaItems } from '../shared/mergeMedia';
import { describeDownloadOutcome } from '../shared/downloadStatus';
import { setupTwitterInjector } from './platforms/twitter';
import { setupInstagramInjector } from './platforms/instagram';
import { setupRedditInjector } from './platforms/reddit';

(function initIsolatedBridge() {
  const mediaCache = new Map<string, ExtractedMediaItem[]>();

  // Listen to intercepted media events from MAIN world
  window.addEventListener('__SOC_MEDIA_INTERCEPTED__', (event: any) => {
    const items = event.detail?.items as ExtractedMediaItem[];
    if (Array.isArray(items) && items.length > 0) {
      const groups = new Map<string, ExtractedMediaItem[]>();
      items.forEach((item) => {
        if (item.id) {
          const list = groups.get(item.id) || [];
          list.push(item);
          groups.set(item.id, list);
        }
      });
      groups.forEach((groupItems, id) => {
        // Merge, never overwrite: a later partial dispatch (e.g. timeline
        // cover only) must not wipe slides resolved earlier.
        const prev = mediaCache.get(id);
        mediaCache.set(id, prev && prev.length > 0 ? mergeMediaItems(prev, groupItems) : groupItems);
      });
    }
  });

  // Request any buffered media items intercepted before bridge listener was registered
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('__SOC_REQUEST_BUFFER__'));
  }

  /**
   * The most recent download outcome, so a caller that only receives a boolean
   * can still describe WHAT failed.
   *
   * The injectors take a `(items) => Promise<boolean>` callback and are shared by
   * three platforms; widening that signature everywhere would churn all of them
   * for one line of status text. Recording the outcome here keeps the change
   * local: a caller awaiting `requestDownload` reads `lastDownloadOutcome()`
   * immediately after and gets the detail.
   */
  let lastOutcome: { succeeded: number; total: number; failed: number; error?: string } | null = null;

  async function requestDownload(
    items: ExtractedMediaItem[],
    options?: { forceAll?: boolean }
  ): Promise<boolean> {
    const result = await requestDownloadDetailed(items, options);
    lastOutcome = result;
    return result.succeeded > 0;
  }

  /**
   * Same call, but reports what actually happened per item.
   *
   * `requestDownload` returns a single boolean, so a 9-of-10 batch rendered as
   * "Saved!" with the lost file invisible. Callers that show status text should
   * use this so a partial failure is not reported as total success.
   */
  async function requestDownloadDetailed(
    items: ExtractedMediaItem[],
    options?: { forceAll?: boolean }
  ): Promise<{ succeeded: number; total: number; failed: number; error?: string }> {
    const isForceAll = options?.forceAll ?? true;
    try {
      const res = await chrome.runtime.sendMessage({
        action: 'DOWNLOAD_MEDIA',
        items,
        forceAll: isForceAll,
        explicit: isForceAll
      });
      return {
        succeeded: res?.succeeded ?? (res?.success ? items.length : 0),
        total: res?.total ?? items.length,
        failed: res?.failed ?? 0,
        error: res?.failures?.[0]?.reason
      };
    } catch (err) {
      return {
        succeeded: 0,
        total: items.length,
        failed: items.length,
        error: err instanceof Error ? err.message : 'download request failed'
      };
    }
  }

  /**
   * Status text that reflects a partial failure instead of claiming "Saved!".
   * Delegates to the shared pure module so the test and the runtime cannot drift.
   */
  function describeLastDownload(): { state: 'success' | 'error'; text: string } {
    return describeDownloadOutcome(lastOutcome);
  }

  // Detect hostname and initialize respective platform observer
  const host = window.location.hostname;
  if (host.includes('twitter.com') || host.includes('x.com')) {
    setupTwitterInjector(mediaCache, requestDownload, describeLastDownload);
  } else if (host.includes('instagram.com')) {
    setupInstagramInjector(mediaCache, requestDownload, describeLastDownload);
  } else if (host.includes('reddit.com')) {
    setupRedditInjector(mediaCache, requestDownload, describeLastDownload);
  }
})();
