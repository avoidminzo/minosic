import {
  extractPcmSamples,
  getMediaDuration,
  getSampleOffsets,
} from './audio.js';
import {
  hasAudibleSignal,
  normalizeShazamTrack,
  recognizePcmSamples,
  s16LEToSamplesArray,
} from './shazamCore.js';
import { searchMetadataFallback } from './metadataSearch.js';

export { normalizeShazamTrack, searchMetadataFallback };

/**
 * Identify a track from a 16kHz mono s16le PCM buffer.
 */
export async function identifyPcmBuffer(pcmBuffer, extra = {}) {
  const samples = s16LEToSamplesArray(pcmBuffer);
  if (!samples.length || !hasAudibleSignal(samples)) {
    return {
      found: false,
      reason: 'no_audio',
      message: 'No audible audio was detected in this sample.',
      ...extra,
    };
  }

  const result = await recognizePcmSamples(samples);
  if (result?.track) {
    return normalizeShazamTrack(result, extra);
  }

  return {
    found: false,
    reason: 'no_match',
    message: 'Could not find an exact audio fingerprint match for this sample.',
    ...extra,
  };
}

/**
 * Identify a track from a local audio/video file by sampling multiple offsets.
 */
export async function identifyFileByAudio(filePath, extra = {}) {
  const duration = await getMediaDuration(filePath);
  const offsets = getSampleOffsets(duration);

  let lastError = null;
  let hadAudibleAudio = false;

  for (const offset of offsets) {
    try {
      const samples = await extractPcmSamples(filePath, offset, 12);
      if (!samples.length || !hasAudibleSignal(samples)) {
        continue;
      }
      hadAudibleAudio = true;

      const result = await recognizePcmSamples(samples);
      if (result?.track) {
        return normalizeShazamTrack(result, {
          ...extra,
          sampledAtSeconds: offset,
          mediaDurationSeconds: duration,
        });
      }
    } catch (err) {
      lastError = err;
    }
  }

  if (!hadAudibleAudio && lastError) {
    throw lastError;
  }

  if (!hadAudibleAudio) {
    return {
      found: false,
      reason: 'no_audio',
      message: 'No audible audio stream was detected in this file.',
      mediaDurationSeconds: duration,
    };
  }

  return {
    found: false,
    reason: 'no_match',
    message: 'Could not find an exact audio fingerprint match for this track.',
    mediaDurationSeconds: duration,
  };
}
