# minosic

 
Music finder web app that identifies songs from **music video links** (YouTube, TikTok, Instagram Reels, SoundCloud, Facebook, or direct media URLs) and **uploaded audio/video files** (MP4, MOV, WebM, MKV, MP3, WAV, M4A, OGG, FLAC).

## How It Works

1. **Link Extraction (`yt-dlp`)**: Fetches video metadata and extracts an audio snippet from public music video URLs.
2. **Audio Processing (`ffmpeg`)**: Samples clean 16kHz mono PCM audio across smart time offsets so talking/silent intros don't block recognition.
3. **Acoustic Fingerprinting (`node-shazam`)**: Matches the audio fingerprint against Shazam's catalog (with iTunes Search metadata fallback for links if needed).

## Run Locally

```bash
npm install
npm run build
npm start
```

Then open `http://localhost:3000`.

For development with Vite hot-reload:

```bash
# Terminal 1
npm run dev:server

# Terminal 2
npm run dev:client
```

## Deploy with Docker (Render / Railway / Fly.io)

Because `minosic` uses `ffmpeg` and `yt-dlp` on the backend to extract audio from music video links and uploaded files, deploy it as a Docker web service:

```bash
docker build -t minosic .
docker run -p 3000:3000 minosic
```

Includes `render.yaml` for 1-click deployment on [Render](https://render.com) (`runtime: docker`).

## Deploy on Vercel

Includes `vercel.json` and serverless functions under `api/`:

- **File uploads (`/api/identify/pcm`)**: The browser decodes audio/video files via Web Audio API into compact 16kHz mono PCM slices (~384 KB) and fingerprints them with Shazam on Vercel Serverless Functions (bypassing the 4.5 MB upload limit).
- **Music video links (`/api/identify/url`)**: Resolves oEmbed/OpenGraph metadata and matches tracks via iTunes Search API (or uses full `yt-dlp` audio fingerprinting if `VITE_API_BASE_URL` points to a Docker/Render backend).
