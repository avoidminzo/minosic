import { execFile } from 'node:child_process';
import ffmpegInstaller from '@ffmpeg-installer/ffmpeg';
import { s16LEToSamplesArray } from 'node-shazam';

export const FFMPEG_PATH = process.env.FFMPEG_PATH || ffmpegInstaller.path;

/**
 * Parse media duration in seconds by inspecting ffmpeg stderr output.
 */
export function getMediaDuration(filePath) {
  return new Promise((resolve) => {
    execFile(
      FFMPEG_PATH,
      ['-hide_banner', '-i', filePath],
      { timeout: 15000, maxBuffer: 2 * 1024 * 1024 },
      (_err, _stdout, stderr) => {
        const match = /Duration:\s*(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(stderr || '');
        if (!match) {
          resolve(null);
          return;
        }
        const hours = Number(match[1]);
        const minutes = Number(match[2]);
        const seconds = Number(match[3]);
        resolve(hours * 3600 + minutes * 60 + seconds);
      }
    );
  });
}

/**
 * Extract 16kHz mono signed 16-bit PCM samples directly into memory using ffmpeg.
 */
export function extractPcmSamples(filePath, startSeconds = 0, durationSeconds = 12) {
  return new Promise((resolve, reject) => {
    const args = ['-hide_banner', '-loglevel', 'error'];
    if (startSeconds > 0) {
      args.push('-ss', String(startSeconds));
    }
    args.push(
      '-t',
      String(durationSeconds),
      '-i',
      filePath,
      '-vn',
      '-f',
      's16le',
      '-acodec',
      'pcm_s16le',
      '-ac',
      '1',
      '-ar',
      '16000',
      'pipe:1'
    );

    execFile(
      FFMPEG_PATH,
      args,
      {
        encoding: 'buffer',
        timeout: 30000,
        maxBuffer: 10 * 1024 * 1024,
      },
      (err, stdout, stderr) => {
        if (err) {
          const msg = stderr ? stderr.toString('utf8').trim() : err.message;
          reject(new Error(`Audio extraction failed: ${msg || 'Unsupported media format'}`));
          return;
        }
        if (!stdout || stdout.length < 32000) {
          resolve([]);
          return;
        }
        resolve(s16LEToSamplesArray(stdout));
      }
    );
  });
}

/**
 * Check if extracted PCM samples contain audible audio rather than near-silence.
 */
export function hasAudibleSignal(samples) {
  if (!samples || samples.length === 0) return false;
  let sumSquares = 0;
  const step = Math.max(1, Math.floor(samples.length / 4000));
  let count = 0;
  for (let i = 0; i < samples.length; i += step) {
    const v = samples[i];
    sumSquares += v * v;
    count++;
  }
  const rms = Math.sqrt(sumSquares / Math.max(1, count));
  return rms > 40;
}

/**
 * Choose smart sample start offsets (in seconds) based on total media duration.
 */
export function getSampleOffsets(duration) {
  if (!duration || !Number.isFinite(duration) || duration <= 14) {
    return [0];
  }
  if (duration <= 30) {
    return [Math.floor(duration * 0.2), 0];
  }
  if (duration <= 90) {
    return [20, 45, 5];
  }
  return [25, 65, 105, 5];
}
