import { describe, it, expect, beforeEach } from 'vitest';
import { openPickerModal, closePickerModal } from '../src/content/ui/pickerModal';
import { ExtractedMediaItem } from '../src/shared/types';

function galleryItems(): ExtractedMediaItem[] {
  return [1, 2, 3, 4].map((n) => ({
    id: 'g1',
    platform: 'reddit' as const,
    type: 'image' as const,
    author: 'a',
    url: `https://preview.redd.it/p${n}.jpeg`,
    ext: '.jpeg',
    index: n,
    total: 4,
    thumbnailUrl: `https://preview.redd.it/p${n}.jpeg?width=216`
  }));
}

describe('picker tile sizing', () => {
  beforeEach(() => {
    closePickerModal();
    document.body.innerHTML = '';
  });

  // Reddit (and any host page with a generic `button { width: 32px }` rule) otherwise
  // collapses the grid cells to a 32px streak, so the photo is cropped to ~28px.
  // The tile must fill its grid track instead of shrinking to its content.
  it('pins the tile to the full width of its grid track and keeps square via aspect-ratio', () => {
    openPickerModal({ items: galleryItems(), onDownload: () => {} });

    const tile = document.querySelector('.soc-picker-tile') as HTMLElement;
    expect(tile).not.toBeNull();
    expect(tile.style.width).toBe('100%');
    expect(tile.style.aspectRatio.replace(/\s/g, '')).toBe('1/1');
    expect(tile.style.minWidth).toBeTruthy();
  });
});
