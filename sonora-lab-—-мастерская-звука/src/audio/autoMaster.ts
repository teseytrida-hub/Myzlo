import {clamp, gainToDb} from './dspMath';
import {createDefaultEQBands, createVSTSlot} from './vstPresets';
import type {EQBand, VSTSlot} from '../types/audio';

export interface AutoMasterResult {
  eqBands: EQBand[];
  vstSlots: VSTSlot[];
  summary: string;
  bpm: number;
}

/**
 * Estimates track tempo (BPM) via onset-flux autocorrelation across 70-175 BPM.
 * Returns 0 if the audio lacks rhythmic transients (e.g. ambient pad or sweep).
 */
export function estimateTrackBpm(buffer: AudioBuffer): number {
  const sr = buffer.sampleRate;
  const totalLen = buffer.length;
  if (totalLen < sr * 4) return 0;

  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : ch0;

  const skipSamples = totalLen > sr * 14 ? Math.floor(sr * 1.5) : 0;
  const maxSamples = Math.min(totalLen - skipSamples, Math.floor(sr * 22));
  const hop = Math.max(64, Math.floor(sr * 0.01)); // 10ms frames
  const frameCount = Math.floor(maxSamples / hop);
  if (frameCount < 250) return 0;

  const hopSec = hop / sr;
  const energies = new Float32Array(frameCount);
  for (let f = 0; f < frameCount; f++) {
    const start = skipSamples + f * hop;
    let sumSq = 0;
    for (let i = 0; i < hop; i += 2) {
      const s = (ch0[start + i] + ch1[start + i]) * 0.5;
      sumSq += s * s;
    }
    energies[f] = Math.sqrt(sumSq / Math.max(1, Math.ceil(hop / 2)));
  }

  // Half-wave rectified onset flux
  const flux = new Float32Array(frameCount);
  let meanFlux = 0;
  for (let f = 1; f < frameCount; f++) {
    const diff = energies[f] - energies[f - 1];
    const val = diff > 0 ? diff : 0;
    flux[f] = val;
    meanFlux += val;
  }
  meanFlux /= frameCount;
  if (meanFlux < 1e-5) return 0;

  for (let f = 0; f < frameCount; f++) {
    flux[f] = Math.max(0, flux[f] - meanFlux * 0.65);
  }

  const lagMin = Math.max(10, Math.round(60 / 175 / hopSec));
  const lagMax = Math.min(Math.floor(frameCount / 3), Math.round(60 / 70 / hopSec));
  if (lagMax <= lagMin) return 0;

  const scores = new Float64Array(lagMax + 1);
  let sumScore = 0;
  let scoreCount = 0;

  for (let lag = lagMin; lag <= lagMax; lag++) {
    let corr = 0;
    const limit = frameCount - lag;
    for (let i = 0; i < limit; i++) {
      corr += flux[i] * flux[i + lag];
    }
    // Harmonic reinforcement at 2x lag
    if (lag * 2 < frameCount) {
      let corr2 = 0;
      const limit2 = frameCount - lag * 2;
      for (let i = 0; i < limit2; i++) {
        corr2 += flux[i] * flux[i + lag * 2];
      }
      corr = corr * 0.72 + corr2 * 0.28;
    }
    const normCorr = corr / Math.max(1, limit);
    const bpmCand = 60 / (lag * hopSec);
    // Mild perceptual prior favoring common 88-155 BPM tempos over octave doubles/halves
    const prior = 1 - Math.abs(bpmCand - 120) * 0.0018;
    const weighted = normCorr * prior;
    scores[lag] = weighted;
    sumScore += weighted;
    scoreCount++;
  }

  let bestLag = lagMin;
  let bestScore = -1;
  for (let lag = lagMin; lag <= lagMax; lag++) {
    if (scores[lag] > bestScore) {
      bestScore = scores[lag];
      bestLag = lag;
    }
  }

  const avgScore = sumScore / Math.max(1, scoreCount);
  if (avgScore <= 0 || bestScore / avgScore < 1.22) {
    return 0;
  }

  return Math.round(clamp(60 / (bestLag * hopSec), 70, 175));
}

function goertzelPower(samples: Float32Array, sampleRate: number, targetFreq: number): number {
  const n = samples.length;
  const k = Math.round((n * targetFreq) / sampleRate);
  const omega = (2 * Math.PI * k) / n;
  const coeff = 2 * Math.cos(omega);
  let q0 = 0;
  let q1 = 0;
  let q2 = 0;
  for (let i = 0; i < n; i++) {
    q0 = coeff * q1 - q2 + samples[i];
    q2 = q1;
    q1 = q0;
  }
  return Math.max(0, q1 * q1 + q2 * q2 - q1 * q2 * coeff) / (n * n);
}

/**
 * Analyzes an AudioBuffer across multiple time windows to estimate spectral balance
 * and loudness, returning a tailored EQ + Dynamics mastering chain.
 */
export function analyzeTrackAndAutoMaster(buffer: AudioBuffer): AutoMasterResult {
  const sr = buffer.sampleRate;
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : ch0;
  const totalLen = ch0.length;

  let peak = 0;
  let sumSq = 0;
  const stepScan = Math.max(1, Math.floor(totalLen / 40000));
  let scanned = 0;
  for (let i = 0; i < totalLen; i += stepScan) {
    const s = (ch0[i] + ch1[i]) * 0.5;
    const abs = Math.max(Math.abs(ch0[i]), Math.abs(ch1[i]));
    if (abs > peak) peak = abs;
    sumSq += s * s;
    scanned++;
  }
  const rmsDb = gainToDb(Math.sqrt(sumSq / Math.max(1, scanned)));
  const peakDb = gainToDb(peak);
  const crest = Math.max(2, peakDb - rmsDb);

  // Sample 20 windows of 2048 samples across the track
  const winSize = 2048;
  const windowCount = Math.min(24, Math.max(4, Math.floor(totalLen / winSize)));
  const winBuf = new Float32Array(winSize);

  const probeFreqs = {
    sub: [45, 70],
    low: [110, 180],
    mud: [320, 480],
    mid: [1000, 2200],
    high: [6500, 11000],
  };

  let pSub = 0;
  let pLow = 0;
  let pMud = 0;
  let pMid = 0;
  let pHigh = 0;

  for (let w = 0; w < windowCount; w++) {
    const start = Math.floor(((w + 0.5) / windowCount) * Math.max(0, totalLen - winSize));
    for (let i = 0; i < winSize; i++) {
      const hann = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (winSize - 1)));
      winBuf[i] = ((ch0[start + i] + ch1[start + i]) * 0.5) * hann;
    }
    pSub += (goertzelPower(winBuf, sr, probeFreqs.sub[0]) + goertzelPower(winBuf, sr, probeFreqs.sub[1])) * 0.5;
    pLow += (goertzelPower(winBuf, sr, probeFreqs.low[0]) + goertzelPower(winBuf, sr, probeFreqs.low[1])) * 0.5;
    pMud += (goertzelPower(winBuf, sr, probeFreqs.mud[0]) + goertzelPower(winBuf, sr, probeFreqs.mud[1])) * 0.5;
    pMid += (goertzelPower(winBuf, sr, probeFreqs.mid[0]) + goertzelPower(winBuf, sr, probeFreqs.mid[1])) * 0.5;
    pHigh += (goertzelPower(winBuf, sr, probeFreqs.high[0]) + goertzelPower(winBuf, sr, probeFreqs.high[1])) * 0.5;
  }

  const dbSub = 10 * Math.log10(Math.max(1e-12, pSub / windowCount));
  const dbLow = 10 * Math.log10(Math.max(1e-12, pLow / windowCount));
  const dbMud = 10 * Math.log10(Math.max(1e-12, pMud / windowCount));
  const dbMid = 10 * Math.log10(Math.max(1e-12, pMid / windowCount));
  const dbHigh = 10 * Math.log10(Math.max(1e-12, pHigh / windowCount));

  // Ideal pink-like reference tilt relative to Mid
  const refSub = dbMid + 4.5;
  const refMud = dbMid + 1.5;
  const refHigh = dbMid - 6.5;

  const corrSub = clamp(Number(((refSub - dbSub) * 0.38).toFixed(1)), -4.0, 4.5);
  const corrMud = clamp(Number(((refMud - dbMud) * 0.35).toFixed(1)), -3.5, 1.5);
  const corrHigh = clamp(Number(((refHigh - dbHigh) * 0.35).toFixed(1)), -2.5, 4.5);
  const lowCheck = dbLow > dbMid + 6 ? -1.2 : 0.6;

  const bands = createDefaultEQBands();
  bands[0] = {...bands[0], enabled: true, freq: 28, type: 'highpass', slope: 24, gain: 0};
  bands[1] = {...bands[1], enabled: true, freq: 62, type: 'peaking', gain: corrSub, q: 1.0, routing: 'mid'};
  bands[2] = {...bands[2], enabled: true, freq: 140, type: 'peaking', gain: lowCheck, q: 1.1};
  bands[4] = {...bands[4], enabled: true, freq: 350, type: 'peaking', gain: corrMud, q: 1.5};
  bands[7] = {...bands[7], enabled: true, freq: 3200, type: 'peaking', gain: 0.8, q: 0.9};
  bands[9] = {...bands[9], enabled: true, freq: 10500, type: 'highshelf', gain: corrHigh, q: 0.7};

  const driveNeeded = clamp(Number((-11 - rmsDb).toFixed(1)), 0.5, 6.5);
  const compSlot = createVSTSlot('bus_comp');
  compSlot.params = {
    threshold: crest > 12 ? -18 : -13,
    ratio: crest > 12 ? 2.8 : 1.8,
    attack: 12,
    release: 100,
    knee: 6,
    scHpf: 95,
    makeup: 1.0,
  };

  const imagerSlot = createVSTSlot('stereo_imager');
  imagerSlot.params = {
    lowMonoHz: 115,
    lowWidth: 45,
    midWidth: 108,
    highWidth: 122,
    haasMs: 0,
  };

  const limiterSlot = createVSTSlot('limiter');
  limiterSlot.params = {
    ceiling: -1.0,
    driveDb: driveNeeded,
    releaseMs: 65,
    lookahead: 1,
  };

  const bpm = estimateTrackBpm(buffer);
  const fmt = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}`;
  return {
    eqBands: bands,
    vstSlots: [compSlot, imagerSlot, limiterSlot],
    bpm,
    summary: `Авто-Мастер: Саб ${fmt(corrSub)} dB · Мутность ${fmt(corrMud)} dB · Верх ${fmt(corrHigh)} dB · Драйв +${driveNeeded.toFixed(1)} dB${bpm > 0 ? ` · ~${bpm} BPM` : ''}`,
  };
}
