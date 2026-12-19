import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import MP4Box from 'mp4box';
import { muxRedditDashStreams } from '../src/offscreen/dashMuxer';

const VIDEO_FIXTURE = readFileSync(resolve(__dirname, 'fixtures/reddit/video.mp4'));
const AUDIO_FIXTURE = readFileSync(resolve(__dirname, 'fixtures/reddit/audio.mp4'));

const VIDEO_URL = 'https://v.redd.it/abc/CMAF_720.mp4?source=fallback';
const AUDIO_URL = 'https://v.redd.it/abc/CMAF_AUDIO_128.mp4';

function toArrayBuffer(bytes: Buffer): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function mockFetch(routes: Record<string, { status: number; body?: Buffer }>) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    const route = routes[url];
    if (!route || route.status !== 200 || !route.body) {
      return new Response(null, { status: route?.status ?? 404 });
    }
    return new Response(toArrayBuffer(route.body), { status: 200 });
  });
}

function parseTracks(bytes: Uint8Array): Promise<{ tracks: Array<{ type: string; codec: string; nb_samples: number; childBoxes: string[] }> }> {
  return new Promise((resolveP, reject) => {
    const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer & { fileStart: number };
    ab.fileStart = 0;
    const file = MP4Box.createFile();
    file.onReady = (info: any) => {
      try {
        const tracks = [...info.videoTracks, ...info.audioTracks].map((t: any) => {
          const trak = file.getTrackById(t.id);
          const entry = trak.mdia.minf.stbl.stsd.entries[0];
          return {
            type: entry.type,
            codec: t.codec,
            nb_samples: t.nb_samples,
            childBoxes: (entry.boxes || []).map((b: any) => b.type)
          };
        });
        resolveP({ tracks });
      } catch (e) {
        reject(e);
      }
    };
    file.appendBuffer(ab as any);
    setTimeout(() => reject(new Error('parse timeout')), 5000);
  });
}

describe('Reddit DASH muxer', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('produces a playable file with BOTH video and audio tracks from separate streams', async () => {
    fetchMock = mockFetch({
      [VIDEO_URL]: { status: 200, body: VIDEO_FIXTURE },
      [AUDIO_URL]: { status: 200, body: AUDIO_FIXTURE }
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await muxRedditDashStreams(VIDEO_URL, AUDIO_URL);
    expect(result.audioMuxed).toBe(true);

    const bytes = new Uint8Array(await result.blob.arrayBuffer());
    // The regression: a broken mux previously emitted a ~596-byte ftyp+moov shell.
    expect(bytes.length).toBeGreaterThan(VIDEO_FIXTURE.length);
    const text = Buffer.from(bytes).toString('latin1');
    expect(text).toContain('mdat');
    expect(text).toContain('moof');

    const parsed = await parseTracks(bytes);
    expect(parsed.tracks).toHaveLength(2);
    const video = parsed.tracks.find(t => t.type === 'avc1');
    const audio = parsed.tracks.find(t => t.type === 'mp4a');
    expect(video).toBeDefined();
    expect(audio).toBeDefined();
    expect(video!.nb_samples).toBe(1); // one sample in the fixture must survive
    expect(audio!.nb_samples).toBe(1);
    // Codec config must be carried through or players cannot decode.
    expect(video!.childBoxes).toContain('avcC');
    expect(audio!.childBoxes).toContain('esds');
  });

  it('falls back to a valid video-only file and reports it when no audio stream is reachable', async () => {
    fetchMock = mockFetch({
      [VIDEO_URL]: { status: 200, body: VIDEO_FIXTURE }
      // all audio candidates 404
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await muxRedditDashStreams(VIDEO_URL, AUDIO_URL);
    expect(result.audioMuxed).toBe(false);

    const bytes = new Uint8Array(await result.blob.arrayBuffer());
    expect(bytes.length).toBe(VIDEO_FIXTURE.length);
    const parsed = await parseTracks(bytes);
    expect(parsed.tracks).toHaveLength(1);
    expect(parsed.tracks[0].type).toBe('avc1');
  });

  it('never emits the structurally invalid ~596-byte shell when both streams are present', async () => {
    fetchMock = mockFetch({
      [VIDEO_URL]: { status: 200, body: VIDEO_FIXTURE },
      [AUDIO_URL]: { status: 200, body: AUDIO_FIXTURE }
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await muxRedditDashStreams(VIDEO_URL, AUDIO_URL);
    const bytes = new Uint8Array(await result.blob.arrayBuffer());
    expect(bytes.length).toBeGreaterThan(1000);
  });
});
