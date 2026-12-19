import { muxRedditDashStreams } from './dashMuxer';

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.action === 'MUX_REDDIT_DASH') {
    const { videoUrl, audioUrl } = message;
    muxRedditDashStreams(videoUrl, audioUrl)
      .then(async (result) => {
        const dataUrl = await blobToDataUrl(result.blob);
        // audioMuxed lets the downloader distinguish "video saved without sound"
        // from a full success instead of reporting both identically.
        sendResponse({ success: true, dataUrl, audioMuxed: result.audioMuxed });
      })
      .catch((err) => {
        sendResponse({ success: false, error: err.message });
      });
    return true; // Keep channel open for async response
  }
});
