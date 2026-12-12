import type {EQBand} from '../types/audio';

export function dbToGain(db: number): number {
  if (db <= -96) return 0;
  return Math.pow(10, db / 20);
}

export function gainToDb(gain: number): number {
  if (gain <= 1e-6) return -120;
  return 20 * Math.log10(gain);
}

export function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00.000';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const ms = Math.floor((seconds - Math.floor(seconds)) * 1000);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

export function formatFreq(hz: number): string {
  if (hz >= 1000) {
    const k = hz / 1000;
    return `${k >= 10 ? k.toFixed(1) : k.toFixed(2)} kHz`;
  }
  return `${Math.round(hz)} Hz`;
}

/**
 * Computes exact Biquad coefficients (Robert Bristow-Johnson Audio EQ Cookbook)
 * matching Web Audio BiquadFilterNode so our EQ magnitude & phase graphs are mathematically exact.
 */
function getBiquadCoeffs(
  type: BiquadFilterType,
  freq: number,
  q: number,
  gainDb: number,
  sampleRate: number
) {
  const f0 = clamp(freq, 10, sampleRate * 0.49);
  const w0 = (2 * Math.PI * f0) / sampleRate;
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);
  const A = Math.pow(10, gainDb / 40);
  const safeQ = Math.max(0.05, q);
  const alpha = sinW0 / (2 * safeQ);

  let b0 = 1, b1 = 0, b2 = 0, a0 = 1, a1 = 0, a2 = 0;

  switch (type) {
    case 'lowpass': {
      b0 = (1 - cosW0) / 2;
      b1 = 1 - cosW0;
      b2 = (1 - cosW0) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cosW0;
      a2 = 1 - alpha;
      break;
    }
    case 'highpass': {
      b0 = (1 + cosW0) / 2;
      b1 = -(1 + cosW0);
      b2 = (1 + cosW0) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cosW0;
      a2 = 1 - alpha;
      break;
    }
    case 'bandpass': {
      b0 = alpha;
      b1 = 0;
      b2 = -alpha;
      a0 = 1 + alpha;
      a1 = -2 * cosW0;
      a2 = 1 - alpha;
      break;
    }
    case 'notch': {
      b0 = 1;
      b1 = -2 * cosW0;
      b2 = 1;
      a0 = 1 + alpha;
      a1 = -2 * cosW0;
      a2 = 1 - alpha;
      break;
    }
    case 'allpass': {
      b0 = 1 - alpha;
      b1 = -2 * cosW0;
      b2 = 1 + alpha;
      a0 = 1 + alpha;
      a1 = -2 * cosW0;
      a2 = 1 - alpha;
      break;
    }
    case 'peaking': {
      b0 = 1 + alpha * A;
      b1 = -2 * cosW0;
      b2 = 1 - alpha * A;
      a0 = 1 + alpha / A;
      a1 = -2 * cosW0;
      a2 = 1 - alpha / A;
      break;
    }
    case 'lowshelf': {
      // Web Audio BiquadFilterNode shelf uses S=1 fixed slope / Q mapping
      const S = clamp(safeQ, 0.2, 4);
      const shelfAlpha = (sinW0 / 2) * Math.sqrt((A + 1 / A) * (1 / S - 1) + 2);
      const twoSqrtAAlpha = 2 * Math.sqrt(A) * (Number.isFinite(shelfAlpha) ? shelfAlpha : alpha);
      b0 = A * (A + 1 - (A - 1) * cosW0 + twoSqrtAAlpha);
      b1 = 2 * A * (A - 1 - (A + 1) * cosW0);
      b2 = A * (A + 1 - (A - 1) * cosW0 - twoSqrtAAlpha);
      a0 = A + 1 + (A - 1) * cosW0 + twoSqrtAAlpha;
      a1 = -2 * (A - 1 + (A + 1) * cosW0);
      a2 = A + 1 + (A - 1) * cosW0 - twoSqrtAAlpha;
      break;
    }
    case 'highshelf': {
      const S = clamp(safeQ, 0.2, 4);
      const shelfAlpha = (sinW0 / 2) * Math.sqrt((A + 1 / A) * (1 / S - 1) + 2);
      const twoSqrtAAlpha = 2 * Math.sqrt(A) * (Number.isFinite(shelfAlpha) ? shelfAlpha : alpha);
      b0 = A * (A + 1 + (A - 1) * cosW0 + twoSqrtAAlpha);
      b1 = -2 * A * (A - 1 + (A + 1) * cosW0);
      b2 = A * (A + 1 + (A - 1) * cosW0 - twoSqrtAAlpha);
      a0 = A + 1 - (A - 1) * cosW0 + twoSqrtAAlpha;
      a1 = 2 * (A - 1 - (A + 1) * cosW0);
      a2 = A + 1 - (A - 1) * cosW0 - twoSqrtAAlpha;
      break;
    }
  }

  return {
    b0: b0 / a0,
    b1: b1 / a0,
    b2: b2 / a0,
    a1: a1 / a0,
    a2: a2 / a0,
  };
}

function evalBiquadAtFreq(
  coeffs: ReturnType<typeof getBiquadCoeffs>,
  freq: number,
  sampleRate: number
): {re: number; im: number} {
  const w = (2 * Math.PI * freq) / sampleRate;
  const cw = Math.cos(w);
  const sw = Math.sin(w);
  const c2w = Math.cos(2 * w);
  const s2w = Math.sin(2 * w);

  const numRe = coeffs.b0 + coeffs.b1 * cw + coeffs.b2 * c2w;
  const numIm = -coeffs.b1 * sw - coeffs.b2 * s2w;

  const denRe = 1 + coeffs.a1 * cw + coeffs.a2 * c2w;
  const denIm = -coeffs.a1 * sw - coeffs.a2 * s2w;

  const denMag2 = denRe * denRe + denIm * denIm || 1e-12;
  return {
    re: (numRe * denRe + numIm * denIm) / denMag2,
    im: (numIm * denRe - numRe * denIm) / denMag2,
  };
}

export function evaluateBandResponse(
  band: EQBand,
  frequencies: Float32Array,
  sampleRate = 48000
): {magDb: Float32Array; phaseDeg: Float32Array} {
  const len = frequencies.length;
  const magDb = new Float32Array(len);
  const phaseDeg = new Float32Array(len);

  if (!band.enabled) {
    return {magDb, phaseDeg};
  }

  const stages =
    band.type === 'lowpass' || band.type === 'highpass'
      ? Math.max(1, band.slope / 12)
      : 1;

  for (let i = 0; i < len; i++) {
    const f = frequencies[i];
    let totalRe = 1;
    let totalIm = 0;

    if (band.type === 'tilt') {
      const c1 = getBiquadCoeffs('lowshelf', band.freq, 0.707, -band.gain * 0.5, sampleRate);
      const c2 = getBiquadCoeffs('highshelf', band.freq, 0.707, band.gain * 0.5, sampleRate);
      const h1 = evalBiquadAtFreq(c1, f, sampleRate);
      const h2 = evalBiquadAtFreq(c2, f, sampleRate);
      totalRe = h1.re * h2.re - h1.im * h2.im;
      totalIm = h1.re * h2.im + h1.im * h2.re;
    } else {
      const bqType = band.type as BiquadFilterType;
      const c = getBiquadCoeffs(bqType, band.freq, band.q, band.gain, sampleRate);
      const h = evalBiquadAtFreq(c, f, sampleRate);
      for (let s = 0; s < stages; s++) {
        const nextRe = totalRe * h.re - totalIm * h.im;
        const nextIm = totalRe * h.im + totalIm * h.re;
        totalRe = nextRe;
        totalIm = nextIm;
      }
    }

    const mag = Math.sqrt(totalRe * totalRe + totalIm * totalIm);
    magDb[i] = clamp(20 * Math.log10(Math.max(1e-5, mag)), -48, 36);
    phaseDeg[i] = (Math.atan2(totalIm, totalRe) * 180) / Math.PI;
  }

  return {magDb, phaseDeg};
}

export function evaluateCombinedEQResponse(
  bands: EQBand[],
  frequencies: Float32Array,
  sampleRate = 48000,
  routingFilter?: EQBand['routing']
): {magDb: Float32Array; phaseDeg: Float32Array} {
  const len = frequencies.length;
  const totalMagDb = new Float32Array(len);
  const totalPhaseRad = new Float32Array(len);

  for (const band of bands) {
    if (!band.enabled) continue;
    if (routingFilter && band.routing !== routingFilter && band.routing !== 'stereo') {
      continue;
    }
    const {magDb, phaseDeg} = evaluateBandResponse(band, frequencies, sampleRate);
    for (let i = 0; i < len; i++) {
      totalMagDb[i] += magDb[i];
      totalPhaseRad[i] += (phaseDeg[i] * Math.PI) / 180;
    }
  }

  const totalPhaseDeg = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    // Wrap phase nicely to -180..+180
    let deg = ((totalPhaseRad[i] * 180) / Math.PI) % 360;
    if (deg > 180) deg -= 360;
    if (deg < -180) deg += 360;
    totalPhaseDeg[i] = deg;
  }

  return {magDb: totalMagDb, phaseDeg: totalPhaseDeg};
}
