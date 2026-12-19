import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ExtractedMediaItem } from '../src/shared/types';
import { setupRedditInjector } from '../src/content/platforms/reddit';
import { closePickerModal } from '../src/content/ui/pickerModal';

interface PostOptions {
  permalink: string;
  id: string;
  json?: unknown;
  packaged?: unknown;
  author?: string;
  title?: string;
}

// Live Reddit shape: no div[slot="action-row"] on any viewer; the only stable
// per-post toolbar is the credit bar.
function buildPost(opts: PostOptions) {
  const post = document.createElement('shreddit-post');
  post.setAttribute('id', `t3_${opts.id}`);
  post.setAttribute('permalink', opts.permalink);
  post.setAttribute('author', opts.author || 'reddit_user');
  post.setAttribute('post-title', opts.title || '');

  const creditBar = document.createElement('span');
  creditBar.setAttribute('slot', 'credit-bar');
  post.appendChild(creditBar);

  if (opts.packaged !== undefined) {
    const player = document.createElement('shreddit-player');
    player.setAttribute('packaged-media-json', JSON.stringify(opts.packaged));
    post.appendChild(player);
  }

  document.body.appendChild(post);
  return { post, creditBar };
}

function stubJsonFetch(routes: Record<string, unknown>) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: any) => {
    const url = String(typeof input === 'string' ? input : input.url);
    for (const [suffix, body] of Object.entries(routes)) {
      if (url.endsWith(suffix)) {
        return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
    }
    return new Response('{"error":403}', { status: 403 });
  });
}

function downloadsOf(mock: ReturnType<typeof vi.fn>, call: number): ExtractedMediaItem[] {
  return mock.mock.calls[call][0] as ExtractedMediaItem[];
}

describe('Reddit injector', () => {
  beforeEach(() => {
    closePickerModal();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('injects the download button into the credit bar when no action-row slot exists', () => {
    const { post, creditBar } = buildPost({ permalink: '/r/aww/comments/c1/post/', id: 'c1' });
    setupRedditInjector(new Map(), vi.fn().mockResolvedValue(true));

    const btn = creditBar.querySelector('.soc-dl-btn');
    expect(btn).not.toBeNull();
    expect(post.querySelector('div[slot="action-row"]')).toBeNull();
  });

  it('does not annotate the post with [data-soc-injected], which hides it from Reddit', () => {
    const { post } = buildPost({ permalink: '/r/aww/comments/c2/post/', id: 'c2' });
    setupRedditInjector(new Map(), vi.fn().mockResolvedValue(true));
    expect(post.hasAttribute('data-soc-injected')).toBe(false);
  });

  it('injects into the native action row (shadow DOM) when the post exposes one', () => {
    const { post, creditBar } = buildPost({ permalink: '/r/aww/comments/s1/post/', id: 's1' });
    const shadow = post.attachShadow({ mode: 'open' });
    const row = document.createElement('div');
    row.className = 'shreddit-post-action-row';
    const shareBtn = document.createElement('shreddit-post-share-button');
    row.appendChild(shareBtn);
    shadow.appendChild(row);

    setupRedditInjector(new Map(), vi.fn().mockResolvedValue(true));

    const btn = shadow.querySelector('.soc-dl-btn');
    expect(btn).not.toBeNull();
    expect(btn?.parentElement).toBe(row);
    expect(creditBar.querySelector('.soc-dl-btn')).toBeNull();
  });

  it('reports images with a JPEG extension from the post JSON', async () => {
    vi.stubGlobal('location', { ...window.location, origin: 'https://www.reddit.com' } as any);
    buildPost({ permalink: '/r/pics/comments/i1/post/', id: 'i1' });
    stubJsonFetch({
      '/r/pics/comments/i1/post.json': [
        { kind: 'Listing', data: { children: [{ kind: 't3', data: {
          id: 'i1', author: 'alice', title: 'pic',
          url_overridden_by_dest: 'https://i.redd.it/pic.png', post_hint: 'image'
        } }] } }
      ]
    });
    const download = vi.fn().mockResolvedValue(true);
    setupRedditInjector(new Map(), download);

    (document.querySelector('.soc-dl-btn') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(download).toHaveBeenCalled());
    const items = downloadsOf(download, 0);
    expect(items[0].url).toBe('https://i.redd.it/pic.png');
    expect(items[0].ext).toBe('.png');
  });

  it('downloads a video found in shreddit-player packaged-media-json when the post JSON covers it', async () => {
    vi.stubGlobal('location', { ...window.location, origin: 'https://www.reddit.com' } as any);
    buildPost({
      permalink: '/r/aww/comments/v1/post/', id: 'v1',
      packaged: { playbackMp4s: { duration: 20, permutations: [
        { source: { bitrateBps: 100, dimensions: { height: 720, width: 720 }, url: 'https://packaged-media.redd.it/v1/pb/m2-res_720p.mp4?sig', videoCodec: 'H264' } },
        { source: { bitrateBps: 300, dimensions: { height: 1080, width: 1080 }, url: 'https://packaged-media.redd.it/v1/pb/m2-res_1080p.mp4?sig', videoCodec: 'H264' } }
      ] } }
    });
    stubJsonFetch({
      '/r/aww/comments/v1/post.json': [
        { kind: 'Listing', data: { children: [{ kind: 't3', data: {
          id: 'v1', author: 'bob', title: 'vid', is_video: true,
          media: { reddit_video: { fallback_url: 'https://v.redd.it/v1/CMAF_1080.mp4?source=fallback', height: 1080, width: 1080, has_audio: true } }
        } }] } }
      ]
    });
    const download = vi.fn().mockResolvedValue(true);
    setupRedditInjector(new Map(), download);

    (document.querySelector('.soc-dl-btn') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(download).toHaveBeenCalled());
    const items = downloadsOf(download, 0);
    expect(items[0].type).toBe('video');
    expect(items[0].audioUrl).toBe('https://v.redd.it/v1/CMAF_AUDIO_128.mp4');
    // Packaged stream from the player should be offered (highest res first)
    expect(items[0].qualities?.[0]?.url).toContain('m2-res_1080p.mp4');
  });

  it('downloads every gallery item instead of only the first', async () => {
    vi.stubGlobal('location', { ...window.location, origin: 'https://www.reddit.com' } as any);
    buildPost({ permalink: '/r/pics/comments/g1/post/', id: 'g1' });
    stubJsonFetch({
      '/r/pics/comments/g1/post.json': [
        { kind: 'Listing', data: { children: [{ kind: 't3', data: {
          id: 'g1', author: 'carol', title: 'gallery', is_gallery: true,
          gallery_data: { items: [{ media_id: 'a', id: 1 }, { media_id: 'b', id: 2 }] },
          media_metadata: {
            a: { status: 'valid', e: 'Image', m: 'image/jpg', s: { u: 'https://preview.redd.it/a.jpg?w=1', x: 10, y: 10 } },
            b: { status: 'valid', e: 'Image', m: 'image/jpg', s: { u: 'https://preview.redd.it/b.jpg?w=1', x: 10, y: 10 } }
          }
        } }] } }
      ]
    });
    const download = vi.fn().mockResolvedValue(true);
    setupRedditInjector(new Map(), download);

    (document.querySelector('.soc-dl-btn') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(document.querySelector('.soc-picker-backdrop')).not.toBeNull());
    (document.querySelector('.soc-picker-footer .soc-picker-btn') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(download).toHaveBeenCalled());
    const items = downloadsOf(download, 0);
    expect(items).toHaveLength(2);
    expect(items.map(i => i.index)).toEqual([1, 2]);
  });
});
