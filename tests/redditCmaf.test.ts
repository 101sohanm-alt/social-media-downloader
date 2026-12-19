import { describe, it, expect } from 'vitest';
import { parseRedditMedia } from '../src/parsers/redditParser';
import { resolveRedditDashAudioUrl, getRedditAudioCandidates } from '../src/shared/dashResolver';

function hostedVideo(fallbackUrl: string, extra: Record<string, unknown> = {}) {
  return {
    kind: 't3',
    data: {
      id: 'cmv1',
      author: 'author1',
      title: 'CMAF post',
      is_video: true,
      media: {
        reddit_video: {
          fallback_url: fallbackUrl,
          width: 1080,
          height: 1080,
          has_audio: true,
          ...extra
        }
      }
    }
  };
}

// Real shape observed on live Reddit (2026-12-19):
// fallback_url = https://v.redd.it/<id>/CMAF_1080.mp4?source=fallback
// separate audio  = https://v.redd.it/<id>/CMAF_AUDIO_128.mp4
const CMAF_1080 = 'https://v.redd.it/np6yp1xxhe8i1/CMAF_1080.mp4?source=fallback';

describe('Reddit CMAF hosted video (current Reddit format)', () => {
  it('resolves the CMAF audio stream URL from a CMAF video fallback URL', () => {
    expect(resolveRedditDashAudioUrl(CMAF_1080)).toBe('https://v.redd.it/np6yp1xxhe8i1/CMAF_AUDIO_128.mp4');
  });

  it('resolves audio for the lower-bitrate CMAF_AUDIO_64 fallback variant', () => {
    expect(resolveRedditDashAudioUrl('https://v.redd.it/abc/CMAF_720.mp4')).toBe(
      'https://v.redd.it/abc/CMAF_AUDIO_128.mp4'
    );
  });

  it('lists CMAF audio candidates', () => {
    const candidates = getRedditAudioCandidates(CMAF_1080);
    expect(candidates[0]).toBe('https://v.redd.it/np6yp1xxhe8i1/CMAF_AUDIO_128.mp4');
    expect(candidates).toContain('https://v.redd.it/np6yp1xxhe8i1/CMAF_AUDIO_64.mp4');
  });

  it('still resolves legacy DASH audio (posts cached from older JSON)', () => {
    expect(resolveRedditDashAudioUrl('https://v.redd.it/old/DASH_720.mp4?source=fallback')).toBe(
      'https://v.redd.it/old/DASH_AUDIO_128.mp4'
    );
  });

  it('builds qualities from CMAF_<N> variants, capped at the source height', () => {
    const result = parseRedditMedia(hostedVideo(CMAF_1080));
    expect(result).toHaveLength(1);
    const item = result[0];
    expect(item.type).toBe('video');
    expect(item.isDashMuxRequired).toBe(true);
    expect(item.audioUrl).toBe('https://v.redd.it/np6yp1xxhe8i1/CMAF_AUDIO_128.mp4');
    const labels = (item.qualities || []).map(q => q.label);
    expect(labels).toEqual(['1080p', '720p', '480p', '360p', '240p']);
    expect(item.qualities?.[1]?.url).toBe('https://v.redd.it/np6yp1xxhe8i1/CMAF_720.mp4');
  });

  it('does not request CMAF quality variants above the source height', () => {
    const result = parseRedditMedia(hostedVideo('https://v.redd.it/low/CMAF_480.mp4', { height: 480 }));
    const labels = (result[0].qualities || []).map(q => q.label);
    expect(labels).toEqual(['480p', '360p', '240p']);
  });

  it('accepts a CLEAN_<N>.mp4 fallback without trying to mux a missing audio split', () => {
    const result = parseRedditMedia(hostedVideo('https://v.redd.it/n0aud/CLEAN_720.mp4', { has_audio: false }));
    const item = result[0];
    expect(item.isDashMuxRequired).toBe(false);
    expect(item.audioUrl).toBeUndefined();
    expect(item.qualities?.[0]?.url).toBe('https://v.redd.it/n0aud/CLEAN_720.mp4');
  });
});
