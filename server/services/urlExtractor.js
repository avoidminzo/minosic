import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { FFMPEG_PATH } from './audio.js';
import { identifyFileByAudio, searchMetadataFallback } from './shazam.js';

const DEFAULT_PYTHON = process.platform === 'win32' ? 'python' : 'python3';
const PYTHON_CMD = process.env.PYTHON_PATH || DEFAULT_PYTHON;
const YTDLP_BIN = process.env.YTDLP_PATH || null;

function isPrivateIp(host) {
  const cleaned = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    cleaned === 'localhost' ||
    cleaned.endsWith('.local') ||
    cleaned === '::1' ||
    cleaned.startsWith('fe80:') ||
    cleaned.startsWith('fc') ||
    cleaned.startsWith('fd')
  ) {
    return true;
  }
  if (net.isIPv4(cleaned)) {
    const parts = cleaned.split('.').map(Number);
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
  }
  return false;
}

export function validatePublicUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') {
    throw new Error('Please provide a valid music video link.');
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid URL format. Please paste a full http:// or https:// link.');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Only http:// and https:// links are supported.');
  }
  if (isPrivateIp(parsed.hostname)) {
    throw new Error('Private or local network URLs are not allowed.');
  }
  return parsed.toString();
}

function runYtDlp(args, timeoutMs = 45000) {
  const cmd = YTDLP_BIN || PYTHON_CMD;
  const cmdArgs = YTDLP_BIN ? args : ['-m', 'yt_dlp', ...args];

  return new Promise((resolve, reject) => {
    execFile(
      cmd,
      cmdArgs,
      {
        timeout: timeoutMs,
        maxBuffer: 15 * 1024 * 1024,
        windowsHide: true,
      },
      (err, stdout, stderr) => {
        if (err) {
          const message = (stderr || err.message || '').trim();
          reject(new Error(message || 'yt-dlp failed to process the URL'));
          return;
        }
        resolve({ stdout, stderr });
      }
    );
  });
}

export async function checkYtDlpAvailable() {
  try {
    const { stdout } = await runYtDlp(['--version'], 8000);
    return { available: true, version: stdout.trim() };
  } catch (err) {
    return { available: false, error: err.message };
  }
}

function cleanVideoTitleForSearch(title = '', uploader = '') {
  let cleaned = title
    .replace(/\((official|music|lyric|lyrics|audio|video|hd|4k|hq|visualizer|mv|live|remix)[^)]*\)/gi, ' ')
    .replace(/\[(official|music|lyric|lyrics|audio|video|hd|4k|hq|visualizer|mv|live)[^\]]*\]/gi, ' ')
    .replace(/\b(official\s+music\s+video|official\s+video|official\s+audio|music\s+video|lyric\s+video|full\s+song|hd|4k|mv)\b/gi, ' ')
    .replace(/\b(ft\.?|feat\.?)\s+[^-|]+/gi, ' ')
    .replace(/[|•·]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length < 3 && uploader) {
    cleaned = `${title} ${uploader}`.trim();
  }
  return cleaned;
}

function pickSourceVideoMeta(info, originalUrl) {
  if (!info) {
    return {
      url: originalUrl,
      platform: null,
      title: null,
      channel: null,
      thumbnail: null,
      durationSeconds: null,
    };
  }
  return {
    url: info.webpage_url || originalUrl,
    platform: info.extractor_key || info.extractor || null,
    title: info.title || null,
    channel: info.channel || info.uploader || null,
    thumbnail: info.thumbnail || null,
    durationSeconds: Number.isFinite(info.duration) ? info.duration : null,
  };
}

async function fetchVideoInfo(url) {
  try {
    const { stdout } = await runYtDlp(
      ['--dump-single-json', '--no-playlist', '--no-warnings', '--skip-download', url],
      25000
    );
    return JSON.parse(stdout);
  } catch {
    return null;
  }
}

async function downloadAudioSnippet(url, workDir, durationSeconds) {
  const outputTemplate = path.join(workDir, 'media.%(ext)s');
  const commonArgs = [
    '--no-playlist',
    '--no-warnings',
    '--ffmpeg-location',
    path.dirname(FFMPEG_PATH),
    '-f',
    'bestaudio[filesize<35M]/bestaudio/best[filesize<40M]/best',
    '--max-filesize',
    '45M',
    '-o',
    outputTemplate,
  ];

  // For longer videos, try downloading only a 25-second slice first to save time & bandwidth.
  if (durationSeconds && durationSeconds > 50) {
    const startSec = Math.min(20, Math.floor(durationSeconds * 0.15));
    const endSec = startSec + 25;
    try {
      await runYtDlp(
        [...commonArgs, '--download-sections', `*${startSec}-${endSec}`, url],
        45000
      );
      const files = await fs.readdir(workDir);
      if (files.length > 0) {
        return path.join(workDir, files[0]);
      }
    } catch {
      // Clean partial files and fall back to normal download below
      const leftovers = await fs.readdir(workDir).catch(() => []);
      await Promise.all(
        leftovers.map((f) => fs.rm(path.join(workDir, f), { force: true }).catch(() => {}))
      );
    }
  }

  await runYtDlp([...commonArgs, url], 60000);
  const files = await fs.readdir(workDir);
  if (!files.length) {
    throw new Error('Could not download audio from this link.');
  }
  return path.join(workDir, files[0]);
}

export async function identifyFromUrl(rawUrl) {
  const url = validatePublicUrl(rawUrl);
  const workDir = path.join(os.tmpdir(), `minosic-${crypto.randomUUID()}`);
  await fs.mkdir(workDir, { recursive: true });

  try {
    const info = await fetchVideoInfo(url);
    const sourceVideo = pickSourceVideoMeta(info, url);

    let downloadedPath = null;
    let downloadError = null;

    try {
      downloadedPath = await downloadAudioSnippet(url, workDir, sourceVideo.durationSeconds);
    } catch (err) {
      downloadError = err;
    }

    if (downloadedPath) {
      const fingerprintResult = await identifyFileByAudio(downloadedPath, { sourceVideo });
      if (fingerprintResult.found) {
        return fingerprintResult;
      }
    }

    // Fallback: try embedded track/artist metadata or cleaned video title via iTunes Search API
    const metadataQuery =
      info?.track && info?.artist
        ? `${info.track} ${info.artist}`
        : info?.track
        ? info.track
        : info?.title
        ? cleanVideoTitleForSearch(info.title, sourceVideo.channel)
        : null;

    if (metadataQuery) {
      const fallback = await searchMetadataFallback(metadataQuery);
      if (fallback) {
        return {
          ...fallback,
          sourceVideo,
        };
      }
    }

    if (downloadError && !info) {
      throw new Error(
        `Could not access this link. Make sure it is a public music video or media URL. (${downloadError.message.split('\n')[0]})`
      );
    }

    return {
      found: false,
      reason: 'no_match',
      message:
        'Audio was analyzed, but no exact track match was found. Try a cleaner clip or another link.',
      sourceVideo,
    };
  } finally {
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}
