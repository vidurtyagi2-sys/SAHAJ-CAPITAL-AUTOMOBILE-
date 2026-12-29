export function getSafeExternalUrl(
  rawUrl?: string | null,
  fallback = ''
): string {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed) return fallback;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return fallback;
  } catch {
    return fallback;
  }
}

export function getSafeGoogleMapsUrl(rawUrl?: string | null): string {
  const safe = getSafeExternalUrl(rawUrl, '');
  if (!safe) return '';
  try {
    const parsed = new URL(safe);
    const host = parsed.hostname.toLowerCase();
    const isAllowedHost =
      host === 'www.google.com' ||
      host === 'google.com' ||
      host === 'maps.google.com' ||
      host === 'maps.app.goo.gl' ||
      host === 'goo.gl';
    return parsed.protocol === 'https:' && isAllowedHost ? parsed.toString() : '';
  } catch {
    return '';
  }
}

export function getSafeImageUrl(rawUrl?: string | null): string {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed) return '';
  if (
    /^\/assets\/[A-Za-z0-9._\-/]+$/.test(trimmed) &&
    !trimmed.includes('..') &&
    !trimmed.startsWith('//')
  ) {
    return trimmed;
  }
  if (/^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

