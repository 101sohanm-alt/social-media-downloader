import { ExtractedMediaItem } from '../shared/types';
import {
  getSettings,
  saveSettings,
  getHistory,
  clearHistory,
  downloadMediaItem,
  downloadMediaItemDetailed
} from './downloadManager';

export function normalizeBatchItems(items: ExtractedMediaItem[]): ExtractedMediaItem[] {
  if (items.length <= 1) {
    return items;
  }
  return items.map((item, i) => ({
    ...item,
    index: item.index ?? i + 1,
    total: item.total ?? items.length
  }));
}

if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.action === 'DOWNLOAD_MEDIA') {
    (async () => {
      const items = (message.items as ExtractedMediaItem[]) || [];
      if (items.length === 0) {
        sendResponse({ success: false, error: 'No media items specified' });
        return;
      }

      const settings = await getSettings();
      const rawDownload = (message.forceAll || message.explicit)
        ? items
        : (settings.autoDownloadAllCarousel ? items : [items[0]]);
      const toDownload = normalizeBatchItems(rawDownload);

      let successCount = 0;
      // Collect WHY each item failed. Without this a 9-of-10 batch reports plain
      // success and the one lost file is invisible; a total failure reports
      // "false" with no cause. Either way the user cannot tell what went wrong,
      // which is what made intermittent failures look random.
      const failures: { filename: string; reason: string }[] = [];

      for (let i = 0; i < toDownload.length; i++) {
        const item = toDownload[i];
        const outcome = await downloadMediaItemDetailed(item, settings);
        if (outcome.ok) {
          successCount++;
        } else {
          failures.push({
            filename: item.filename || item.id || item.url,
            reason: outcome.error || 'unknown error'
          });
        }
        // Short delay between multi-downloads (only between items)
        if (toDownload.length > 1 && i < toDownload.length - 1) {
          await new Promise((r) => setTimeout(r, 250));
        }
      }

      sendResponse({
        // `success` keeps its old meaning (at least one worked) so existing
        // callers do not change behaviour…
        success: successCount > 0,
        total: toDownload.length,
        succeeded: successCount,
        // …but `complete` is what tells the truth about the batch, and
        // `failures` says what to look at.
        complete: successCount === toDownload.length,
        failed: failures.length,
        failures
      });
    })();
    return true; // Keep channel open
  }

  if (message.action === 'GET_SETTINGS') {
    getSettings().then((settings) => sendResponse({ success: true, settings }));
    return true;
  }

  if (message.action === 'SAVE_SETTINGS') {
    saveSettings(message.settings).then((settings) => sendResponse({ success: true, settings }));
    return true;
  }

  if (message.action === 'GET_HISTORY') {
    getHistory().then((history) => sendResponse({ success: true, history }));
    return true;
  }

  if (message.action === 'CLEAR_HISTORY') {
    clearHistory().then(() => sendResponse({ success: true }));
    return true;
  }

  if (message.action === 'FETCH_TWITTER_SYNDICATION') {
    (async () => {
      try {
        const resp = await fetch(message.url);
        if (!resp.ok) {
          sendResponse({ success: false, status: resp.status });
          return;
        }
        const data = await resp.json();
        sendResponse({ success: true, data });
      } catch (err: any) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }
});
}

