export function cleanVideoTitleForSearch(title = '', uploader = '') {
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

/**
 * Fallback lookup via iTunes Search API when audio fingerprinting isn't available or fails.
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
