/**
 * The download-status text must reflect a PARTIAL failure.
 *
 * Regression guard for a real bug: `requestDownload` returned a bare boolean and
 * every caller did `ok ? 'Saved!' : 'Download failed'`. A 9-of-10 batch returned
 * true, so the UI said "Saved!" while one file was silently lost — exactly the
 * "sometimes some media can't download" report.
 *
 * Tests the ACTUAL exported function, not a copy of its logic, so the test cannot
 * drift from what ships.
 */
import { describe, it, expect } from 'vitest';
import { describeDownloadOutcome } from '../src/shared/downloadStatus';

describe('describeDownloadOutcome', () => {
  it('reports full success without inventing a partial one', () => {
    expect(describeDownloadOutcome({ succeeded: 1, total: 1, failed: 0 })).toEqual({
      state: 'success',
      text: 'Saved!',
    });
    expect(describeDownloadOutcome({ succeeded: 4, total: 4, failed: 0 })).toEqual({
      state: 'success',
      text: 'Saved 4 items',
    });
  });

  it('NEVER reports plain "Saved!" when items failed', () => {
    const r = describeDownloadOutcome({
      succeeded: 9,
      total: 10,
      failed: 1,
      error: 'curl exit 22',
    });
    expect(r.state).toBe('error');
    expect(r.text).not.toBe('Saved!');
    expect(r.text).toContain('9 of 10');
    expect(r.text).toContain('curl exit 22');
  });

  it('surfaces the reason on total failure', () => {
    const r = describeDownloadOutcome({
      succeeded: 0,
      total: 3,
      failed: 3,
      error: 'curl: (22) The requested URL returned error: 403',
    });
    expect(r.state).toBe('error');
    expect(r.text).toContain('403');
  });

  it('degrades gracefully with no outcome and with no reason', () => {
    expect(describeDownloadOutcome(null)).toEqual({ state: 'success', text: 'Saved!' });
    expect(describeDownloadOutcome({ succeeded: 0, total: 2, failed: 2 })).toEqual({
      state: 'error',
      text: 'Download failed',
    });
  });

  it('partial failure without a reason still names the count', () => {
    const r = describeDownloadOutcome({ succeeded: 2, total: 5, failed: 3 });
    expect(r.state).toBe('error');
    expect(r.text).toBe('Saved 2 of 5');
  });

  it('a single failing item is not reported as success', () => {
    const r = describeDownloadOutcome({ succeeded: 0, total: 1, failed: 1, error: 'host unavailable' });
    expect(r.state).toBe('error');
    expect(r.text).toContain('host unavailable');
  });
});
