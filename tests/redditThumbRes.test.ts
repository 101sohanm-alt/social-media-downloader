import { describe, it, expect } from 'vitest';
import { parseRedditMedia } from '../src/parsers/redditParser';

describe('Reddit preview thumbnail resolution', () => {
  it('uses a readable gallery preview (>=320px) instead of the smallest one', () => {
    const raw = {
      kind: 't3',
      data: {
        id: 'g1',
        author: 'a',
        title: 'gallery',
        is_gallery: true,
        gallery_data: { items: [{ media_id: 'm1', id: 1 }] },
        media_metadata: {
          m1: {
            status: 'valid',
            e: 'Image',
            m: 'image/jpeg',
            s: { u: 'https://preview.redd.it/m1.jpeg?width=1080&s=big', x: 1080, y: 1080 },
            p: [
              { u: 'https://preview.redd.it/m1.jpeg?width=108&s=tiny', x: 108, y: 108 },
              { u: 'https://preview.redd.it/m1.jpeg?width=640&s=mid', x: 640, y: 640 },
              { u: 'https://preview.redd.it/m1.jpeg?width=1080&s=big', x: 1080, y: 1080 }
            ]
          }
        }
      }
    };
    const [item] = parseRedditMedia(raw);
    expect(item.thumbnailUrl).toContain('width=640');
    expect(item.thumbnailUrl).not.toContain('width=108');
  });

  it('falls back to the largest available preview when nothing reaches 320px', () => {
    const raw = {
      kind: 't3',
      data: {
        id: 'g2',
        author: 'a',
        title: 'small',
        is_gallery: true,
        gallery_data: { items: [{ media_id: 'm1', id: 1 }] },
        media_metadata: {
          m1: {
            status: 'valid',
            e: 'Image',
            m: 'image/jpeg',
            s: { u: 'https://preview.redd.it/m2.jpeg?width=216&s=only', x: 216, y: 216 },
            p: [
              { u: 'https://preview.redd.it/m2.jpeg?width=108&s=tiny', x: 108, y: 108 },
              { u: 'https://preview.redd.it/m2.jpeg?width=216&s=small', x: 216, y: 216 }
            ]
          }
        }
      }
    };
    const [item] = parseRedditMedia(raw);
    expect(item.thumbnailUrl).toContain('width=216');
  });

  it('uses a readable image preview instead of the smallest resolution', () => {
    const raw = {
      kind: 't3',
      data: {
        id: 'i1',
        author: 'a',
        title: 'image',
        post_hint: 'image',
        url_overridden_by_dest: 'https://i.redd.it/pic.png',
        preview: {
          images: [{
            resolutions: [
              { url: 'https://preview.redd.it/pic.png?width=108&amp;s=tiny', width: 108, height: 108 },
              { url: 'https://preview.redd.it/pic.png?width=960&amp;s=big', width: 960, height: 960 }
            ]
          }]
        }
      }
    };
    const [item] = parseRedditMedia(raw);
    expect(item.thumbnailUrl).toContain('width=960');
    expect(item.thumbnailUrl).not.toContain('width=108');
  });
});
