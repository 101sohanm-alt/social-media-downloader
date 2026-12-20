import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

describe('MAIN-world fetch interceptor', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('calls the native fetch with window as receiver even when the page invokes fetch as a method', async () => {
    const receivers: unknown[] = [];
    const stub = function (this: unknown) {
      receivers.push(this);
      return Promise.resolve(new Response('{}', { status: 200 }));
    };
    vi.stubGlobal('fetch', stub);

    vi.resetModules();
    await import('../src/content/main_interceptor');

    // Page-style indirection: fetch referenced as an object property, so `this`
    // is the plain object, not window.
    const holder = { fetch: globalThis.fetch };
    await holder.fetch('https://example.invalid/data');

    expect(receivers).toHaveLength(1);
    expect(receivers[0]).toBe(globalThis.window ?? globalThis);
    expect(receivers[0]).not.toBe(holder);
  });
});
