import { useEffect, useRef, useState } from 'react';
import { extractBrowserPcmSlices } from './utils/browserAudio.js';
import {
  AlertCircle,
  AudioLines,
  Check,
  ClipboardPaste,
  Copy,
  Disc3,
  ExternalLink,
  FileAudio,
  FileVideo,
  History,
  Link2,
  Music2,
  Pause,
  Play,
  Radio,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';

const HISTORY_KEY = 'minosic_history_v1';
const DEFAULT_API_BASE = 'https://minosic.onrender.com';
const API_BASE = (
  import.meta.env.VITE_API_BASE_URL ||
  (typeof window !== 'undefined' && window.location.hostname.endsWith('github.io')
    ? DEFAULT_API_BASE
    : '')
).replace(/\/$/, '');

const SCAN_STAGES_URL = [
  'Fetching music video stream...',
  'Extracting audio waveform...',
  'Generating acoustic fingerprint...',
  'Matching against music catalog...',
];

const SCAN_STAGES_FILE = [
  'Reading uploaded media...',
  'Isolating clean audio sample...',
  'Generating acoustic fingerprint...',
  'Identifying track & metadata...',
];

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

function formatTime(sec) {
  if (!Number.isFinite(sec)) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export default function App() {
  const [mode, setMode] = useState('link'); // 'link' | 'file'
  const [urlInput, setUrlInput] = useState('');
  const [selectedFile, setSelectedFile] = useState(null);
  const [filePreviewUrl, setFilePreviewUrl] = useState(null);
  const [isDragging, setIsDragging] = useState(false);

  const [loading, setLoading] = useState(false);
  const [scanStageIndex, setScanStageIndex] = useState(0);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);

  const [showLyrics, setShowLyrics] = useState(false);
  const [copied, setCopied] = useState(false);

  const [health, setHealth] = useState(null);
  const [history, setHistory] = useState(() => {
    try {
      const saved = localStorage.getItem(HISTORY_KEY);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  // Preview audio player state
  const audioRef = useRef(null);
  const fileInputRef = useRef(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [audioProgress, setAudioProgress] = useState(0);
  const [audioDuration, setAudioDuration] = useState(0);

  useEffect(() => {
    fetch(`${API_BASE}/api/health`)
      .then((r) => r.json())
      .then((data) => setHealth(data))
      .catch(() => setHealth({ ok: false }));
  }, []);

  useEffect(() => {
    if (!loading) {
      setScanStageIndex(0);
      return undefined;
    }
    const stages = mode === 'link' ? SCAN_STAGES_URL : SCAN_STAGES_FILE;
    const timer = setInterval(() => {
      setScanStageIndex((prev) => (prev + 1) % stages.length);
    }, 2200);
    return () => clearInterval(timer);
  }, [loading, mode]);

  useEffect(() => {
    if (!selectedFile) {
      setFilePreviewUrl(null);
      return undefined;
    }
    const objUrl = URL.createObjectURL(selectedFile);
    setFilePreviewUrl(objUrl);
    return () => URL.revokeObjectURL(objUrl);
  }, [selectedFile]);

  useEffect(() => {
    // Reset preview player whenever result changes
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    setIsPlaying(false);
    setAudioProgress(0);
    setAudioDuration(0);
    setShowLyrics(false);
  }, [result]);

  function pushToHistory(item) {
    if (!item?.found) return;
    setHistory((prev) => {
      const deduped = prev.filter(
        (h) => !(h.title === item.title && h.artist === item.artist)
      );
      const updated = [{ ...item, foundAt: Date.now() }, ...deduped].slice(0, 12);
      try {
        localStorage.setItem(HISTORY_KEY, JSON.stringify(updated));
      } catch {
        // Ignore storage quota errors
      }
      return updated;
    });
  }

  async function handlePasteClipboard() {
    try {
      const text = await navigator.clipboard.readText();
      if (text) setUrlInput(text.trim());
    } catch {
      // Clipboard permission may be denied; ignore silently
    }
  }

  async function handleIdentifyUrl(e) {
    e.preventDefault();
    const trimmed = urlInput.trim();
    if (!trimmed) {
      setError('Please paste a music video or media link first.');
      return;
    }

    setLoading(true);
    setError(null);
    setResult(null);

    try {
      const res = await fetch(`${API_BASE}/api/identify/url`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: trimmed }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not process this link.');
      }
      setResult(data);
      if (data.found) pushToHistory(data);
    } catch (err) {
      setError(err.message || 'Something went wrong while analyzing the link.');
    } finally {
      setLoading(false);
    }
  }

  async function handleIdentifyFile(e) {
    e.preventDefault();
    if (!selectedFile) {
      setError('Please select or drop a video or audio file first.');
      return;
    }

    setLoading(true);
    setError(null);
    setResult(null);

    try {
      if (health?.ffmpegAvailable) {
        const formData = new FormData();
        formData.append('file', selectedFile);

        const res = await fetch(`${API_BASE}/api/identify/file`, {
          method: 'POST',
          body: formData,
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Could not analyze the uploaded file.');
        }
        setResult(data);
        if (data.found) pushToHistory(data);
      } else {
        const { duration, slices } = await extractBrowserPcmSlices(selectedFile);
        if (!slices.length) {
          setResult({
            found: false,
            reason: 'no_audio',
            message: 'No audible audio stream was detected in this file.',
            mediaDurationSeconds: duration,
          });
          return;
        }

        let lastData = null;
        for (const slice of slices) {
          const res = await fetch(`${API_BASE}/api/identify/pcm`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              ...slice,
              fileName: selectedFile.name,
            }),
          });
          const data = await res.json();
          if (!res.ok) {
            throw new Error(data.error || 'Could not analyze the uploaded file.');
          }
          lastData = data;
          if (data.found) break;
        }

        setResult(lastData);
        if (lastData?.found) pushToHistory(lastData);
      }
    } catch (err) {
      setError(err.message || 'Something went wrong while analyzing the file.');
    } finally {
      setLoading(false);
    }
  }

  function handleFilePicked(file) {
    if (!file) return;
    setError(null);
    setSelectedFile(file);
  }

  function handleDrop(e) {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) handleFilePicked(file);
  }

  function togglePreviewPlayback() {
    const el = audioRef.current;
    if (!el) return;
    if (isPlaying) {
      el.pause();
      setIsPlaying(false);
    } else {
      el.play().then(() => setIsPlaying(true)).catch(() => {});
    }
  }

  function handleSeekPreview(e) {
    const el = audioRef.current;
    if (!el || !audioDuration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    el.currentTime = ratio * audioDuration;
    setAudioProgress(el.currentTime);
  }

  function handleCopyTrack() {
    if (!result?.found) return;
    const text = `${result.artist} — ${result.title}`;
    navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  }

  function clearHistory() {
    setHistory([]);
    localStorage.removeItem(HISTORY_KEY);
  }

  const scanText =
    mode === 'link'
      ? SCAN_STAGES_URL[scanStageIndex]
      : SCAN_STAGES_FILE[scanStageIndex];

  const isVideoFile = selectedFile?.type?.startsWith('video/');

  return (
    <div className="app-shell">
      <div className="ambient-bg">
        <div className="orb orb-1" />
        <div className="orb orb-2" />
        <div className="orb orb-3" />
      </div>

      <main className="container">
        <header className="topbar">
          <a
            href="#top"
            className="brand"
            onClick={(e) => {
              e.preventDefault();
              setResult(null);
              setError(null);
            }}
          >
            <div className="brand-mark">
              <AudioLines size={22} color="#fff" />
            </div>
            <span className="brand-name">minosic</span>
          </a>

          <div className="status-pill" title="Audio Recognition Engine Status">
            <span
              className={`status-dot ${
                health && (!health.ok || (!health.ffmpegAvailable && !health.fingerprintEngine))
                  ? 'warn'
                  : ''
              }`}
            />
            {!health
              ? 'Connecting engine...'
              : health.ok && health.ffmpegAvailable
              ? 'Sonic Engine Ready'
              : health.ok && health.fingerprintEngine
              ? 'Cloud Engine Ready'
              : 'Limited Engine Mode'}
          </div>
        </header>

        <section className="hero">
          <div className="hero-badge">
            <Sparkles size={14} />
            Audio Fingerprinting + Video Link Extractor
          </div>
          <h1>Find Any Song in Seconds</h1>
          <p>
            Paste a music video link or upload any audio/video clip —{' '}
            <strong>minosic</strong> listens to the waveform and identifies the exact
            track, artist, preview, and streaming links.
          </p>
        </section>

        <section className="glass-card">
          <div className="mode-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'link'}
              className={`mode-tab ${mode === 'link' ? 'active' : ''}`}
              onClick={() => {
                setMode('link');
                setError(null);
              }}
            >
              <Link2 size={18} />
              Music Video Link
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'file'}
              className={`mode-tab ${mode === 'file' ? 'active' : ''}`}
              onClick={() => {
                setMode('file');
                setError(null);
              }}
            >
              <Upload size={18} />
              Upload Audio / Video
            </button>
          </div>

          {mode === 'link' ? (
            <form className="url-form" onSubmit={handleIdentifyUrl}>
              <div className="url-input-wrap">
                <Link2 size={18} className="url-icon" />
                <input
                  type="url"
                  className="url-input"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="Paste YouTube, TikTok, Instagram Reel, SoundCloud, or MP4 link..."
                  disabled={loading}
                />
                {urlInput ? (
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => setUrlInput('')}
                    title="Clear link"
                  >
                    <X size={15} />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={handlePasteClipboard}
                    title="Paste from clipboard"
                  >
                    <ClipboardPaste size={15} />
                    Paste
                  </button>
                )}
              </div>

              <div className="platform-hints">
                <span>Supports public links from:</span>
                <div className="platform-chips">
                  <span className="chip">YouTube / Shorts</span>
                  <span className="chip">TikTok</span>
                  <span className="chip">Instagram Reels</span>
                  <span className="chip">Facebook</span>
                  <span className="chip">SoundCloud</span>
                  <span className="chip">Direct MP4 / MP3</span>
                </div>
              </div>

              <button type="submit" className="primary-btn" disabled={loading}>
                <Search size={18} />
                {loading ? 'Identifying Music...' : 'Find Music from Link'}
              </button>
            </form>
          ) : (
            <form className="url-form" onSubmit={handleIdentifyFile}>
              <div
                className={`dropzone ${isDragging ? 'dragging' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="audio/*,video/*,.mp3,.wav,.m4a,.ogg,.flac,.mp4,.mov,.webm,.mkv,.avi"
                  style={{ display: 'none' }}
                  onChange={(e) => handleFilePicked(e.target.files?.[0])}
                />
                <div className="dropzone-icon">
                  <Upload size={26} />
                </div>
                <h3>Drop your video or audio file here</h3>
                <p>MP4, MOV, WebM, MKV, MP3, WAV, M4A, FLAC supported (up to 150 MB)</p>
              </div>

              {selectedFile && (
                <div className="selected-file-bar">
                  <div className="selected-file-info">
                    {isVideoFile ? (
                      <FileVideo size={22} color="#22d3ee" />
                    ) : (
                      <FileAudio size={22} color="#a5b4fc" />
                    )}
                    <div style={{ minWidth: 0 }}>
                      <div className="selected-file-name">{selectedFile.name}</div>
                      <div className="selected-file-size">
                        {formatBytes(selectedFile.size)}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => setSelectedFile(null)}
                    disabled={loading}
                  >
                    <X size={15} />
                    Remove
                  </button>
                </div>
              )}

              {filePreviewUrl && (
                <div style={{ marginTop: 4 }}>
                  {isVideoFile ? (
                    <video
                      src={filePreviewUrl}
                      controls
                      muted
                      style={{
                        width: '100%',
                        maxHeight: 210,
                        borderRadius: 14,
                        background: '#000',
                        border: '1px solid rgba(255,255,255,0.08)',
                      }}
                    />
                  ) : (
                    <audio
                      src={filePreviewUrl}
                      controls
                      style={{ width: '100%', height: 40 }}
                    />
                  )}
                </div>
              )}

              <button
                type="submit"
                className="primary-btn"
                disabled={loading || !selectedFile}
              >
                <Radio size={18} />
                {loading ? 'Listening & Matching...' : 'Identify Song from File'}
              </button>
            </form>
          )}
        </section>

        {loading && (
          <section className="glass-card scanning-card">
            <div className="pulse-ring">
              <div className="pulse-core">
                <Music2 size={28} color="#fff" />
              </div>
            </div>
            <h3 style={{ margin: '0 0 6px', fontSize: '1.15rem' }}>
              Listening with minosic...
            </h3>
            <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.92rem' }}>
              {scanText}
            </p>
            <div className="wave-bars" aria-hidden="true">
              <span />
              <span />
              <span />
              <span />
              <span />
              <span />
            </div>
          </section>
        )}

        {error && !loading && (
          <section className="alert-card" role="alert">
            <AlertCircle size={22} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <div style={{ fontWeight: 600, marginBottom: 4 }}>Could not identify</div>
              <div style={{ fontSize: '0.9rem', opacity: 0.92 }}>{error}</div>
            </div>
          </section>
        )}

        {result && !result.found && !loading && (
          <section className="not-found-card">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
              <Disc3 size={22} color="#fbbf24" />
              <h3 style={{ margin: 0, fontSize: '1.1rem', color: '#fde68a' }}>
                No Exact Song Match Found
              </h3>
            </div>
            <p style={{ margin: '0 0 10px', color: '#fef3c7', fontSize: '0.92rem' }}>
              {result.message}
            </p>
            {result.sourceVideo?.title && (
              <div style={{ fontSize: '0.84rem', color: '#fcd34d', opacity: 0.9 }}>
                Video analyzed: <strong>{result.sourceVideo.title}</strong>
                {result.sourceVideo.channel ? ` • ${result.sourceVideo.channel}` : ''}
              </div>
            )}
          </section>
        )}

        {result && result.found && !loading && (
          <section className="glass-card result-card">
            {result.coverArt && (
              <div
                className="result-backdrop"
                style={{ backgroundImage: `url(${result.coverArt})` }}
              />
            )}

            <div className="result-inner">
              <div className="result-top">
                <div className="cover-wrap">
                  {result.coverArt ? (
                    <img src={result.coverArt} alt={`${result.title} cover`} />
                  ) : (
                    <div
                      style={{
                        width: '100%',
                        height: '100%',
                        display: 'grid',
                        placeItems: 'center',
                      }}
                    >
                      <Disc3 size={56} color="#64748b" />
                    </div>
                  )}
                </div>

                <div className="result-meta">
                  <div
                    className={`match-badge ${
                      result.matchType === 'fingerprint' ? 'fingerprint' : 'metadata'
                    }`}
                  >
                    <Sparkles size={13} />
                    {result.matchLabel || 'Matched Track'}
                  </div>

                  <h2 className="track-title">{result.title}</h2>
                  <p className="track-artist">{result.artist}</p>

                  <div className="meta-tags">
                    {result.album && <span className="meta-tag">Album: {result.album}</span>}
                    {result.released && (
                      <span className="meta-tag">Released: {result.released}</span>
                    )}
                    {result.genre && <span className="meta-tag">{result.genre}</span>}
                    {result.label && <span className="meta-tag">{result.label}</span>}
                    {result.isrc && <span className="meta-tag">ISRC: {result.isrc}</span>}
                  </div>
                </div>
              </div>

              {result.previewUrl && (
                <div className="preview-bar">
                  <audio
                    ref={audioRef}
                    src={result.previewUrl}
                    onTimeUpdate={(e) => setAudioProgress(e.currentTarget.currentTime)}
                    onLoadedMetadata={(e) => setAudioDuration(e.currentTarget.duration)}
                    onEnded={() => setIsPlaying(false)}
                  />
                  <button
                    type="button"
                    className="play-btn"
                    onClick={togglePreviewPlayback}
                    title={isPlaying ? 'Pause preview' : 'Play 30s preview'}
                  >
                    {isPlaying ? <Pause size={18} /> : <Play size={18} style={{ marginLeft: 2 }} />}
                  </button>
                  <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', minWidth: 52 }}>
                    Preview
                  </div>
                  <div className="progress-track" onClick={handleSeekPreview}>
                    <div
                      className="progress-fill"
                      style={{
                        width: audioDuration
                          ? `${(audioProgress / audioDuration) * 100}%`
                          : '0%',
                      }}
                    />
                  </div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', minWidth: 68, textAlign: 'right' }}>
                    {formatTime(audioProgress)} / {formatTime(audioDuration || 30)}
                  </div>
                </div>
              )}

              <div className="links-grid">
                {result.links?.spotify && (
                  <a
                    className="platform-link"
                    href={result.links.spotify}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Spotify <ExternalLink size={14} />
                  </a>
                )}
                {result.links?.appleMusic && (
                  <a
                    className="platform-link"
                    href={result.links.appleMusic}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Apple Music <ExternalLink size={14} />
                  </a>
                )}
                {result.links?.youtubeMusic && (
                  <a
                    className="platform-link"
                    href={result.links.youtubeMusic}
                    target="_blank"
                    rel="noreferrer"
                  >
                    YouTube Music <ExternalLink size={14} />
                  </a>
                )}
                {result.links?.youtube && (
                  <a
                    className="platform-link"
                    href={result.links.youtube}
                    target="_blank"
                    rel="noreferrer"
                  >
                    YouTube <ExternalLink size={14} />
                  </a>
                )}
                {result.links?.shazam && (
                  <a
                    className="platform-link"
                    href={result.links.shazam}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Shazam <ExternalLink size={14} />
                  </a>
                )}
                <button
                  type="button"
                  className="platform-link"
                  onClick={handleCopyTrack}
                >
                  {copied ? <Check size={14} color="#34d399" /> : <Copy size={14} />}
                  {copied ? 'Copied!' : 'Copy Song'}
                </button>
                {result.lyrics?.length > 0 && (
                  <button
                    type="button"
                    className="platform-link"
                    onClick={() => setShowLyrics((v) => !v)}
                  >
                    {showLyrics ? 'Hide Lyrics' : 'Show Lyrics'}
                  </button>
                )}
              </div>

              {showLyrics && result.lyrics?.length > 0 && (
                <div className="lyrics-box">
                  {result.lyrics.map((line, i) => (
                    <div key={i} style={{ minHeight: line ? undefined : 14 }}>
                      {line}
                    </div>
                  ))}
                  {result.lyricsFooter && (
                    <div style={{ marginTop: 14, fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                      {result.lyricsFooter}
                    </div>
                  )}
                </div>
              )}

              {(result.sourceVideo?.title || result.sourceFile?.name) && (
                <div className="source-strip">
                  <span>
                    Source:{' '}
                    <strong style={{ color: 'var(--text-secondary)' }}>
                      {result.sourceVideo?.title || result.sourceFile?.name}
                    </strong>
                    {result.sourceVideo?.platform ? ` (${result.sourceVideo.platform})` : ''}
                  </span>
                  {Number.isFinite(result.sampledAtSeconds) && (
                    <span>Sampled at {formatTime(result.sampledAtSeconds)}</span>
                  )}
                </div>
              )}
            </div>
          </section>
        )}

        {history.length > 0 && (
          <section className="history-section">
            <div className="history-header">
              <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <History size={18} color="#22d3ee" />
                Recent Finds
              </h2>
              <button type="button" className="icon-btn" onClick={clearHistory}>
                <Trash2 size={14} />
                Clear
              </button>
            </div>
            <div className="history-grid">
              {history.map((item, idx) => (
                <button
                  key={`${item.title}-${item.artist}-${idx}`}
                  type="button"
                  className="history-item"
                  onClick={() => {
                    setResult(item);
                    setError(null);
                    window.scrollTo({ top: 180, behavior: 'smooth' });
                  }}
                >
                  {item.coverArt ? (
                    <img src={item.coverArt} alt="" className="history-thumb" />
                  ) : (
                    <div
                      className="history-thumb"
                      style={{ display: 'grid', placeItems: 'center' }}
                    >
                      <Music2 size={20} color="#64748b" />
                    </div>
                  )}
                  <div className="history-text">
                    <div className="history-title">{item.title}</div>
                    <div className="history-artist">{item.artist}</div>
                  </div>
                </button>
              ))}
            </div>
          </section>
        )}
      </main>

      <footer className="footer">
        minosic — Instant Music Finder from Music Video Links & Media Files
      </footer>
    </div>
  );
}
