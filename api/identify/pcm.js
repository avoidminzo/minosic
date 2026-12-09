import {
  hasAudibleSignal,
  normalizeShazamTrack,
  recognizePcmSamples,
  s16LEToSamplesArray,
} from '../../server/services/shazamCore.js';

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '3mb',
    },
  },
};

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

  const { pcmBase64, fileName, sampledAtSeconds, mediaDurationSeconds } = req.body || {};
  if (!pcmBase64 || typeof pcmBase64 !== 'string') {
    res.status(400).json({ error: 'Missing PCM audio data.' });
    return;
  }

  try {
    const pcmBuffer = Buffer.from(pcmBase64, 'base64');
    const samples = s16LEToSamplesArray(pcmBuffer);

    if (!samples.length || !hasAudibleSignal(samples)) {
      res.status(200).json({
        found: false,
        reason: 'no_audio',
        message: 'No audible audio was detected in this sample.',
        mediaDurationSeconds,
      });
      return;
    }

    const result = await recognizePcmSamples(samples);
    if (result?.track) {
      res.status(200).json(
        normalizeShazamTrack(result, {
          sampledAtSeconds,
          mediaDurationSeconds,
          sourceFile: fileName ? { name: fileName } : undefined,
        })
      );
      return;
    }

    res.status(200).json({
      found: false,
      reason: 'no_match',
      message: 'Could not find an exact audio fingerprint match for this clip.',
      mediaDurationSeconds,
    });
  } catch (err) {
    res.status(422).json({
      error: err.message || 'Failed to fingerprint audio sample.',
    });
  }
}
