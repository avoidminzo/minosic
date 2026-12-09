export default function handler(_req, res) {
  res.status(200).json({
    ok: true,
    app: 'minosic',
    mode: 'vercel-serverless',
    ffmpegAvailable: false,
    fingerprintEngine: true,
    ytdlp: { available: false },
  });
}
