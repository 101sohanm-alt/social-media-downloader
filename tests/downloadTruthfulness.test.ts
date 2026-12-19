import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { downloadMediaItem } from '../src/background/downloadManager';
import { ExtractedMediaItem, UserSettings } from '../src/shared/types';

const SETTINGS: UserSettings = {
  subfolder: '',
  filenameTemplate: '{platform}_{author}_{id}_{index}',
  autoDownloadAllCarousel: true
};

const VIDEO_ITEM: ExtractedMediaItem = {
  id: 'v1',
  platform: 'reddit',
  type: 'video',
  author: 'bob',
  url: 'https://v.redd.it/v1/CMAF_1080.mp4',
  audioUrl: 'https://v.redd.it/v1/CMAF_AUDIO_128.mp4',
  isDashMuxRequired: true,
  ext: '.mp4'
};

function installChrome(overrides: Record<string, any> = {}) {
  const stored: Record<string, any> = {};
  const chromeMock = {
    storage: {
      local: {
        get: vi.fn(async (key: string) => ({ [key]: stored[key] })),
        set: vi.fn(async (obj: Record<string, any>) => { Object.assign(stored, obj); })
      }
    },
    downloads: { download: vi.fn(async () => 42) },
    runtime: {
      getURL: vi.fn((p: string) => `chrome-extension://x/${p}`),
      getContexts: vi.fn(async () => [{}]), // offscreen already open
      sendMessage: vi.fn(async () => ({ success: false })),
      lastError: undefined,
      ...overrides.runtime
    },
    offscreen: { createDocument: vi.fn(async () => {}) },
    ...overrides
  };
  vi.stubGlobal('chrome', chromeMock);
  return { chromeMock, stored };
}

describe('download truthfulness', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('records a Reddit video as completed when the muxed file keeps its audio', async () => {
    const { chromeMock, stored } = installChrome({
      runtime: {
        getURL: vi.fn((p: string) => `chrome-extension://x/${p}`),
        getContexts: vi.fn(async () => [{}]),
        sendMessage: vi.fn(async () => ({ success: true, dataUrl: 'data:video/mp4;base64,AA==', audioMuxed: true }))
      }
    });

    const ok = await downloadMediaItem(VIDEO_ITEM, SETTINGS);
    expect(ok).toBe(true);
    expect(chromeMock.downloads.download).toHaveBeenCalled();
    const history = stored['downloadHistory'];
    expect(history).toHaveLength(1);
    expect(history[0].status).toBe('completed');
  });

  it('records a video-only mux fallback as partial, not completed', async () => {
    const { chromeMock, stored } = installChrome({
      runtime: {
        getURL: vi.fn((p: string) => `chrome-extension://x/${p}`),
        getContexts: vi.fn(async () => [{}]),
        sendMessage: vi.fn(async () => ({ success: true, dataUrl: 'data:video/mp4;base64,AA==', audioMuxed: false }))
      }
    });

    const ok = await downloadMediaItem(VIDEO_ITEM, SETTINGS);
    expect(ok).toBe(true);
    expect(chromeMock.downloads.download).toHaveBeenCalled();
    const history = stored['downloadHistory'];
    expect(history[0].status).toBe('partial');
  });
});
