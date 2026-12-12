import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import type {Request, Response} from 'express';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MAX_AUDIO_BYTES = 60 * 1024 * 1024; // 60 MB ceiling per decoded stream

interface OnlineTrackResult {
  id: string;
  source: 'soundcloud' | 'hearthis' | 'audius' | 'openverse' | 'archive';
  title: string;
  artist: string;
  durationSec: number;
  isPreview: boolean;
  streamParam: string;
  artworkUrl?: string;
  formatLabel: string;
}

function isPrivateOrReservedIp(ip: string): boolean {
  const clean = ip.replace(/^::ffff:/i, '').toLowerCase();
  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(clean)) {
    if (clean === '::1' || clean === '::') return true;
    if (clean.startsWith('fc') || clean.startsWith('fd')) return true;
    if (clean.startsWith('fe8') || clean.startsWith('fe9') || clean.startsWith('fea') || clean.startsWith('feb')) {
      return true;
    }
    return false;
  }
  return true;
}

async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Некорректный формат URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Допустимы только протоколы http и https');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Внутренние и локальные адреса запрещены');
  }

  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('Частные IP-адреса запрещены');
    }
    return parsed;
  }

  const records = await dns.lookup(host, {all: true});
  if (!records.length) {
    throw new Error('Не удалось определить адрес хоста');
  }
  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error('Домен указывает на запрещённый адрес');
    }
  }
  return parsed;
}

async function safeFetchWithRedirects(
  initialUrl: string,
  maxHops = 5,
  timeoutMs = 25000
): Promise<globalThis.Response> {
  let currentUrl = initialUrl;
  for (let hop = 0; hop <= maxHops; hop++) {
    const safeUrl = await assertSafePublicUrl(currentUrl);
    const res = await fetch(safeUrl.toString(), {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent': 'SonoraLab/1.0 (AudioMasteringWorkstation)',
        Accept: 'audio/*, application/octet-stream, */*;q=0.5',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) {
        throw new Error('Пустое перенаправление от сервера');
      }
      currentUrl = new URL(location, safeUrl).toString();
      continue;
    }

    return res;
  }
  throw new Error('Слишком много перенаправлений');
}

interface SoundCloudTranscoding {
  url?: string;
  preset?: string;
  duration?: number;
  snipped?: boolean;
  format?: {
    protocol?: string;
    mime_type?: string;
  };
}

interface SoundCloudTrackRaw {
  id?: number | string;
  title?: string;
  duration?: number;
  full_duration?: number;
  policy?: string;
  streamable?: boolean;
  artwork_url?: string;
  user?: {username?: string; avatar_url?: string};
  media?: {transcodings?: SoundCloudTranscoding[]};
}

let cachedScClientId: {value: string; expiresAt: number} | null = null;
let pendingScClientIdPromise: Promise<string> | null = null;

async function verifySoundCloudClientId(clientId: string): Promise<boolean> {
  try {
    const res = await fetch(
      `https://api-v2.soundcloud.com/search/tracks?q=music&limit=1&client_id=${encodeURIComponent(clientId)}`,
      {signal: AbortSignal.timeout(4500)}
    );
    return res.ok;
  } catch {
    return false;
  }
}

async function getSoundCloudClientId(forceRefresh = false): Promise<string> {
  const envClientId = process.env.SOUNDCLOUD_CLIENT_ID?.trim();
  if (envClientId) return envClientId;

  const now = Date.now();
  if (!forceRefresh && cachedScClientId && cachedScClientId.expiresAt > now) {
    return cachedScClientId.value;
  }

  if (pendingScClientIdPromise && !forceRefresh) {
    return pendingScClientIdPromise;
  }

  pendingScClientIdPromise = (async () => {
    const pageRes = await fetch('https://soundcloud.com/discover', {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      },
      signal: AbortSignal.timeout(7000),
    });
    if (!pageRes.ok) {
      throw new Error('Не удалось подключиться к SoundCloud');
    }
    const html = await pageRes.text();
    const scripts = [
      ...html.matchAll(/src="(https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js)"/g),
    ].map((m) => m[1]);

    const seenCandidates = new Set<string>();
    for (const scriptUrl of scripts.reverse()) {
      const jsRes = await safeFetchWithRedirects(scriptUrl, 3, 7000);
      if (!jsRes.ok) continue;
      const jsText = await jsRes.text();
      const matches = [
        ...jsText.matchAll(/client_id\s*[:=]\s*["']([a-zA-Z0-9]{20,48})["']/g),
      ];
      for (const m of matches) {
        const candidate = m[1];
        if (!candidate || seenCandidates.has(candidate)) continue;
        seenCandidates.add(candidate);
        if (await verifySoundCloudClientId(candidate)) {
          cachedScClientId = {
            value: candidate,
            expiresAt: Date.now() + 3 * 60 * 60 * 1000,
          };
          return candidate;
        }
      }
    }
    throw new Error('Не удалось получить рабочий ключ SoundCloud');
  })();

  try {
    return await pendingScClientIdPromise;
  } finally {
    pendingScClientIdPromise = null;
  }
}

function pickSoundCloudTranscoding(
  transcodings: SoundCloudTranscoding[] = []
): SoundCloudTranscoding | null {
  const usable = transcodings.filter(
    (tr) =>
      tr.url &&
      !tr.snipped &&
      tr.preset !== 'abr_sq' &&
      tr.format?.mime_type !== 'audio/mpegurl'
  );
  if (!usable.length) return null;

  return (
    usable.find(
      (tr) =>
        tr.format?.protocol === 'progressive' &&
        tr.format?.mime_type?.includes('audio/mpeg')
    ) ||
    usable.find(
      (tr) =>
        tr.format?.protocol === 'hls' &&
        tr.format?.mime_type?.includes('audio/mpeg')
    ) ||
    usable.find((tr) => tr.preset === 'aac_160k') ||
    usable.find(
      (tr) =>
        tr.format?.protocol === 'hls' &&
        tr.format?.mime_type?.includes('audio/mp4')
    ) ||
    usable.find((tr) => tr.preset === 'aac_96k') ||
    usable[0]
  );
}

function mapSoundCloudTrack(t: SoundCloudTrackRaw): OnlineTrackResult | null {
  if (!t.id || !t.title) return null;
  if (t.streamable === false || t.policy === 'SNIP' || t.policy === 'BLOCK') return null;

  const durMs = Number(t.duration || 0);
  const fullMs = Number(t.full_duration || 0);
  // Only reject obvious 30-second Go+ snips where full track is much longer
  if (fullMs > 45000 && durMs > 0 && durMs <= 32000) return null;

  const chosen = pickSoundCloudTranscoding(t.media?.transcodings);
  if (!chosen) return null;

  const rawArt = t.artwork_url || t.user?.avatar_url;
  const artworkUrl = rawArt
    ? rawArt.replace('-large.', '-t300x300.')
    : undefined;

  const formatLabel = chosen.format?.mime_type?.includes('audio/mpeg')
    ? 'MP3 · Полный'
    : chosen.preset === 'aac_160k'
    ? 'AAC 160k · Полный'
    : 'Полный трек';

  return {
    id: `sc_${t.id}`,
    source: 'soundcloud',
    title: String(t.title),
    artist: String(t.user?.username || 'SoundCloud Artist'),
    durationSec: Math.round(durMs / 1000),
    isPreview: false,
    streamParam: String(t.id),
    artworkUrl,
    formatLabel,
  };
}

function isSoundCloudHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === 'soundcloud.com' ||
    host === 'www.soundcloud.com' ||
    host === 'm.soundcloud.com' ||
    host === 'on.soundcloud.com'
  );
}

async function resolveSoundCloudPageTrack(
  rawPageUrl: string
): Promise<SoundCloudTrackRaw> {
  let canonicalUrl = (await assertSafePublicUrl(rawPageUrl)).toString();
  const parsed = new URL(canonicalUrl);
  if (parsed.hostname.toLowerCase() === 'on.soundcloud.com') {
    const redirected = await safeFetchWithRedirects(canonicalUrl, 5, 8000);
    if (redirected.url) {
      const finalParsed = await assertSafePublicUrl(redirected.url);
      if (!isSoundCloudHost(finalParsed.hostname)) {
        throw new Error('Короткая ссылка ведёт не на SoundCloud');
      }
      canonicalUrl = `${finalParsed.origin}${finalParsed.pathname}`;
    }
  } else {
    canonicalUrl = `${parsed.origin}${parsed.pathname}`;
  }

  let clientId = await getSoundCloudClientId();
  const resolveApi = (cid: string) =>
    `https://api-v2.soundcloud.com/resolve?url=${encodeURIComponent(canonicalUrl)}&client_id=${encodeURIComponent(cid)}`;

  let res = await fetch(resolveApi(clientId), {signal: AbortSignal.timeout(8000)});
  if (res.status === 401 || res.status === 403) {
    clientId = await getSoundCloudClientId(true);
    res = await fetch(resolveApi(clientId), {signal: AbortSignal.timeout(8000)});
  }
  if (!res.ok) {
    throw new Error('Не удалось распознать ссылку SoundCloud');
  }
  const obj = (await res.json()) as SoundCloudTrackRaw & {kind?: string};
  if (obj.kind !== 'track' || !obj.id) {
    throw new Error('Укажите ссылку на конкретный трек SoundCloud, а не на плейлист');
  }
  return obj;
}

async function searchSoundCloud(q: string): Promise<OnlineTrackResult[]> {
  const trimmed = q.trim();
  // Support pasting a SoundCloud or on.soundcloud.com URL directly into the search bar
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (isSoundCloudHost(parsed.hostname)) {
        const track = await resolveSoundCloudPageTrack(trimmed);
        const mapped = mapSoundCloudTrack(track);
        return mapped ? [mapped] : [];
      }
    } catch {
      return [];
    }
  }

  let clientId = await getSoundCloudClientId();
  const buildTracksUrl = (cid: string) =>
    `https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(trimmed)}&limit=50&offset=0&client_id=${encodeURIComponent(cid)}`;

  let res = await fetch(buildTracksUrl(clientId), {signal: AbortSignal.timeout(7500)});
  if (res.status === 401 || res.status === 403) {
    clientId = await getSoundCloudClientId(true);
    res = await fetch(buildTracksUrl(clientId), {signal: AbortSignal.timeout(7500)});
  }

  const seenIds = new Set<string>();
  const results: OnlineTrackResult[] = [];

  if (res.ok) {
    const data = (await res.json()) as {collection?: SoundCloudTrackRaw[]};
    for (const t of data.collection || []) {
      const mapped = mapSoundCloudTrack(t);
      if (mapped && !seenIds.has(mapped.id)) {
        seenIds.add(mapped.id);
        results.push(mapped);
        if (results.length >= 36) break;
      }
    }
  }

  // Fallback to universal /search if /search/tracks found very few results
  if (results.length < 6) {
    try {
      const uniUrl = `https://api-v2.soundcloud.com/search?q=${encodeURIComponent(trimmed)}&limit=40&offset=0&client_id=${encodeURIComponent(clientId)}`;
      const uniRes = await fetch(uniUrl, {signal: AbortSignal.timeout(6500)});
      if (uniRes.ok) {
        const uniData = (await uniRes.json()) as {
          collection?: Array<SoundCloudTrackRaw & {kind?: string}>;
        };
        for (const item of uniData.collection || []) {
          if (item.kind !== 'track') continue;
          const mapped = mapSoundCloudTrack(item);
          if (mapped && !seenIds.has(mapped.id)) {
            seenIds.add(mapped.id);
            results.push(mapped);
            if (results.length >= 36) break;
          }
        }
      }
    } catch {
      // ignore fallback errors
    }
  }

  return results;
}

async function fetchStreamBufferLimited(
  targetUrl: string,
  maxBytes: number
): Promise<{payload: Buffer; contentType: string}> {
  const upstream = await safeFetchWithRedirects(targetUrl);
  if (!upstream.ok || !upstream.body) {
    throw new Error(`Удалённый сервер вернул ошибку (${upstream.status})`);
  }

  const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
  if (
    contentType.includes('text/html') ||
    contentType.includes('application/json') ||
    contentType.includes('text/plain')
  ) {
    throw new Error('Ссылка не ведёт напрямую на аудиофайл');
  }

  const contentLen = Number(upstream.headers.get('content-length') || 0);
  if (contentLen > maxBytes) {
    throw new Error('Аудиофайл превышает лимит 60 МБ');
  }

  const chunks: Buffer[] = [];
  let total = 0;
  const reader = upstream.body.getReader();
  while (true) {
    const {done, value} = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error('Аудиофайл превышает лимит 60 МБ');
      }
      chunks.push(Buffer.from(value));
    }
  }

  return {
    payload: Buffer.concat(chunks),
    contentType: contentType || 'audio/mpeg',
  };
}

async function fetchSoundCloudTrackAudio(
  trackId: string
): Promise<{payload: Buffer; contentType: string}> {
  if (!/^\d{1,15}$/.test(trackId)) {
    throw new Error('Некорректный ID трека SoundCloud');
  }

  let clientId = await getSoundCloudClientId();
  const buildTrackUrl = (cid: string) =>
    `https://api-v2.soundcloud.com/tracks/${encodeURIComponent(trackId)}?client_id=${encodeURIComponent(cid)}`;

  let trackRes = await fetch(buildTrackUrl(clientId), {
    signal: AbortSignal.timeout(7500),
  });
  if (trackRes.status === 401 || trackRes.status === 403) {
    clientId = await getSoundCloudClientId(true);
    trackRes = await fetch(buildTrackUrl(clientId), {
      signal: AbortSignal.timeout(7500),
    });
  }
  if (!trackRes.ok) {
    throw new Error(`Не удалось получить данные трека SoundCloud (${trackRes.status})`);
  }

  const track = (await trackRes.json()) as SoundCloudTrackRaw;
  if (track.policy === 'SNIP') {
    throw new Error('Этот трек на SoundCloud доступен только в 30-сек Go+ превью');
  }

  const chosen = pickSoundCloudTranscoding(track.media?.transcodings);
  if (!chosen?.url) {
    throw new Error('Для этого трека не найден полный аудиопоток');
  }

  const sep = chosen.url.includes('?') ? '&' : '?';
  const transRes = await safeFetchWithRedirects(
    `${chosen.url}${sep}client_id=${encodeURIComponent(clientId)}`,
    3,
    8000
  );
  if (!transRes.ok) {
    throw new Error(`SoundCloud не выдал ссылку на поток (${transRes.status})`);
  }
  const transData = (await transRes.json()) as {url?: string};
  if (!transData.url) {
    throw new Error('Пустая ссылка на аудиопоток SoundCloud');
  }

  if (chosen.format?.protocol === 'progressive') {
    return fetchStreamBufferLimited(transData.url, MAX_AUDIO_BYTES);
  }

  // HLS playlist assembly (supports fMP4 AAC with EXT-X-MAP as well as MP3/Opus segments)
  const playlistRes = await safeFetchWithRedirects(transData.url, 4, 10000);
  if (!playlistRes.ok) {
    throw new Error(`Не удалось загрузить HLS-плейлист SoundCloud (${playlistRes.status})`);
  }
  const m3u8 = await playlistRes.text();
  const basePlaylistUrl = playlistRes.url || transData.url;

  const segmentUrls: string[] = [];
  const mapMatch = m3u8.match(/#EXT-X-MAP:URI="([^"]+)"/);
  if (mapMatch?.[1]) {
    segmentUrls.push(new URL(mapMatch[1], basePlaylistUrl).toString());
  }

  for (const rawLine of m3u8.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    segmentUrls.push(new URL(line, basePlaylistUrl).toString());
  }

  if (!segmentUrls.length) {
    throw new Error('В плейлисте SoundCloud нет аудиосегментов');
  }
  if (segmentUrls.length > 260) {
    throw new Error('Трек слишком длинный для декодирования в памяти браузера');
  }

  const segmentBuffers: Buffer[] = new Array(segmentUrls.length);
  let totalBytes = 0;
  const BATCH_SIZE = 6;

  for (let i = 0; i < segmentUrls.length; i += BATCH_SIZE) {
    const slice = segmentUrls.slice(i, i + BATCH_SIZE);
    const batchResults = await Promise.all(
      slice.map(async (segUrl, offset) => {
        const segRes = await safeFetchWithRedirects(segUrl, 3, 15000);
        if (!segRes.ok) {
          throw new Error(`Ошибка загрузки сегмента SoundCloud (${segRes.status})`);
        }
        const ab = await segRes.arrayBuffer();
        const buf = Buffer.from(ab);
        return {idx: i + offset, buf};
      })
    );

    for (const item of batchResults) {
      totalBytes += item.buf.byteLength;
      if (totalBytes > MAX_AUDIO_BYTES) {
        throw new Error('Аудиофайл превышает лимит 60 МБ');
      }
      segmentBuffers[item.idx] = item.buf;
    }
  }

  const mime = chosen.format?.mime_type || '';
  const resolvedType = mime.includes('audio/mp4')
    ? 'audio/mp4'
    : mime.includes('audio/ogg')
    ? 'audio/ogg'
    : 'audio/mpeg';

  return {
    payload: Buffer.concat(segmentBuffers),
    contentType: resolvedType,
  };
}

async function resolveSoundCloudPageToId(pageUrl: string): Promise<string> {
  const obj = await resolveSoundCloudPageTrack(pageUrl);
  return String(obj.id);
}

async function searchAudius(q: string): Promise<OnlineTrackResult[]> {
  const url = `https://api.audius.co/v1/tracks/search?query=${encodeURIComponent(q)}&app_name=SonoraLab`;
  const res = await fetch(url, {signal: AbortSignal.timeout(6500)});
  if (!res.ok) return [];
  const data = (await res.json()) as {
    data?: Array<{
      id?: string;
      title?: string;
      duration?: number;
      is_streamable?: boolean;
      artwork?: {'150x150'?: string; '480x480'?: string};
      user?: {name?: string};
    }>;
  };
  return (data.data || [])
    .filter((t) => t.id && t.title && t.is_streamable !== false)
    .slice(0, 12)
    .map((t) => ({
      id: `audius_${t.id}`,
      source: 'audius' as const,
      title: String(t.title),
      artist: String(t.user?.name || 'Audius Artist'),
      durationSec: Number(t.duration || 0),
      isPreview: false,
      streamParam: String(t.id),
      artworkUrl: t.artwork?.['150x150'] || t.artwork?.['480x480'],
      formatLabel: 'Полный трек',
    }));
}

async function searchHearthis(q: string): Promise<OnlineTrackResult[]> {
  const url = `https://api-v2.hearthis.at/search/?t=${encodeURIComponent(q)}&page=1&count=16`;
  const res = await fetch(url, {signal: AbortSignal.timeout(7000)});
  if (!res.ok) return [];
  const data = (await res.json()) as Array<{
    id?: string;
    title?: string;
    duration?: string | number;
    stream_url?: string;
    stream_quality?: string;
    artwork_url?: string;
    thumb?: string;
    user?: {username?: string};
  }>;
  if (!Array.isArray(data)) return [];
  return data
    .filter((t) => t.id && t.title && t.stream_url)
    .map((t) => ({
      id: `hearthis_${t.id}`,
      source: 'hearthis' as const,
      title: String(t.title),
      artist: String(t.user?.username || 'Hearthis Artist'),
      durationSec: Number(t.duration || 0),
      isPreview: false,
      streamParam: String(t.stream_url),
      artworkUrl: t.thumb || t.artwork_url,
      formatLabel: t.stream_quality ? `MP3 ${t.stream_quality} kbps` : 'MP3 Полный',
    }));
}

async function searchOpenverse(q: string): Promise<OnlineTrackResult[]> {
  const url = `https://api.openverse.org/v1/audio/?q=${encodeURIComponent(q)}&page_size=14`;
  const res = await fetch(url, {signal: AbortSignal.timeout(7000)});
  if (!res.ok) return [];
  const data = (await res.json()) as {
    results?: Array<{
      id?: string;
      title?: string;
      url?: string;
      creator?: string;
      duration?: number;
      thumbnail?: string;
      source?: string;
    }>;
  };
  return (data.results || [])
    .filter((t) => t.url && t.title)
    .map((t) => ({
      id: `openverse_${t.id || Math.random().toString(36).slice(2)}`,
      source: 'openverse' as const,
      title: String(t.title),
      artist: String(t.creator || 'Openverse Audio'),
      durationSec: t.duration ? Math.round(Number(t.duration) / 1000) : 0,
      isPreview: false,
      streamParam: String(t.url),
      artworkUrl: t.thumbnail,
      formatLabel: t.source === 'jamendo' ? 'Jamendo · Полный' : 'Открытый · Полный',
    }));
}

async function searchArchive(q: string): Promise<OnlineTrackResult[]> {
  const cleanQ = q.replace(/[()[\]{}"']/g, ' ').trim();
  if (!cleanQ) return [];
  const url = `https://archive.org/advancedsearch.php?q=mediatype:audio+AND+(${encodeURIComponent(cleanQ)})&fl[]=identifier,title,creator&rows=10&output=json`;
  const res = await fetch(url, {signal: AbortSignal.timeout(6500)});
  if (!res.ok) return [];
  const data = (await res.json()) as {
    response?: {
      docs?: Array<{
        identifier?: string;
        title?: string | string[];
        creator?: string | string[];
      }>;
    };
  };
  return (data.response?.docs || [])
    .filter((d) => d.identifier && d.title)
    .map((d) => ({
      id: `archive_${d.identifier}`,
      source: 'archive' as const,
      title: Array.isArray(d.title) ? String(d.title[0]) : String(d.title),
      artist: Array.isArray(d.creator)
        ? String(d.creator[0] || 'Internet Archive')
        : String(d.creator || 'Internet Archive'),
      durationSec: 0,
      isPreview: false,
      streamParam: String(d.identifier),
      formatLabel: 'Полный трек · Архив',
    }));
}

async function resolveArchiveAudioUrl(identifier: string): Promise<string> {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$/.test(identifier)) {
    throw new Error('Некорректный идентификатор Archive.org');
  }
  const metaRes = await fetch(
    `https://archive.org/metadata/${encodeURIComponent(identifier)}`,
    {signal: AbortSignal.timeout(8000)}
  );
  if (!metaRes.ok) {
    throw new Error('Запись не найдена в Archive.org');
  }
  const meta = (await metaRes.json()) as {
    files?: Array<{name?: string; format?: string; size?: string}>;
  };
  const files = meta.files || [];
  const candidates = files
    .filter((f) => {
      if (!f.name) return false;
      const lower = f.name.toLowerCase();
      const size = Number(f.size || 0);
      const isAudio =
        lower.endsWith('.mp3') ||
        lower.endsWith('.ogg') ||
        lower.endsWith('.m4a') ||
        lower.endsWith('.wav') ||
        lower.endsWith('.flac');
      return isAudio && (size === 0 || size <= MAX_AUDIO_BYTES);
    })
    .sort((a, b) => {
      const score = (name: string) => {
        const l = name.toLowerCase();
        if (l.endsWith('.mp3')) return 0;
        if (l.endsWith('.m4a')) return 1;
        if (l.endsWith('.ogg')) return 2;
        if (l.endsWith('.wav')) return 3;
        return 4;
      };
      return score(a.name || '') - score(b.name || '');
    });

  const chosen = candidates[0];
  if (!chosen?.name) {
    throw new Error('В этой записи не найдено подходящего аудиофайла');
  }

  const encodedPath = chosen.name
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `https://archive.org/download/${encodeURIComponent(identifier)}/${encodedPath}`;
}

async function createApp() {
  const app = express();
  app.disable('x-powered-by');

  app.get('/api/tracks/search', async (req: Request, res: Response) => {
    const rawQ = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const source = typeof req.query.source === 'string' ? req.query.source : 'all';

    if (rawQ.length < 1 || rawQ.length > 120) {
      res.status(400).json({error: 'Введите запрос длиной от 1 до 120 символов'});
      return;
    }

    const tasks: Array<Promise<OnlineTrackResult[]>> = [];
    if (source === 'all' || source === 'soundcloud') tasks.push(searchSoundCloud(rawQ));
    if (source === 'all' || source === 'hearthis') tasks.push(searchHearthis(rawQ));
    if (source === 'all' || source === 'audius') tasks.push(searchAudius(rawQ));
    if (source === 'all' || source === 'openverse') tasks.push(searchOpenverse(rawQ));
    if (source === 'all' || source === 'archive') tasks.push(searchArchive(rawQ));

    const settled = await Promise.allSettled(tasks);
    const lists = settled.map((s) => (s.status === 'fulfilled' ? s.value : []));

    let results: OnlineTrackResult[] = [];
    if (source === 'all') {
      // Give SoundCloud higher weight (2 per cycle) since it holds the broadest catalog
      const scList = lists[0] || [];
      const otherLists = lists.slice(1);
      const maxRounds = Math.max(
        Math.ceil(scList.length / 2),
        ...otherLists.map((l) => l.length)
      );
      for (let i = 0; i < maxRounds; i++) {
        if (scList[i * 2]) results.push(scList[i * 2]);
        if (scList[i * 2 + 1]) results.push(scList[i * 2 + 1]);
        for (const list of otherLists) {
          if (list[i]) results.push(list[i]);
        }
      }
    } else {
      results = lists.flat();
    }

    res.json({results: results.slice(0, 60)});
  });

  app.get('/api/tracks/stream', async (req: Request, res: Response) => {
    const source = typeof req.query.source === 'string' ? req.query.source : 'url';
    const id = typeof req.query.id === 'string' ? req.query.id.trim() : '';
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';

    try {
      if (source === 'soundcloud') {
        const {payload, contentType} = await fetchSoundCloudTrackAudio(id);
        res.setHeader('Content-Type', contentType);
        res.setHeader('Content-Length', String(payload.byteLength));
        res.setHeader('Cache-Control', 'private, max-age=300');
        res.send(payload);
        return;
      }

      let targetUrl = '';
      if (source === 'audius') {
        if (!/^[A-Za-z0-9_-]{1,32}$/.test(id)) {
          res.status(400).json({error: 'Некорректный ID трека Audius'});
          return;
        }
        targetUrl = `https://api.audius.co/v1/tracks/${encodeURIComponent(id)}/stream?app_name=SonoraLab`;
      } else if (source === 'archive') {
        targetUrl = await resolveArchiveAudioUrl(id);
      } else {
        if (!rawUrl) {
          res.status(400).json({error: 'Не указан URL аудио'});
          return;
        }
        const safeParsed = await assertSafePublicUrl(rawUrl);
        if (isSoundCloudHost(safeParsed.hostname)) {
          const resolvedTrackId = await resolveSoundCloudPageToId(safeParsed.toString());
          const {payload, contentType} = await fetchSoundCloudTrackAudio(resolvedTrackId);
          res.setHeader('Content-Type', contentType);
          res.setHeader('Content-Length', String(payload.byteLength));
          res.setHeader('Cache-Control', 'private, max-age=300');
          res.send(payload);
          return;
        }
        targetUrl = safeParsed.toString();
      }

      const {payload, contentType} = await fetchStreamBufferLimited(targetUrl, MAX_AUDIO_BYTES);
      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Length', String(payload.byteLength));
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.send(payload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Ошибка загрузки аудиопотока';
      res.status(400).json({error: msg});
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Sonora Lab server listening on http://0.0.0.0:${PORT}`);
  });
}

createApp();
