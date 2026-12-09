import { Shazam, s16LEToSamplesArray } from 'node-shazam';

export { s16LEToSamplesArray };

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
 * Shazam recognition on 16kHz mono s16le sample arrays.
 */
export async function recognizePcmSamples(samples, language = 'en') {
  return shazam.fullRecognizeSong(samples, undefined, language);
}
