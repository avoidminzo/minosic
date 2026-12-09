import {
  cleanVideoTitleForSearch,
  searchMetadataFallback,
} from '../../server/services/metadataSearch.js';
import { validatePublicUrl } from '../../server/services/urlUtils.js';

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
      headers: {
        'User-Agent':
          'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      },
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

    return {
      title,
      thumbnail: ogImage || null,
      author: null,
      platform: new URL(url).hostname.replace(/^www\./, ''),
    };
  } catch {
    return null;
  }
}

async function resolveVideoMetadata(url) {
  const host = new URL(url).hostname.toLowerCase();
  const encoded = encodeURIComponent(url);

  if (host.includes('youtube.com') || host.includes('youtu.be')) {
    const data = await fetchJsonSafe(
      `https://www.youtube.com/oembed?url=${encoded}&format=json`
    );
    if (data?.title) {
      return {
        title: data.title,
        author: data.author_name || null,
        thumbnail: data.thumbnail_url || null,
        platform: 'YouTube',
      };
    }
  }

  if (host.includes('tiktok.com')) {
    const data = await fetchJsonSafe(`https://www.tiktok.com/oembed?url=${encoded}`);
    if (data?.title) {
      return {
        title: data.title,
        author: data.author_name || null,
        thumbnail: data.thumbnail_url || null,
        platform: 'TikTok',
      };
    }
  }

  if (host.includes('soundcloud.com')) {
    const data = await fetchJsonSafe(
      `https://soundcloud.com/oembed?format=json&url=${encoded}`
    );
    if (data?.title) {
      return {
        title: data.title,
        author: data.author_name || null,
        thumbnail: data.thumbnail_url || null,
        platform: 'SoundCloud',
      };
    }
  }

  if (host.includes('vimeo.com')) {
    const data = await fetchJsonSafe(`https://vimeo.com/api/oembed.json?url=${encoded}`);
    if (data?.title) {
      return {
        title: data.title,
        author: data.author_name || null,
        thumbnail: data.thumbnail_url || null,
        platform: 'Vimeo',
      };
    }
  }

  return fetchPageMeta(url);
}

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

export default async function handler(req, res) {
  setCors(res);
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const rawUrl = req.body?.url;
  let url;
  try {
    url = validatePublicUrl(rawUrl);
  } catch (err) {
    res.status(400).json({ error: err.message });
    return;
  }

  try {
    const meta = await resolveVideoMetadata(url);
    const sourceVideo = {
      url,
      platform: meta?.platform || new URL(url).hostname,
      title: meta?.title || null,
      channel: meta?.author || null,
      thumbnail: meta?.thumbnail || null,
      durationSeconds: null,
    };

    if (!meta?.title) {
      res.status(200).json({
        found: false,
        reason: 'no_metadata',
        message:
          'Could not read track metadata from this link on Vercel serverless. Try uploading the video/audio file directly for full Shazam audio fingerprinting.',
        sourceVideo,
      });
      return;
    }

    const query = cleanVideoTitleForSearch(meta.title, meta.author || '');
    const match = await searchMetadataFallback(query);

    if (match) {
      res.status(200).json({
        ...match,
        sourceVideo,
      });
      return;
    }

    res.status(200).json({
      found: false,
      reason: 'no_match',
      message:
        'No song match found from the link title. Try uploading the video/audio file directly so Minosic can fingerprint its audio.',
      sourceVideo,
    });
  } catch (err) {
    res.status(422).json({
      error: err.message || 'Could not identify music from the provided link.',
    });
  }
}
