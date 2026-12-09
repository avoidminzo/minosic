import express from 'express';
import cors from 'cors';
import multer from 'multer';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FFMPEG_PATH } from './services/audio.js';
import { identifyFileByAudio, identifyPcmBuffer } from './services/shazam.js';
import { checkYtDlpAvailable, identifyFromUrl } from './services/urlExtractor.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const UPLOAD_DIR = path.join(os.tmpdir(), 'minosic-uploads');

fsSync.mkdirSync(UPLOAD_DIR, { recursive: true });

const ALLOWED_EXTENSIONS = new Set([
  '.mp3',
  '.wav',
  '.m4a',
  '.aac',
  '.ogg',
  '.flac',
  '.opus',
  '.wma',
  '.mp4',
  '.mov',
  '.webm',
  '.mkv',
  '.avi',
  '.m4v',
  '.3gp',
]);

const upload = multer({
  dest: UPLOAD_DIR,
  limits: {
    fileSize: 150 * 1024 * 1024, // 150 MB
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const isMediaMime =
      file.mimetype?.startsWith('audio/') || file.mimetype?.startsWith('video/');
    if (isMediaMime || ALLOWED_EXTENSIONS.has(ext)) {
      cb(null, true);
      return;
    }
    cb(
      new Error(
        'Unsupported file type. Please upload an audio (MP3, WAV, M4A, OGG, FLAC) or video (MP4, MOV, WebM, MKV) file.'
      )
    );
  },
});

const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));

app.get('/api/health', async (_req, res) => {
  const ytdlp = await checkYtDlpAvailable();
  res.json({
    ok: true,
    app: 'minosic',
    mode: 'full',
    ffmpegAvailable: fsSync.existsSync(FFMPEG_PATH),
    fingerprintEngine: true,
    ytdlp,
  });
});

app.post('/api/identify/pcm', async (req, res) => {
  const { pcmBase64, fileName, sampledAtSeconds, mediaDurationSeconds } = req.body || {};
  if (!pcmBase64 || typeof pcmBase64 !== 'string') {
    res.status(400).json({ error: 'Missing PCM audio data.' });
    return;
  }

  try {
    const pcmBuffer = Buffer.from(pcmBase64, 'base64');
    const result = await identifyPcmBuffer(pcmBuffer, {
      sampledAtSeconds,
      mediaDurationSeconds,
      sourceFile: fileName ? { name: fileName } : undefined,
    });
    res.json(result);
  } catch (err) {
    res.status(422).json({
      error: err.message || 'Failed to fingerprint audio sample.',
    });
  }
});

app.post('/api/identify/file', upload.single('file'), async (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'Please select or drop an audio/video file.' });
    return;
  }

  const tempPath = req.file.path;
  try {
    const result = await identifyFileByAudio(tempPath, {
      sourceFile: {
        name: req.file.originalname,
        sizeBytes: req.file.size,
        mimeType: req.file.mimetype,
      },
    });
    res.json(result);
  } catch (err) {
    res.status(422).json({
      error: err.message || 'Failed to analyze the uploaded media file.',
    });
  } finally {
    await fs.rm(tempPath, { force: true }).catch(() => {});
  }
});

app.post('/api/identify/url', async (req, res) => {
  const rawUrl = req.body?.url;
  if (!rawUrl || typeof rawUrl !== 'string') {
    res.status(400).json({ error: 'Please paste a music video or media URL.' });
    return;
  }

  try {
    const result = await identifyFromUrl(rawUrl);
    res.json(result);
  } catch (err) {
    res.status(422).json({
      error: err.message || 'Could not identify music from the provided link.',
    });
  }
});

// Multer & global error handler
app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({ error: 'File is too large. Maximum supported size is 150 MB.' });
      return;
    }
    res.status(400).json({ error: err.message });
    return;
  }
  res.status(400).json({ error: err?.message || 'Unexpected server error.' });
});

if (fsSync.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
  app.get('/{*splat}', (_req, res) => {
    res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
}

const PORT = Number(process.env.PORT) || 3000;
app.listen(PORT, () => {
  console.log(`Minosic server listening on http://localhost:${PORT}`);
});
