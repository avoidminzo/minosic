const TARGET_SAMPLE_RATE = 16000;
const SLICE_SECONDS = 12;

function getOffsets(duration) {
  if (!duration || !Number.isFinite(duration) || duration <= 14) return [0];
  if (duration <= 30) return [Math.floor(duration * 0.2), 0];
  if (duration <= 90) return [20, 45, 5];
  return [25, 65, 105, 5];
}

function uint8ToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function hasAudibleRms(int16Samples) {
  if (!int16Samples.length) return false;
  let sumSq = 0;
  const step = Math.max(1, Math.floor(int16Samples.length / 4000));
  let count = 0;
  for (let i = 0; i < int16Samples.length; i += step) {
    const v = int16Samples[i];
    sumSq += v * v;
    count++;
  }
  return Math.sqrt(sumSq / Math.max(1, count)) > 40;
}

async function renderOffsetToPcmBase64(audioBuffer, offsetSeconds) {
  const remaining = Math.max(0, audioBuffer.duration - offsetSeconds);
  const clipDuration = Math.min(SLICE_SECONDS, remaining);
  if (clipDuration < 2) return null;

  const frameCount = Math.floor(clipDuration * TARGET_SAMPLE_RATE);
  const offlineCtx = new OfflineAudioContext(1, frameCount, TARGET_SAMPLE_RATE);

  const source = offlineCtx.createBufferSource();
  source.buffer = audioBuffer;
  source.connect(offlineCtx.destination);
  source.start(0, offsetSeconds, clipDuration);

  const rendered = await offlineCtx.startRendering();
  const floatSamples = rendered.getChannelData(0);
  const int16 = new Int16Array(floatSamples.length);

  for (let i = 0; i < floatSamples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, floatSamples[i]));
    int16[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }

  if (!hasAudibleRms(int16)) return null;

  return {
    pcmBase64: uint8ToBase64(new Uint8Array(int16.buffer)),
    sampledAtSeconds: offsetSeconds,
    mediaDurationSeconds: audioBuffer.duration,
  };
}

/**
 * Decode an uploaded audio/video file in the browser and yield 16kHz mono PCM slices (~384 KB each)
 * so Vercel serverless functions can fingerprint even large video files without hitting upload limits.
 */
export async function extractBrowserPcmSlices(file) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Your browser does not support Web Audio decoding.');
  }

  const audioCtx = new AudioCtx();
  try {
    const arrayBuffer = await file.arrayBuffer();
    const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);
    const offsets = getOffsets(audioBuffer.duration);

    const slices = [];
    for (const offset of offsets) {
      const slice = await renderOffsetToPcmBase64(audioBuffer, offset);
      if (slice) slices.push(slice);
    }

    return {
      duration: audioBuffer.duration,
      slices,
    };
  } catch {
    throw new Error(
      'Could not decode audio from this file in the browser. Try MP4, WebM, MOV, MP3, WAV, or M4A.'
    );
  } finally {
    await audioCtx.close().catch(() => {});
  }
}
