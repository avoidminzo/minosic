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
