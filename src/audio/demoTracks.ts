import type {OnlineTrackResult, OnlineTrackSource, TrackItem} from '../types/audio';

export function extractWaveformPeaks(buffer: AudioBuffer, bucketCount = 1024): Float32Array {
  const peaks = new Float32Array(bucketCount * 2);
  const length = buffer.length;
  const channels = buffer.numberOfChannels;
  const step = Math.max(1, Math.floor(length / bucketCount));

  const chData: Float32Array[] = [];
  for (let c = 0; c < channels; c++) {
    chData.push(buffer.getChannelData(c));
  }

  for (let i = 0; i < bucketCount; i++) {
    const start = Math.min(length - 1, Math.floor((i / bucketCount) * length));
    const end = Math.min(length, start + step);
    let min = 1;
    let max = -1;
    const stride = Math.max(1, Math.floor((end - start) / 64));

    for (let s = start; s < end; s += stride) {
      let sample = 0;
      for (let c = 0; c < channels; c++) {
        sample += chData[c][s];
      }
      sample /= channels;
      if (sample < min) min = sample;
      if (sample > max) max = sample;
    }

    if (min > max) {
      min = 0;
      max = 0;
    }
    peaks[i * 2] = min;
    peaks[i * 2 + 1] = max;
  }

  return peaks;
}

export async function decodeAudioFile(
  ctx: BaseAudioContext,
  file: File
): Promise<TrackItem> {
  const arrayBuffer = await file.arrayBuffer();
  const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
  const peaks = extractWaveformPeaks(audioBuffer, 1024);

  const ext = file.name.split('.').pop()?.toUpperCase() || 'AUDIO';
  return {
    id: `trk_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name: file.name.replace(/\.[^/.]+$/, ''),
    artist: 'Пользовательский файл',
    duration: audioBuffer.duration,
    sampleRate: audioBuffer.sampleRate,
    channels: audioBuffer.numberOfChannels,
    bitDepthLabel: ext,
    source: 'file',
    fileSize: file.size,
    buffer: audioBuffer,
    peaks,
  };
}

function isValidHttpUrl(raw?: string): boolean {
  if (!raw) return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

async function searchAudiusDirect(q: string): Promise<OnlineTrackResult[]> {
  const url = `https://api.audius.co/v1/tracks/search?query=${encodeURIComponent(q)}&app_name=SonoraLab`;
  const res = await fetch(url, {signal: AbortSignal.timeout(7000)});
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

async function searchHearthisDirect(q: string): Promise<OnlineTrackResult[]> {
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
    .filter((t) => t.id && t.title && isValidHttpUrl(t.stream_url))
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

async function searchOpenverseDirect(q: string): Promise<OnlineTrackResult[]> {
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
    .filter((t) => isValidHttpUrl(t.url) && t.title)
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

async function searchArchiveDirect(q: string): Promise<OnlineTrackResult[]> {
  const cleanQ = q.replace(/[()[\]{}"']/g, ' ').trim();
  if (!cleanQ) return [];
  const url = `https://archive.org/advancedsearch.php?q=mediatype:audio+AND+(${encodeURIComponent(cleanQ)})&fl[]=identifier,title,creator&rows=10&output=json`;
  const res = await fetch(url, {signal: AbortSignal.timeout(7000)});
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

async function searchOnlineDirectFallback(
  query: string,
  source: 'all' | OnlineTrackSource
): Promise<OnlineTrackResult[]> {
  const tasks: Array<Promise<OnlineTrackResult[]>> = [];
  if (source === 'all' || source === 'hearthis') tasks.push(searchHearthisDirect(query));
  if (source === 'all' || source === 'audius') tasks.push(searchAudiusDirect(query));
  if (source === 'all' || source === 'openverse') tasks.push(searchOpenverseDirect(query));
  if (source === 'all' || source === 'archive') tasks.push(searchArchiveDirect(query));

  const settled = await Promise.allSettled(tasks);
  const lists = settled.map((s) => (s.status === 'fulfilled' ? s.value : []));

  if (source === 'all') {
    const interleaved: OnlineTrackResult[] = [];
    const maxLen = Math.max(0, ...lists.map((l) => l.length));
    for (let i = 0; i < maxLen; i++) {
      for (const list of lists) {
        if (list[i]) interleaved.push(list[i]);
      }
    }
    return interleaved.slice(0, 40);
  }
  return lists.flat().slice(0, 40);
}

export async function searchOnlineTracks(
  query: string,
  source: 'all' | OnlineTrackSource = 'all'
): Promise<OnlineTrackResult[]> {
  try {
    const res = await fetch(
      `/api/tracks/search?q=${encodeURIComponent(query)}&source=${encodeURIComponent(source)}`,
      {signal: AbortSignal.timeout(9500)}
    );
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (res.ok && ct.includes('application/json')) {
      const data = (await res.json()) as {results?: OnlineTrackResult[]};
      if (Array.isArray(data.results)) {
        return data.results;
      }
    }
  } catch {
    // Backend unavailable (e.g. static hosting on Netlify) — fall back to direct CORS APIs
  }

  if (source === 'soundcloud') {
    throw new Error(
      'SoundCloud блокирует прямые запросы из браузера (CORS) на статическом хостинге (Netlify). Выберите «Все полные каталоги» / Hearthis.at / Audius или запустите проект с Node-сервером.'
    );
  }

  return searchOnlineDirectFallback(query, source);
}

async function resolveDirectAudioUrl(item: OnlineTrackResult): Promise<string> {
  if (item.source === 'audius') {
    return `https://api.audius.co/v1/tracks/${encodeURIComponent(item.streamParam)}/stream?app_name=SonoraLab`;
  }
  if (item.source === 'archive') {
    const metaRes = await fetch(
      `https://archive.org/metadata/${encodeURIComponent(item.streamParam)}`,
      {signal: AbortSignal.timeout(8000)}
    );
    if (!metaRes.ok) {
      throw new Error('Запись не найдена в Archive.org');
    }
    const meta = (await metaRes.json()) as {
      files?: Array<{name?: string; size?: string}>;
    };
    const candidates = (meta.files || [])
      .filter((f) => {
        if (!f.name) return false;
        const lower = f.name.toLowerCase();
        const size = Number(f.size || 0);
        const isAudio =
          lower.endsWith('.mp3') ||
          lower.endsWith('.m4a') ||
          lower.endsWith('.ogg') ||
          lower.endsWith('.wav') ||
          lower.endsWith('.flac');
        return isAudio && (size === 0 || size <= 60 * 1024 * 1024);
      })
      .sort((a, b) => {
        const rank = (n: string) =>
          n.toLowerCase().endsWith('.mp3')
            ? 0
            : n.toLowerCase().endsWith('.m4a')
            ? 1
            : n.toLowerCase().endsWith('.ogg')
            ? 2
            : 3;
        return rank(a.name || '') - rank(b.name || '');
      });
    const chosen = candidates[0];
    if (!chosen?.name) {
      throw new Error('В записи не найден подходящий аудиофайл');
    }
    const encodedPath = chosen.name
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    return `https://archive.org/download/${encodeURIComponent(item.streamParam)}/${encodedPath}`;
  }
  if (!isValidHttpUrl(item.streamParam)) {
    throw new Error('Некорректный адрес аудиофайла');
  }
  return item.streamParam;
}

export async function decodeOnlineTrack(
  ctx: BaseAudioContext,
  item: OnlineTrackResult
): Promise<TrackItem> {
  let arrayBuffer: ArrayBuffer | null = null;

  // 1. Try server proxy if backend exists and actually returns audio (not SPA HTML)
  let serverError: string | null = null;
  try {
    const params = new URLSearchParams({source: item.source});
    if (
      item.source === 'soundcloud' ||
      item.source === 'audius' ||
      item.source === 'archive'
    ) {
      params.set('id', item.streamParam);
    } else {
      params.set('url', item.streamParam);
    }
    const res = await fetch(`/api/tracks/stream?${params.toString()}`, {
      signal: AbortSignal.timeout(45000),
    });
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (res.ok && !ct.includes('text/html') && !ct.includes('application/json')) {
      arrayBuffer = await res.arrayBuffer();
    } else if (!res.ok && ct.includes('application/json')) {
      const errJson = (await res.json()) as {error?: string};
      if (errJson?.error) serverError = errJson.error;
    }
  } catch {
    // Fall back to direct browser fetch
  }

  if (serverError) {
    throw new Error(serverError);
  }

  if (!arrayBuffer && item.source === 'soundcloud') {
    throw new Error(
      'SoundCloud требует серверный прокси (на статическом хостинге используйте Hearthis.at, Audius или Openverse).'
    );
  }

  // 2. Direct browser CORS fetch (used on Netlify / static hosts)
  if (!arrayBuffer) {
    const directUrl = await resolveDirectAudioUrl(item);
    let directRes: Response;
    try {
      directRes = await fetch(directUrl, {signal: AbortSignal.timeout(25000)});
    } catch {
      throw new Error(
        'Сайт-источник запрещает прямое скачивание из браузера (CORS). Используйте поиск по каталогам или загрузите файл с ПК.'
      );
    }
    if (!directRes.ok) {
      throw new Error(`Не удалось скачать аудиофайл (${directRes.status})`);
    }
    const ct = (directRes.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('text/html') || ct.includes('application/json')) {
      throw new Error('Ссылка ведёт на веб-страницу, а не на аудиофайл');
    }
    arrayBuffer = await directRes.arrayBuffer();
  }

  const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
  const peaks = extractWaveformPeaks(audioBuffer, 1024);

  return {
    id: `trk_online_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name: item.title,
    artist: item.artist,
    duration: audioBuffer.duration,
    sampleRate: audioBuffer.sampleRate,
    channels: audioBuffer.numberOfChannels,
    bitDepthLabel: item.isPreview ? 'NET 30S' : 'NET FULL',
    source: 'online',
    fileSize: arrayBuffer.byteLength,
    buffer: audioBuffer,
    peaks,
  };
}

export function generateDemoTracks(ctx: BaseAudioContext): TrackItem[] {
  const sr = ctx.sampleRate;

  // 1. Musical Electronic Groove (120 BPM, Sub-bass, Chord Plucks, Stereo Hats)
  const len1 = Math.floor(sr * 24);
  const buf1 = ctx.createBuffer(2, len1, sr);
  const L1 = buf1.getChannelData(0);
  const R1 = buf1.getChannelData(1);

  const bassNotes = [55, 55, 65.41, 73.42, 55, 55, 82.41, 49]; // A1, C2, D2, E2, G1
  const chordRoots = [220, 261.63, 293.66, 196];
  const beatDur = 0.5; // 120 BPM

  for (let i = 0; i < len1; i++) {
    const t = i / sr;
    const beat = Math.floor(t / beatDur);
    const beatFrac = (t % beatDur) / beatDur;

    // Kick drum on every quarter note
    const kickEnv = Math.exp(-beatFrac * 14);
    const kickFreq = 48 + 140 * Math.exp(-beatFrac * 28);
    const kick = Math.sin(2 * Math.PI * kickFreq * (beatFrac * beatDur)) * kickEnv * 0.52;

    // Sub & harmonic bass on 16th-note pulse
    const sixteenth = Math.floor(t / (beatDur / 4));
    const sFrac = (t % (beatDur / 4)) / (beatDur / 4);
    const bFreq = bassNotes[Math.floor(sixteenth / 4) % bassNotes.length];
    const sidechain = Math.min(1, beatFrac * 3.5);
    const bassEnv = Math.exp(-sFrac * 4.5) * sidechain;
    const bassWave =
      (Math.sin(2 * Math.PI * bFreq * t) * 0.7 +
        Math.sin(4 * Math.PI * bFreq * t) * 0.25 +
        Math.sin(6 * Math.PI * bFreq * t) * 0.1) *
      bassEnv *
      0.34;

    // Stereo poly-chord pad + pluck
    const cRoot = chordRoots[Math.floor(beat / 4) % chordRoots.length];
    const arpPhase = (t % (beatDur / 2)) / (beatDur / 2);
    const arpEnv = Math.exp(-arpPhase * 6.5);
    const fifth = cRoot * 1.498;
    const minor7 = cRoot * 1.7818;
    const pluckL =
      (Math.sin(2 * Math.PI * cRoot * t) +
        0.6 * Math.sin(2 * Math.PI * fifth * t + 0.4) +
        0.4 * Math.sin(2 * Math.PI * minor7 * 2 * t)) *
      arpEnv *
      0.14;
    const pluckR =
      (Math.sin(2 * Math.PI * cRoot * 1.003 * t + 0.5) +
        0.6 * Math.sin(2 * Math.PI * fifth * 0.997 * t + 1.1) +
        0.4 * Math.sin(2 * Math.PI * minor7 * 2 * t + 0.9)) *
      arpEnv *
      0.14;

    // Crisp offbeat hi-hat
    const hatFrac = ((t + beatDur * 0.5) % beatDur) / beatDur;
    const hatEnv = hatFrac < 0.25 ? Math.exp(-hatFrac * 42) : 0;
    const noise = Math.sin(i * 12.9898) * 43758.5453;
    const white = (noise - Math.floor(noise)) * 2 - 1;
    const hat = white * hatEnv * 0.11;

    L1[i] = Math.tanh((kick + bassWave + pluckL + hat * 0.85) * 0.92);
    R1[i] = Math.tanh((kick + bassWave + pluckR + hat * 1.1) * 0.92);
  }

  // 2. Warm Ambient Stereo Pad & Acoustic Harmonics
  const len2 = Math.floor(sr * 20);
  const buf2 = ctx.createBuffer(2, len2, sr);
  const L2 = buf2.getChannelData(0);
  const R2 = buf2.getChannelData(1);

  for (let i = 0; i < len2; i++) {
    const t = i / sr;
    const swell = 0.5 + 0.5 * Math.sin(2 * Math.PI * 0.125 * t - Math.PI / 2);
    const f1 = 130.81; // C3
    const f2 = 196.0; // G3
    const f3 = 246.94; // B3
    const f4 = 329.63; // E4
    const shimmer = 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(2 * Math.PI * 0.25 * t));

    const lSample =
      Math.sin(2 * Math.PI * f1 * t) * 0.28 +
      Math.sin(2 * Math.PI * f2 * 0.998 * t + 0.3) * 0.2 +
      Math.sin(2 * Math.PI * f3 * 1.002 * t + 1.2) * 0.15 * swell +
      Math.sin(2 * Math.PI * f4 * t + Math.sin(t * 2.1) * 0.5) * 0.1 * shimmer;

    const rSample =
      Math.sin(2 * Math.PI * f1 * 1.001 * t + 0.4) * 0.28 +
      Math.sin(2 * Math.PI * f2 * 1.002 * t + 1.1) * 0.2 +
      Math.sin(2 * Math.PI * f3 * 0.997 * t + 0.5) * 0.15 * swell +
      Math.sin(2 * Math.PI * f4 * 1.003 * t + Math.cos(t * 1.9) * 0.5) * 0.1 * shimmer;

    const fade = Math.min(1, t / 0.6) * Math.min(1, (20 - t) / 0.8);
    L2[i] = lSample * fade * 0.72;
    R2[i] = rSample * fade * 0.72;
  }

  // 3. Calibration Sweep (20Hz -> 20kHz Log Sweep + Pink Noise Burst)
  const len3 = Math.floor(sr * 16);
  const buf3 = ctx.createBuffer(2, len3, sr);
  const L3 = buf3.getChannelData(0);
  const R3 = buf3.getChannelData(1);

  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  let phaseSweep = 0;

  for (let i = 0; i < len3; i++) {
    const t = i / sr;
    if (t < 10) {
      // Log sweep 22 Hz -> 18000 Hz
      const norm = t / 10;
      const freq = 22 * Math.pow(18000 / 22, norm);
      phaseSweep += (2 * Math.PI * freq) / sr;
      const env = Math.min(1, t / 0.08) * Math.min(1, (10 - t) / 0.1);
      const val = Math.sin(phaseSweep) * 0.48 * env;
      L3[i] = val;
      R3[i] = val * (0.85 + 0.15 * Math.cos(norm * Math.PI * 6));
    } else {
      // Calibrated Stereo Pink Noise for RTA / EQ verification
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.08;
      b6 = white * 0.115926;
      const env = Math.min(1, (t - 10) / 0.15) * Math.min(1, (16 - t) / 0.2);
      L3[i] = pink * env;
      R3[i] = (pink * 0.82 + white * 0.04) * env;
    }
  }

  return [
    {
      id: 'demo_groove',
      name: 'Studio Pulse 120 BPM (Бас и ударные)',
      artist: 'Встроенный эталон',
      duration: buf1.duration,
      sampleRate: buf1.sampleRate,
      channels: 2,
      bitDepthLabel: '32F SYNTH',
      source: 'demo',
      buffer: buf1,
      peaks: extractWaveformPeaks(buf1, 1024),
    },
    {
      id: 'demo_ambient',
      name: 'Warm Harmonic Pad (Стерео гармоники)',
      artist: 'Встроенный эталон',
      duration: buf2.duration,
      sampleRate: buf2.sampleRate,
      channels: 2,
      bitDepthLabel: '32F SYNTH',
      source: 'demo',
      buffer: buf2,
      peaks: extractWaveformPeaks(buf2, 1024),
    },
    {
      id: 'demo_calib',
      name: '20 Hz–18 kHz Sweep + Pink Noise (Калибровка)',
      artist: 'Тестовый генератор',
      duration: buf3.duration,
      sampleRate: buf3.sampleRate,
      channels: 2,
      bitDepthLabel: '32F TEST',
      source: 'demo',
      buffer: buf3,
      peaks: extractWaveformPeaks(buf3, 1024),
    },
  ];
}
