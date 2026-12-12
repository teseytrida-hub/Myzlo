import type {
  EQBand,
  ExportSettings,
  MasterChannelState,
  TrackItem,
  VSTSlot,
} from '../types/audio';
import {buildDspProcessingGraph} from './dspEngine';
import {dbToGain, gainToDb} from './dspMath';

function encodeWavFromAudioBuffer(
  buffer: AudioBuffer,
  bitDepth: ExportSettings['bitDepth'],
  dither: ExportSettings['dither'],
  normalizeGain: number
): Blob {
  const numChannels = buffer.numberOfChannels;
  const length = buffer.length;
  const sampleRate = buffer.sampleRate;
  const bytesPerSample = bitDepth === '16' ? 2 : bitDepth === '24' ? 3 : 4;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = length * blockAlign;
  const totalSize = 44 + dataSize;

  const arrayBuffer = new ArrayBuffer(totalSize);
  const view = new DataView(arrayBuffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  // RIFF Header
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, bitDepth === '32f' ? 3 : 1, true); // 3 = IEEE Float, 1 = PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth === '32f' ? 32 : Number(bitDepth), true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const channels: Float32Array[] = [];
  for (let c = 0; c < numChannels; c++) {
    channels.push(buffer.getChannelData(c));
  }

  const prevErr = new Float32Array(numChannels);
  let offset = 44;

  for (let i = 0; i < length; i++) {
    for (let c = 0; c < numChannels; c++) {
      let sample = channels[c][i] * normalizeGain;

      if (bitDepth === '32f') {
        view.setFloat32(offset, sample, true);
        offset += 4;
      } else if (bitDepth === '24') {
        if (dither !== 'none') {
          const lsb = 1 / 8388607;
          const tpdf = (Math.random() - Math.random()) * lsb;
          sample += dither === 'noise_shaping' ? tpdf - prevErr[c] * 0.5 : tpdf;
        }
        const clamped = Math.max(-1, Math.min(1, sample));
        const intVal = Math.round(clamped * 8388607);
        if (dither === 'noise_shaping') {
          prevErr[c] = intVal / 8388607 - clamped;
        }
        view.setUint8(offset, intVal & 0xff);
        view.setUint8(offset + 1, (intVal >> 8) & 0xff);
        view.setUint8(offset + 2, (intVal >> 16) & 0xff);
        offset += 3;
      } else {
        // 16-bit PCM
        if (dither !== 'none') {
          const lsb = 1 / 32767;
          const tpdf = (Math.random() - Math.random()) * lsb;
          sample += dither === 'noise_shaping' ? tpdf - prevErr[c] * 0.5 : tpdf;
        }
        const clamped = Math.max(-1, Math.min(1, sample));
        const intVal = Math.round(clamped * 32767);
        if (dither === 'noise_shaping') {
          prevErr[c] = intVal / 32767 - clamped;
        }
        view.setInt16(offset, intVal, true);
        offset += 2;
      }
    }
  }

  return new Blob([arrayBuffer], {type: 'audio/wav'});
}

function measureBufferStats(buffer: AudioBuffer): {peakDb: number; approxLufs: number} {
  let maxPeak = 0;
  let sumSq = 0;
  let totalCount = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < data.length; i++) {
      const s = data[i];
      const abs = Math.abs(s);
      if (abs > maxPeak) maxPeak = abs;
      sumSq += s * s;
    }
    totalCount += data.length;
  }
  const meanSq = sumSq / Math.max(1, totalCount);
  const peakDb = gainToDb(maxPeak);
  const approxLufs = meanSq > 1e-10 ? -0.691 + 10 * Math.log10(meanSq) : -96;
  return {peakDb, approxLufs};
}

export interface ExportResult {
  blob: Blob;
  fileName: string;
  peakDb: number;
  lufs: number;
  durationSec: number;
}

export async function renderHighResExport(
  tracks: TrackItem[],
  activeTrackId: string,
  eqBands: EQBand[],
  vstSlots: VSTSlot[],
  master: MasterChannelState,
  settings: ExportSettings,
  onProgress: (pct: number) => void
): Promise<ExportResult> {
  onProgress(8);

  const selectedTrack =
    tracks.find((t) => t.id === activeTrackId) || tracks[0];
  if (!selectedTrack) {
    throw new Error('Нет доступного трека для экспорта');
  }

  const targetSr = settings.sampleRate;
  const rate = Math.max(0.25, master.playbackRate);

  let startSec = 0;
  let endSec = selectedTrack.duration;
  if (settings.scope === 'loop' && master.loopEnd > master.loopStart) {
    startSec = Math.max(0, master.loopStart);
    endSec = Math.min(selectedTrack.duration, master.loopEnd);
  }

  let totalDuration = (endSec - startSec) / rate;
  const tracksToRender = settings.scope === 'queue' ? tracks : [selectedTrack];
  if (settings.scope === 'queue') {
    totalDuration = tracksToRender.reduce((acc, t) => acc + t.duration / rate, 0);
  }

  const totalFrames = Math.max(1, Math.ceil((totalDuration + 0.15) * targetSr));
  const offlineCtx = new OfflineAudioContext(2, totalFrames, targetSr);

  const graph = buildDspProcessingGraph(
    offlineCtx,
    eqBands,
    vstSlots,
    master,
    false
  );
  graph.outputNode.connect(offlineCtx.destination);

  // Also execute custom JS worklet offline if any active custom_worklet slot exists
  const activeCustomSlots = vstSlots.filter(
    (s) => s.enabled && !s.bypass && s.type === 'custom_worklet' && s.customCode
  );

  let cursorTime = 0;
  for (const trk of tracksToRender) {
    const src = offlineCtx.createBufferSource();
    src.buffer = trk.buffer;
    src.playbackRate.value = rate;
    if ('preservesPitch' in src) {
      (src as AudioBufferSourceNode & {preservesPitch: boolean}).preservesPitch =
        master.preservePitch;
    }
    src.connect(graph.inputNode);

    if (settings.scope === 'loop' && tracksToRender.length === 1) {
      src.start(cursorTime, startSec, endSec - startSec);
      cursorTime += (endSec - startSec) / rate;
    } else {
      src.start(cursorTime, 0, trk.duration);
      cursorTime += trk.duration / rate;
    }
  }

  onProgress(35);
  const renderedBuffer = await offlineCtx.startRendering();
  onProgress(70);

  // Offline pass for custom JS VST code if present
  if (activeCustomSlots.length > 0) {
    const chL = renderedBuffer.getChannelData(0);
    const chR = renderedBuffer.numberOfChannels > 1 ? renderedBuffer.getChannelData(1) : chL;
    for (const slot of activeCustomSlots) {
      try {
        const fn = new Function(
          'l',
          'r',
          'sr',
          'p1',
          'p2',
          'p3',
          'p4',
          slot.customCode || 'return [l, r];'
        );
        const p1 = slot.params.p1 ?? 0.35;
        const p2 = slot.params.p2 ?? 0.5;
        const p3 = slot.params.p3 ?? 0.5;
        const p4 = slot.params.p4 ?? 0.5;
        const mix = Math.min(1, Math.max(0, slot.mix / 100));
        for (let i = 0; i < chL.length; i++) {
          const out = fn(chL[i], chR[i], targetSr, p1, p2, p3, p4);
          if (Array.isArray(out) && out.length >= 2) {
            chL[i] = chL[i] * (1 - mix) + out[0] * mix;
            chR[i] = chR[i] * (1 - mix) + out[1] * mix;
          }
        }
      } catch {
        // skip invalid user script safely
      }
    }
  }

  const rawStats = measureBufferStats(renderedBuffer);
  let normGain = 1.0;

  if (settings.normalize === 'tp_1') {
    const targetPeak = dbToGain(-1.0);
    const currentPeak = dbToGain(rawStats.peakDb);
    if (currentPeak > 1e-5) {
      normGain = targetPeak / currentPeak;
    }
  } else if (settings.normalize === 'lufs_14' || settings.normalize === 'lufs_9') {
    const targetLufs = settings.normalize === 'lufs_14' ? -14 : -9;
    const deltaDb = targetLufs - rawStats.approxLufs;
    const candidateGain = dbToGain(deltaDb);
    const projectedPeak = dbToGain(rawStats.peakDb) * candidateGain;
    // Protect against clipping above -0.5 dBTP
    const maxSafe = dbToGain(-0.5) / Math.max(1e-5, dbToGain(rawStats.peakDb));
    normGain = Math.min(candidateGain, maxSafe);
    if (projectedPeak <= 1e-6) normGain = 1.0;
  }

  onProgress(88);
  const wavBlob = encodeWavFromAudioBuffer(
    renderedBuffer,
    settings.bitDepth,
    settings.dither,
    normGain
  );
  onProgress(100);

  const safeName = (settings.fileName || selectedTrack.name || 'sonora_master')
    .replace(/[^a-zA-Zа-яА-Я0-9_\-\s]/g, '_')
    .trim();

  return {
    blob: wavBlob,
    fileName: `${safeName}_${Math.round(targetSr / 1000)}kHz_${settings.bitDepth}.wav`,
    peakDb: rawStats.peakDb + gainToDb(normGain),
    lufs: rawStats.approxLufs + gainToDb(normGain),
    durationSec: renderedBuffer.duration,
  };
}
