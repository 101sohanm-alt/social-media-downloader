/**
 * Status text for a download batch.
 *
 * Lives in its own module rather than inside `isolated_bridge.ts` because that
 * file is a single IIFE with no exports — anything defined there is reachable
 * only from inside the content script and cannot be unit tested. Pure string
 * decisions belong somewhere a test can call them.
 */

export interface DownloadOutcomeSummary {
  succeeded: number;
  total: number;
  failed: number;
  /** The first failure's reason, if the host or API gave one. */
  error?: string;
}

export interface DownloadStatus {
  state: 'success' | 'error';
  text: string;
}

/**
 * Describe what actually happened to a batch.
 *
 * The rule that matters: never report plain success when any item failed. The
 * old code returned a bare boolean and every caller did
 * `ok ? 'Saved!' : 'Download failed'`, so a 9-of-10 batch said "Saved!" while one
 * file was silently lost.
 */
export function describeDownloadOutcome(outcome: DownloadOutcomeSummary | null): DownloadStatus {
  if (!outcome) return { state: 'success', text: 'Saved!' };

  const { succeeded, total, failed, error } = outcome;

  if (failed === 0) {
    return { state: 'success', text: total > 1 ? `Saved ${succeeded} items` : 'Saved!' };
  }

  if (succeeded === 0) {
    return { state: 'error', text: error ? `Download failed: ${error}` : 'Download failed' };
  }

  // Partial: name the count so the user knows something is missing.
  return {
    state: 'error',
    text: `Saved ${succeeded} of ${total}${error ? ` — ${error}` : ''}`,
  };
}
