import net from 'node:net';

function isPrivateIp(host) {
  const cleaned = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    cleaned === 'localhost' ||
    cleaned.endsWith('.local') ||
    cleaned === '::1' ||
    cleaned.startsWith('fe80:') ||
    cleaned.startsWith('fc') ||
    cleaned.startsWith('fd')
  ) {
    return true;
  }
  if (net.isIPv4(cleaned)) {
    const parts = cleaned.split('.').map(Number);
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
  }
  return false;
}

export function validatePublicUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') {
    throw new Error('Please provide a valid music video link.');
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid URL format. Please paste a full http:// or https:// link.');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Only http:// and https:// links are supported.');
  }
  if (isPrivateIp(parsed.hostname)) {
    throw new Error('Private or local network URLs are not allowed.');
  }
  return parsed.toString();
}
