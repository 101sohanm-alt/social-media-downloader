import { ExtractedMediaItem } from '../../shared/types';

export interface OpenPickerOptions {
  items: ExtractedMediaItem[];
  onDownload: (selected: ExtractedMediaItem[]) => void | Promise<void>;
  onClose?: () => void;
}

let activeCleanup: (() => void) | null = null;

/** Programmatically close the currently open picker, if any. */
export function closePickerModal(): void {
  if (activeCleanup) {
    const cleanup = activeCleanup;
    activeCleanup = null;
    cleanup();
  }
}

/**
 * Host pages ship aggressive element rules (Reddit sizes every <button> at 32px
 * and applies its own type metrics), which outrank our single-class selectors
 * and distort labels inside the picker. Pin the essential geometry inline.
 */
function pinButtonGeometry(btn: HTMLButtonElement, opts: { height?: number; padding?: string; fontSize?: string; fontWeight?: string } = {}): void {
  btn.style.boxSizing = 'border-box';
  btn.style.height = `${opts.height ?? 32}px`;
  btn.style.minHeight = `${opts.height ?? 32}px`;
  btn.style.lineHeight = '1.2';
  btn.style.padding = opts.padding ?? '0 12px';
  btn.style.fontSize = opts.fontSize ?? '13px';
  btn.style.fontWeight = opts.fontWeight ?? '600';
  btn.style.fontFamily = 'inherit';
}

function tileLabel(item: ExtractedMediaItem, position: number): string {
  const num = item.index ?? position + 1;
  const kind = item.type === 'video' ? 'video' : item.type === 'gif' ? 'GIF' : 'photo';
  return `${kind} ${num}`;
}

export function openPickerModal(options: OpenPickerOptions): void {
  const { items, onDownload, onClose } = options;
  if (!items || items.length === 0) return;

  // Single instance: replace any picker that is already open.
  closePickerModal();

  const selected = new Set<number>(items.map((_, i) => i));

  const backdrop = document.createElement('div');
  backdrop.className = 'soc-picker-backdrop';
  backdrop.setAttribute('data-testid', 'soc-picker-backdrop');

  const dialog = document.createElement('div');
  dialog.className = 'soc-picker';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-label', `Choose media to download (${items.length} items)`);

  const header = document.createElement('div');
  header.className = 'soc-picker-header';

  const title = document.createElement('span');
  title.className = 'soc-picker-title';
  title.textContent = `Download media (${items.length})`;

  const closeBtn = document.createElement('button');
  closeBtn.className = 'soc-picker-close';
  closeBtn.setAttribute('type', 'button');
  closeBtn.style.boxSizing = 'border-box';
  closeBtn.style.height = '28px';
  closeBtn.style.minHeight = '28px';
  closeBtn.style.width = '28px';
  closeBtn.style.minWidth = '28px';
  closeBtn.style.padding = '0';
  closeBtn.style.lineHeight = '1';
  closeBtn.setAttribute('aria-label', 'Close picker');
  closeBtn.textContent = '✕';

  header.appendChild(title);
  header.appendChild(closeBtn);

  const toolbar = document.createElement('div');
  toolbar.className = 'soc-picker-toolbar';

  const selectAllBtn = document.createElement('button');
  selectAllBtn.className = 'soc-picker-link';
  selectAllBtn.setAttribute('type', 'button');
  selectAllBtn.textContent = 'Select all';
  pinButtonGeometry(selectAllBtn, { height: 28, padding: '0 2px', fontSize: '12px', fontWeight: '500' });

  const clearBtn = document.createElement('button');
  clearBtn.className = 'soc-picker-link';
  clearBtn.setAttribute('type', 'button');
  clearBtn.textContent = 'Clear';
  pinButtonGeometry(clearBtn, { height: 28, padding: '0 2px', fontSize: '12px', fontWeight: '500' });

  const count = document.createElement('span');
  count.className = 'soc-picker-count';

  toolbar.appendChild(selectAllBtn);
  toolbar.appendChild(clearBtn);
  toolbar.appendChild(count);

  const grid = document.createElement('div');
  grid.className = 'soc-picker-grid';

  const tileButtons: HTMLButtonElement[] = [];

  function refresh(): void {
    count.textContent = `${selected.size} of ${items.length} selected`;
    tileButtons.forEach((tile, i) => {
      tile.classList.toggle('soc-selected', selected.has(i));
      tile.setAttribute('aria-pressed', selected.has(i) ? 'true' : 'false');
    });
    downloadSelectedBtn.disabled = selected.size === 0;
  }

  items.forEach((item, i) => {
    const tile = document.createElement('button');
    tile.className = 'soc-picker-tile soc-selected';
    tile.setAttribute('type', 'button');
    tile.setAttribute('aria-pressed', 'true');
    tile.setAttribute('aria-label', `Select ${tileLabel(item, i)}`);
    // Host pages ship generic element rules (Reddit sizes every button 32x32),
    // which outrank our single-class selector and collapse the grid track.
    // Pin the geometry inline on the element itself.
    tile.style.width = '100%';
    tile.style.height = 'auto';
    tile.style.aspectRatio = '1';
    tile.style.minWidth = '96px';
    tile.style.boxSizing = 'border-box';
    tile.style.lineHeight = 'normal';

    // Numbered placeholder is always rendered underneath, so a tile exists
    // even when the thumbnail is missing or fails to load.
    const placeholder = document.createElement('span');
    placeholder.className = 'soc-picker-thumb-fallback';
    placeholder.textContent = String(item.index ?? i + 1);
    tile.appendChild(placeholder);

    const thumb = item.thumbnailUrl || (item.type === 'image' ? item.url : undefined);
    if (thumb) {
      const img = document.createElement('img');
      img.className = 'soc-picker-thumb';
      img.alt = '';
      img.loading = 'lazy';
      img.src = thumb;
      img.addEventListener('error', () => img.remove());
      tile.appendChild(img);
    }

    if (item.type === 'video') {
      const badge = document.createElement('span');
      badge.className = 'soc-picker-badge';
      badge.textContent = '▶';
      tile.appendChild(badge);
    }

    const check = document.createElement('span');
    check.className = 'soc-picker-check';
    check.textContent = '✓';
    tile.appendChild(check);

    tile.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (selected.has(i)) {
        selected.delete(i);
      } else {
        selected.add(i);
      }
      refresh();
    });

    tileButtons.push(tile);
    grid.appendChild(tile);
  });

  const footer = document.createElement('div');
  footer.className = 'soc-picker-footer';

  const downloadSelectedBtn = document.createElement('button');
  downloadSelectedBtn.className = 'soc-picker-btn soc-picker-primary';
  downloadSelectedBtn.setAttribute('type', 'button');
  downloadSelectedBtn.textContent = 'Download selected';
  pinButtonGeometry(downloadSelectedBtn, { height: 36 });

  const downloadAllBtn = document.createElement('button');
  downloadAllBtn.className = 'soc-picker-btn';
  downloadAllBtn.setAttribute('type', 'button');
  downloadAllBtn.textContent = 'Download all';
  pinButtonGeometry(downloadAllBtn, { height: 36 });

  footer.appendChild(downloadSelectedBtn);
  footer.appendChild(downloadAllBtn);

  dialog.appendChild(header);
  dialog.appendChild(toolbar);
  dialog.appendChild(grid);
  dialog.appendChild(footer);
  backdrop.appendChild(dialog);
  document.body.appendChild(backdrop);

  let closed = false;
  function close(notify = true): void {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKeyDown, true);
    backdrop.remove();
    if (activeCleanup === cleanup) activeCleanup = null;
    if (notify) onClose?.();
  }
  function cleanup(): void {
    close(false);
  }
  activeCleanup = cleanup;

  function onKeyDown(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  }
  document.addEventListener('keydown', onKeyDown, true);

  // Clicks inside the dialog must not leak to the host page
  // (e.g. Instagram timeline navigation).
  dialog.addEventListener('click', (e) => e.stopPropagation());
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });
  closeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    close();
  });

  selectAllBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    items.forEach((_, i) => selected.add(i));
    refresh();
  });
  clearBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    selected.clear();
    refresh();
  });

  downloadSelectedBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const chosen = items.filter((_, i) => selected.has(i));
    if (chosen.length === 0) return;
    close(false);
    void onDownload(chosen);
  });
  downloadAllBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    close(false);
    void onDownload([...items]);
  });

  refresh();
}
