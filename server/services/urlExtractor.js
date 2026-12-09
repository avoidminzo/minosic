import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { FFMPEG_PATH } from './audio.js';
import { identifyFileByAudio } from './shazam.js';
import { cleanVideoTitleForSearch, searchMetadataFallback } from './metadataSearch.js';
import { validatePublicUrl } from './urlUtils.js';

async function fetchJsonSafe(url) {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Minosic/1.0' },
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function decodeHtmlEntities(str = '') {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

async function fetchPageMeta(url) {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' },
      signal: AbortSignal.timeout(7000),
    });
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || !contentType.includes('text/html')) return null;
    const html = (await res.text()).slice(0, 120000);
    const ogTitle =
      /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i.exec(html)?.[1] ||
      /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i.exec(html)?.[1];
    const titleTag = /<title[^>]*>([^<]+)<\/title>/i.exec(html)?.[1];
    const ogImage =
      /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i.exec(html)?.[1];
    const title = decodeHtmlEntities(ogTitle || titleTag || '');
    if (!title) return null;
    return { title, thumbnail: ogImage || null, author: null, platform: new URL(url).hostname.replace(/^www\./, '') };
  } catch {
    return null;
  }
}

async function resolveVideoMetadataFallback(url) {
  const host = new URL(url).hostname.toLowerCase();
  const encoded = encodeURIComponent(url);
  if (host.includes('youtube.com') || host.includes('youtu.be')) {
    const data = await fetchJsonSafe(`https://www.youtube.com/oembed?url=${encoded}&format=json`);
    if (data?.title) return { title: data.title, author: data.author_name || null, thumbnail: data.thumbnail_url || null, platform: 'YouTube' };
  }
  if (host.includes('tiktok.com')) {
    const data = await fetchJsonSafe(`https://www.tiktok.com/oembed?url=${encoded}`);
    if (data?.title) return { title: data.title, author: data.author_name || null, thumbnail: data.thumbnail_url || null, platform: 'TikTok' };
  }
  if (host.includes('soundcloud.com')) {
    const data = await fetchJsonSafe(`https://soundcloud.com/oembed?format=json&url=${encoded}`);
    if (data?.title) return { title: data.title, author: data.author_name || null, thumbnail: data.thumbnail_url || null, platform: 'SoundCloud' };
  }
  if (host.includes('vimeo.com')) {
    const data = await fetchJsonSafe(`https://vimeo.com/api/oembed.json?url=${encoded}`);
    if (data?.title) return { title: data.title, author: data.author_name || null, thumbnail: data.thumbnail_url || null, platform: 'Vimeo' };
  }
  return fetchPageMeta(url);
}

const DEFAULT_PYTHON = process.platform === 'win32' ? 'python' : 'python3';
const PYTHON_CMD = process.env.PYTHON_PATH || DEFAULT_PYTHON;
const YTDLP_BIN = process.env.YTDLP_PATH || null;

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
      const meta = await resolveVideoMetadataFallback(url);
      const fallbackSource = {
        ...sourceVideo,
        platform: meta?.platform || sourceVideo.platform,
        title: meta?.title || sourceVideo.title,
        channel: meta?.author || sourceVideo.channel,
        thumbnail: meta?.thumbnail || sourceVideo.thumbnail,
      };
      const fallbackQuery = meta?.title
        ? cleanVideoTitleForSearch(meta.title, meta?.author || '')
        : null;
      if (fallbackQuery) {
        const fallback = await searchMetadataFallback(fallbackQuery);
        if (fallback) {
          return { ...fallback, sourceVideo: fallbackSource };
        }
      }
      return {
        found: false,
        reason: 'no_match',
        message:
          'Could not extract audio from this link on the server (YouTube may block server-side access). Try uploading the audio/video file directly for exact fingerprint matching.',
        sourceVideo: fallbackSource,
        debug: { extractionError: downloadError.message.split('\n')[0] },
      };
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
