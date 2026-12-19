import MP4Box from 'mp4box';
import { getRedditAudioCandidates } from '../shared/dashResolver';

export interface MuxResult {
  blob: Blob;
  /** False when the video was saved without audio (no audio stream reachable or muxing failed). */
  audioMuxed: boolean;
}

/** Codec-configuration and descriptive boxes that must be copied onto the output sample entry. */
const VIDEO_DESCRIPTION_BOXES = ['avcC', 'hvcC', 'av1C', 'pasp', 'clap', 'colr', 'btrt'];
const AUDIO_DESCRIPTION_BOXES = ['esds', 'dOps', 'btrt'];

/**
 * MP4Box.addTrack needs a real sample-entry fourcc ('avc1' / 'mp4a'); the previous
 * implementation passed 'video' / 'audio', which is not a registered sample entry, so
 * addTrack returned undefined and every sample was dropped into a 596-byte shell.
 * The source sample entry (and its avcC/esds config) has to be lifted off the parsed
 * track — `info.videoTracks[0]` has no `mdia`, so look the track up by id.
 */
function sourceSampleEntry(file: any, trackId: number): any {
  try {
    const trak = file.getTrackById(trackId);
    return trak.mdia.minf.stbl.stsd.entries[0] || null;
  } catch {
    return null;
  }
}

function pickDescriptionBoxes(entry: any, allow: string[]): any[] {
  if (!entry || !Array.isArray(entry.boxes)) return [];
  return entry.boxes.filter((b: any) => allow.includes(b.type));
}

async function fetchBytes(url: string): Promise<ArrayBuffer | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    return buf.byteLength > 0 ? buf : null;
  } catch {
    return null;
  }
}

/**
 * Multiplexes separate MP4 video and AAC/MP4 audio streams into a single synchronized MP4 Blob.
 */
export async function muxRedditDashStreams(videoUrl: string, audioUrl?: string): Promise<MuxResult> {
  const videoBuffer = await fetchBytes(videoUrl);
  if (!videoBuffer) {
    throw new Error('Failed to fetch Reddit video stream');
  }
  const videoOnly: MuxResult = { blob: new Blob([videoBuffer], { type: 'video/mp4' }), audioMuxed: false };

  const candidateUrls: string[] = [];
  if (audioUrl) candidateUrls.push(audioUrl);
  for (const candidate of getRedditAudioCandidates(videoUrl)) {
    if (!candidateUrls.includes(candidate)) candidateUrls.push(candidate);
  }

  let audioBuffer: ArrayBuffer | null = null;
  for (const candidate of candidateUrls) {
    audioBuffer = await fetchBytes(candidate);
    if (audioBuffer) break;
  }

  // No audio split reachable: the video file is still complete on its own.
  if (!audioBuffer) return videoOnly;

  const muxed = await new Promise<MuxResult>((resolve) => {
    let settled = false;
    const settle = (r: MuxResult) => {
      if (settled) return;
      settled = true;
      resolve(r);
    };
    const fallback = () => settle(videoOnly);

    try {
      const outMp4 = MP4Box.createFile();
      const videoMp4 = MP4Box.createFile();
      const audioMp4 = MP4Box.createFile();

      let videoDone = false;
      let audioDone = false;

      const checkBothReady = () => {
        if (!videoDone || !audioDone) return;
        try {
          const buffer = outMp4.getBuffer();
          if (!buffer || buffer.byteLength === 0) {
            fallback();
            return;
          }
          settle({ blob: new Blob([buffer], { type: 'video/mp4' }), audioMuxed: true });
        } catch {
          fallback();
        }
      };

      videoMp4.onReady = (info: any) => {
        try {
          const vTrack = info.videoTracks[0];
          if (!vTrack) {
            fallback();
            return;
          }
          const entry = sourceSampleEntry(videoMp4, vTrack.id);
          const type = entry?.type || 'avc1';

          const outTrackId = outMp4.addTrack({
            type,
            hdlr: 'vide',
            name: 'VideoHandler',
            width: vTrack.track_width,
            height: vTrack.track_height,
            timescale: vTrack.timescale,
            duration: vTrack.duration,
            media_duration: vTrack.duration,
            nb_samples: vTrack.nb_samples,
            description_boxes: pickDescriptionBoxes(entry, VIDEO_DESCRIPTION_BOXES)
          });

          if (outTrackId === undefined) {
            fallback();
            return;
          }

          videoMp4.setExtractionOptions(vTrack.id, null, { nbSamples: 1000 });
          videoMp4.onSamples = (_id: number, _user: any, samples: any[]) => {
            for (const sample of samples) {
              outMp4.addSample(outTrackId, sample.data, sample);
            }
            videoDone = true;
            checkBothReady();
          };
          videoMp4.start();
        } catch {
          fallback();
        }
      };

      audioMp4.onReady = (info: any) => {
        try {
          const aTrack = info.audioTracks[0];
          if (!aTrack) {
            fallback();
            return;
          }
          const entry = sourceSampleEntry(audioMp4, aTrack.id);
          const type = entry?.type || 'mp4a';

          const outTrackId = outMp4.addTrack({
            type,
            hdlr: 'soun',
            name: 'SoundHandler',
            timescale: aTrack.timescale,
            duration: aTrack.duration,
            media_duration: aTrack.duration,
            samplerate: aTrack.audio?.sample_rate,
            channel_count: aTrack.audio?.channel_count,
            nb_samples: aTrack.nb_samples,
            description_boxes: pickDescriptionBoxes(entry, AUDIO_DESCRIPTION_BOXES)
          });

          if (outTrackId === undefined) {
            fallback();
            return;
          }

          audioMp4.setExtractionOptions(aTrack.id, null, { nbSamples: 1000 });
          audioMp4.onSamples = (_id: number, _user: any, samples: any[]) => {
            for (const sample of samples) {
              outMp4.addSample(outTrackId, sample.data, sample);
            }
            audioDone = true;
            checkBothReady();
          };
          audioMp4.start();
        } catch {
          fallback();
        }
      };

      const vBuf: any = videoBuffer.slice(0);
      vBuf.fileStart = 0;
      videoMp4.appendBuffer(vBuf);
      videoMp4.flush();

      const aBuf: any = audioBuffer.slice(0);
      aBuf.fileStart = 0;
      audioMp4.appendBuffer(aBuf);
      audioMp4.flush();

      // Safety net: a stream that never finishes must still yield the complete video.
      setTimeout(fallback, 3500);
    } catch {
      fallback();
    }
  });

  return muxed;
}
