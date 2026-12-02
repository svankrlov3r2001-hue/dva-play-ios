/**
 * Shared trailer resolution helper for Hero3DCarousel and PreviewSheetModal.
 *
 * Checks HLS trailer availability first via `/check_file_trailer`, skips fallback
 * episode probing for unavailable (`upcoming`/`stopped`) movies, and verifies any
 * fallback `?code=...` progressive MP4 URL with a `HEAD` request before passing it
 * to AVPlayer so broken URLs never emit HTTP 404 CoreMedia warnings.
 */

export interface PlayableTrailer {
  uri: string;
  contentType: 'hls' | 'progressive';
}

export interface ResolveTrailerOptions {
  titleDot?: string | null;
  isTvSeries?: number | boolean | null;
  serverEpisodeStatus?: string | null;
  hlsUrl?: string | null;
  streamUrl?: string | null;
  fallbackUrl?: string | null;
  signal?: AbortSignal;
  timeoutMs?: number;
}

const TRAILER_CHECK_URL = 'https://dangvietanh.io.vn/check_file_trailer';

async function fetchWithTimeoutAndSignal(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  outerSignal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  const onOuterAbort = () => controller.abort();
  if (outerSignal) {
    if (outerSignal.aborted) {
      controller.abort();
    } else {
      outerSignal.addEventListener('abort', onOuterAbort, { once: true });
    }
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    if (outerSignal) {
      outerSignal.removeEventListener('abort', onOuterAbort);
    }
  }
}

export async function resolvePlayableTrailer(
  opts: ResolveTrailerOptions
): Promise<PlayableTrailer | null> {
  const {
    titleDot,
    isTvSeries,
    serverEpisodeStatus,
    hlsUrl,
    streamUrl,
    fallbackUrl,
    signal,
    timeoutMs = 3500,
  } = opts;

  if (signal?.aborted) return null;

  const cleanDot = String(titleDot || '').trim();
  if (cleanDot) {
    try {
      const chk = await fetchWithTimeoutAndSignal(
        TRAILER_CHECK_URL,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
          body: `name_movies=${encodeURIComponent(cleanDot)}`,
        },
        timeoutMs,
        signal
      );
      if (chk.ok) {
        const json: any = await chk.json().catch(() => null);
        if (json && (json.status === 'success' || json.exists || json.status === 'ok')) {
          const safeDot = encodeURIComponent(cleanDot);
          const resolvedHls =
            String(hlsUrl || '').trim() ||
            String(streamUrl || '').trim() ||
            `https://dangvietanh.io.vn/trailer/${safeDot}/${safeDot}.m3u8`;
          return { uri: resolvedHls, contentType: 'hls' };
        }
      }
    } catch {
      if (signal?.aborted) return null;
    }
  }

  if (signal?.aborted) return null;

  const cleanStatus = String(serverEpisodeStatus || '').trim().toLowerCase();
  if (cleanStatus === 'upcoming' || cleanStatus === 'stopped') {
    return null;
  }

  let candidateFallback = String(fallbackUrl || '').trim();
  if (!candidateFallback) return null;

  // Guard against double-encoded or partially unencoded worker filenames
  const workerMatch = candidateFallback.match(/^(https:\/\/dangvietanh2?\.svankrlov3r2001\.workers\.dev\/0:\/movie\/[BL]\/)(.+)$/i);
  if (workerMatch) {
    let rawFile = workerMatch[2];
    for (let pass = 0; pass < 2; pass++) {
      try {
        const decoded = decodeURIComponent(rawFile);
        if (decoded === rawFile) break;
        rawFile = decoded;
        if (!rawFile.includes('%')) break;
      } catch {
        break;
      }
    }
    const cleanFile = typeof rawFile.normalize === 'function' ? rawFile.normalize('NFC') : rawFile;
    candidateFallback = `${workerMatch[1]}${encodeURIComponent(cleanFile)}`;
  }

  try {
    const headRes = await fetchWithTimeoutAndSignal(
      candidateFallback,
      { method: 'HEAD' },
      Math.min(timeoutMs, 4000),
      signal
    );
    if (headRes.ok || headRes.status === 206) {
      return { uri: candidateFallback, contentType: 'progressive' };
    }
  } catch {
    // 404, timeout, aborted, or network failure: fall back to static backdrop cleanly.
  }

  return null;
}
