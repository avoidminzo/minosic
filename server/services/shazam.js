import { Shazam } from 'node-shazam';
import {
  extractPcmSamples,
  getMediaDuration,
  getSampleOffsets,
  hasAudibleSignal,
} from './audio.js';

const shazam = new Shazam();

function findProviderLink(providers = [], type) {
  const provider = providers.find((p) => p?.type?.toUpperCase() === type.toUpperCase());
  if (!provider?.actions) return null;
  for (const action of provider.actions) {
    if (action?.uri && /^https?:\/\//i.test(action.uri)) {
      return action.uri;
    }
  }
  return null;
}

function findAppleMusicLink(hub) {
  const options = hub?.options || [];
  for (const opt of options) {
    for (const action of opt.actions || []) {
      if (action?.uri && /music\.apple\.com/i.test(action.uri)) {
        return action.uri;
      }
    }
  }
  return null;
}

function findPreviewUrl(hub) {
  const actions = hub?.actions || [];
  for (const action of actions) {
    if (action?.type === 'uri' && action?.uri && /^https?:\/\//i.test(action.uri)) {
      return action.uri;
    }
  }
  return null;
}

function extractSongMetadata(sections = []) {
  const songSection = sections.find((s) => s?.type === 'SONG');
  const metaMap = {};
  for (const item of songSection?.metadata || []) {
    if (item?.title && item?.text) {
      metaMap[item.title.toLowerCase()] = item.text;
    }
  }

  const lyricsSection = sections.find((s) => s?.type === 'LYRICS');
  const lyrics = Array.isArray(lyricsSection?.text) ? lyricsSection.text : null;

  return {
    album: metaMap.album || null,
    label: metaMap.label || null,
    released: metaMap.released || null,
    lyrics,
    lyricsFooter: lyricsSection?.footer || null,
  };
}

export function normalizeShazamTrack(root, extra = {}) {
  const track = root?.track;
  if (!track) return null;

  const title = track.title || 'Unknown Title';
  const artist = track.subtitle || 'Unknown Artist';
  const searchQuery = encodeURIComponent(`${title} ${artist}`);
  const { album, label, released, lyrics, lyricsFooter } = extractSongMetadata(track.sections);

  const spotifyDirect = findProviderLink(track.hub?.providers, 'SPOTIFY');
  const deezerDirect = findProviderLink(track.hub?.providers, 'DEEZER');
  const appleMusicDirect = findAppleMusicLink(track.hub);

  return {
    found: true,
    matchType: 'fingerprint',
    matchLabel: 'Audio Fingerprint Match',
    title,
    artist,
    album,
    released,
    label,
    genre: track.genres?.primary || null,
    isrc: track.isrc || null,
    explicit: Boolean(track.hub?.explicit),
    coverArt: track.images?.coverarthq || track.images?.coverart || track.hub?.image || null,
    backgroundArt: track.images?.background || null,
    previewUrl: findPreviewUrl(track.hub),
    lyrics,
    lyricsFooter,
    links: {
      shazam: track.url || null,
      spotify: spotifyDirect || `https://open.spotify.com/search/${searchQuery}`,
      appleMusic: appleMusicDirect || `https://music.apple.com/us/search?term=${searchQuery}`,
      youtube: `https://www.youtube.com/results?search_query=${searchQuery}`,
      youtubeMusic: `https://music.youtube.com/search?q=${searchQuery}`,
      deezer: deezerDirect || null,
    },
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

      const result = await shazam.fullRecognizeSong(samples);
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

/**
 * Fallback lookup via iTunes Search API when audio fingerprinting fails on a video URL
 * that carries track/title metadata.
 */
export async function searchMetadataFallback(query) {
  if (!query || !query.trim()) return null;
  try {
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(query.trim())}&entity=song&limit=3`;
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const data = await res.json();
    const item = data?.results?.[0];
    if (!item) return null;

    const title = item.trackName;
    const artist = item.artistName;
    const searchQuery = encodeURIComponent(`${title} ${artist}`);
    const artwork = item.artworkUrl100
      ? item.artworkUrl100.replace('100x100bb', '600x600bb')
      : null;

    return {
      found: true,
      matchType: 'metadata',
      matchLabel: 'Video Metadata Match',
      title,
      artist,
      album: item.collectionName || null,
      released: item.releaseDate ? item.releaseDate.slice(0, 4) : null,
      label: null,
      genre: item.primaryGenreName || null,
      isrc: null,
      explicit: item.trackExplicitness === 'explicit',
      coverArt: artwork,
      backgroundArt: artwork,
      previewUrl: item.previewUrl || null,
      lyrics: null,
      lyricsFooter: null,
      links: {
        shazam: null,
        spotify: `https://open.spotify.com/search/${searchQuery}`,
        appleMusic: item.trackViewUrl || `https://music.apple.com/us/search?term=${searchQuery}`,
        youtube: `https://www.youtube.com/results?search_query=${searchQuery}`,
        youtubeMusic: `https://music.youtube.com/search?q=${searchQuery}`,
        deezer: null,
      },
    };
  } catch {
    return null;
  }
}
