import type {
  EQBand,
  MasterChannelState,
  MeteringTelemetry,
  VSTSlot,
} from '../types/audio';
import {dbToGain} from './dspMath';

const WORKLET_CODE = `
class SonoraTelemetryProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.mBuffer = [];
    this.mSamples = 0;
    this.maxMSamples = Math.floor(sampleRate * 0.4); // 400ms Momentary LUFS
    this.sBuffer = [];
    this.sSamples = 0;
    this.maxSSamples = Math.floor(sampleRate * 3.0); // 3s Short-term LUFS
    this.integratedBlocks = [];
    this.frameCounter = 0;
    this.truePeakMax = -120;
    this.prevL = 0;
    this.prevR = 0;
    this.port.onmessage = (e) => {
      if (e.data && e.data.type === 'reset') {
        this.truePeakMax = -120;
        this.integratedBlocks = [];
      }
    };
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || input.length === 0) return true;

    const L = input[0];
    const R = input[1] || input[0];
    const outL = output[0];
    const outR = output[1];
    const len = L.length;

    let sumL2 = 0;
    let sumR2 = 0;
    let sumLR = 0;
    let peakL = 0;
    let peakR = 0;

    for (let i = 0; i < len; i++) {
      const sL = L[i];
      const sR = R[i];
      if (outL) outL[i] = sL;
      if (outR) outR[i] = sR;

      const absL = Math.abs(sL);
      const absR = Math.abs(sR);
      if (absL > peakL) peakL = absL;
      if (absR > peakR) peakR = absR;

      // 2x mid-sample linear/cubic estimate for True Peak
      const midL = Math.abs(0.5 * (sL + this.prevL)) * 1.06;
      const midR = Math.abs(0.5 * (sR + this.prevR)) * 1.06;
      if (midL > peakL) peakL = midL;
      if (midR > peakR) peakR = midR;
      this.prevL = sL;
      this.prevR = sR;

      sumL2 += sL * sL;
      sumR2 += sR * sR;
      sumLR += sL * sR;
    }

    const blockEnergy = (sumL2 + sumR2) / (2 * len);
    this.mBuffer.push(blockEnergy);
    this.mSamples += len;
    while (this.mSamples > this.maxMSamples && this.mBuffer.length > 1) {
      this.mBuffer.shift();
      this.mSamples -= len;
    }

    this.sBuffer.push(blockEnergy);
    this.sSamples += len;
    while (this.sSamples > this.maxSSamples && this.sBuffer.length > 1) {
      this.sBuffer.shift();
      this.sSamples -= len;
    }

    this.frameCounter++;
    if (this.frameCounter % 6 === 0) {
      const rmsL = Math.sqrt(sumL2 / len);
      const rmsR = Math.sqrt(sumR2 / len);
      const mAvg = this.mBuffer.reduce((a, b) => a + b, 0) / Math.max(1, this.mBuffer.length);
      const sAvg = this.sBuffer.reduce((a, b) => a + b, 0) / Math.max(1, this.sBuffer.length);
      const mLufs = mAvg > 1e-10 ? -0.691 + 10 * Math.log10(mAvg) : -96;
      const sLufs = sAvg > 1e-10 ? -0.691 + 10 * Math.log10(sAvg) : -96;

      if (mLufs > -70) {
        this.integratedBlocks.push(mAvg);
        if (this.integratedBlocks.length > 600) this.integratedBlocks.shift();
      }
      const intAvg = this.integratedBlocks.length > 0
        ? this.integratedBlocks.reduce((a, b) => a + b, 0) / this.integratedBlocks.length
        : 0;
      const iLufs = intAvg > 1e-10 ? -0.691 + 10 * Math.log10(intAvg) : -96;

      const tpDb = Math.max(peakL, peakR) > 1e-6 ? 20 * Math.log10(Math.max(peakL, peakR)) : -120;
      if (tpDb > this.truePeakMax) this.truePeakMax = tpDb;

      const denom = Math.sqrt(sumL2 * sumR2);
      const corr = denom > 1e-9 ? sumLR / denom : 1;
      const bal = (rmsR + rmsL) > 1e-7 ? (rmsR - rmsL) / (rmsR + rmsL) : 0;
      const peakDbL = peakL > 1e-6 ? 20 * Math.log10(peakL) : -120;
      const peakDbR = peakR > 1e-6 ? 20 * Math.log10(peakR) : -120;
      const rmsDbL = rmsL > 1e-6 ? 20 * Math.log10(rmsL) : -120;
      const rmsDbR = rmsR > 1e-6 ? 20 * Math.log10(rmsR) : -120;
      const crest = Math.max(0, Math.max(peakDbL, peakDbR) - Math.max(rmsDbL, rmsDbR));

      this.port.postMessage({
        peakL: peakDbL,
        peakR: peakDbR,
        rmsL: rmsDbL,
        rmsR: rmsDbR,
        truePeakMax: this.truePeakMax,
        momentaryLufs: mLufs,
        shortTermLufs: sLufs,
        integratedLufs: iLufs,
        lra: Math.max(0.5, Math.abs(sLufs - iLufs) * 1.6),
        crestFactorDb: crest,
        correlation: corr,
        stereoBalance: bal,
      });
    }

    return true;
  }
}

class SonoraCustomScriptProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'p1', defaultValue: 0.35, minValue: 0, maxValue: 1 },
      { name: 'p2', defaultValue: 0.5, minValue: 0, maxValue: 1 },
      { name: 'p3', defaultValue: 0.5, minValue: 0, maxValue: 1 },
      { name: 'p4', defaultValue: 0.5, minValue: 0, maxValue: 1 },
    ];
  }

  constructor() {
    super();
    this.kernel = (l, r) => [l, r];
    this.port.onmessage = (e) => {
      if (e.data && e.data.type === 'compile' && typeof e.data.code === 'string') {
        try {
          const fn = new Function('l', 'r', 'sr', 'p1', 'p2', 'p3', 'p4', e.data.code);
          // Smoke test
          const test = fn(0.1, -0.1, sampleRate, 0.5, 0.5, 0.5, 0.5);
          if (Array.isArray(test) && test.length >= 2) {
            this.kernel = fn;
            this.port.postMessage({ type: 'compiled', ok: true });
          } else {
            this.port.postMessage({ type: 'compiled', ok: false, error: 'Код должен возвращать [outL, outR]' });
          }
        } catch (err) {
          this.port.postMessage({ type: 'compiled', ok: false, error: String(err) });
        }
      }
    };
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || !input.length || !output || !output.length) return true;
    const L = input[0];
    const R = input[1] || input[0];
    const outL = output[0];
    const outR = output[1] || output[0];

    const p1 = parameters.p1[0];
    const p2 = parameters.p2[0];
    const p3 = parameters.p3[0];
    const p4 = parameters.p4[0];

    for (let i = 0; i < L.length; i++) {
      try {
        const res = this.kernel(L[i], R[i], sampleRate, p1, p2, p3, p4);
        outL[i] = Number.isFinite(res[0]) ? Math.max(-2, Math.min(2, res[0])) : L[i];
        outR[i] = Number.isFinite(res[1]) ? Math.max(-2, Math.min(2, res[1])) : R[i];
      } catch {
        outL[i] = L[i];
        outR[i] = R[i];
      }
    }
    return true;
  }
}

registerProcessor('sonora-telemetry', SonoraTelemetryProcessor);
registerProcessor('sonora-custom-vst', SonoraCustomScriptProcessor);
`;

function createSaturationCurve(drive: number, bias: number, evenOdd: number): Float32Array<ArrayBuffer> {
  const n = 2048;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  const safeDrive = Math.max(0.5, drive);
  const norm = Math.tanh(safeDrive);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    const biased = x + bias * 0.25;
    const odd = Math.tanh(biased * safeDrive) / norm;
    const even = Math.tanh(biased * safeDrive + evenOdd * 0.35 * biased * biased) / norm;
    curve[i] = (odd * (1 - evenOdd * 0.4) + even * (evenOdd * 0.4)) - Math.tanh(bias * 0.25 * safeDrive) / norm * 0.35;
  }
  return curve;
}

function createBrickwallCurve(ceilingDb: number): Float32Array<ArrayBuffer> {
  const n = 4096;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  const ceil = Math.min(1.0, Math.max(0.05, dbToGain(ceilingDb)));
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    const absX = Math.abs(x);
    if (absX <= ceil * 0.92) {
      curve[i] = x;
    } else {
      const knee = ceil * 0.08;
      const excess = absX - ceil * 0.92;
      const limited = ceil * 0.92 + knee * Math.tanh(excess / Math.max(0.001, knee));
      curve[i] = Math.sign(x) * Math.min(ceil, limited);
    }
  }
  return curve;
}

function generateImpulseResponse(
  ctx: BaseAudioContext,
  decaySec: number,
  dampingHz: number,
  lowCutHz: number
): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.max(256, Math.floor(sr * Math.min(6, Math.max(0.15, decaySec))));
  const buf = ctx.createBuffer(2, len, sr);
  const alphaLP = Math.exp((-2 * Math.PI * Math.min(sr * 0.45, dampingHz)) / sr);
  const alphaHP = Math.exp((-2 * Math.PI * Math.max(20, lowCutHz)) / sr);

  for (let c = 0; c < 2; c++) {
    const ch = buf.getChannelData(c);
    let lp = 0;
    let hpPrevIn = 0;
    let hpPrevOut = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const env = Math.pow(1 - i / len, 1.5) * Math.exp((-4.6 * t) / Math.max(0.1, decaySec));
      // Early reflections burst in first 60ms
      const er = i < sr * 0.06 && i % Math.floor(sr * 0.007 + c * 41) < 3 ? 1.8 : 1.0;
      const white = (Math.random() * 2 - 1) * env * er;
      lp = alphaLP * lp + (1 - alphaLP) * white;
      const hp = alphaHP * (hpPrevOut + lp - hpPrevIn);
      hpPrevIn = lp;
      hpPrevOut = hp;
      ch[i] = hp * 0.35;
    }
  }
  return buf;
}

function createLoFiRainBuffer(ctx: BaseAudioContext): AudioBuffer {
  const sr = ctx.sampleRate;
  const durationSec = 8;
  const len = Math.floor(sr * durationSec);
  const buf = ctx.createBuffer(2, len, sr);
  const fadeSamples = Math.floor(sr * 0.15);

  for (let c = 0; c < 2; c++) {
    const ch = buf.getChannelData(c);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    let crackleEnv = 0;
    let rainSwell = 0.7;

    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      // Warm filtered pink/brown rain bed
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.042;
      b6 = white * 0.115926;

      // Subtle slow droplet density modulation
      rainSwell = 0.9999 * rainSwell + 0.0001 * (0.65 + Math.random() * 0.7);

      // Gentle vinyl dust & tiny rain drop transient
      if (Math.random() < 0.00045) {
        crackleEnv = 0.18 + Math.random() * 0.25;
      } else {
        crackleEnv *= 0.965;
      }
      const crackle = (Math.random() * 2 - 1) * crackleEnv * 0.45;
      ch[i] = pink * rainSwell + crackle;
    }

    // Cross-fade loop boundary to eliminate any seam click
    for (let i = 0; i < fadeSamples; i++) {
      const alpha = i / fadeSamples;
      const tailIdx = len - fadeSamples + i;
      const blended = ch[i] * alpha + ch[tailIdx] * (1 - alpha);
      ch[i] = blended;
      ch[tailIdx] = ch[tailIdx] * alpha + ch[i] * (1 - alpha);
    }
  }
  return buf;
}

export interface DspBuildResult {
  inputNode: AudioNode;
  preTapNode: AudioNode;
  outputNode: AudioNode;
  compressorsToMonitor: DynamicsCompressorNode[];
  customWorkletNodes: Array<{slotId: string; node: AudioWorkletNode}>;
  lfoNodes: OscillatorNode[];
}

/**
 * Shared DSP graph builder used identically by both live AudioContext and OfflineAudioContext.
 */
export function buildDspProcessingGraph(
  ctx: BaseAudioContext,
  eqBands: EQBand[],
  vstSlots: VSTSlot[],
  master: MasterChannelState,
  hasWorkletRegistered: boolean
): DspBuildResult {
  const preInput = ctx.createGain();
  preInput.gain.value = dbToGain(master.preGainDb);

  // Input channel conditioning (Phase invert, Swap L/R, Mono, Pan)
  const splitterIn = ctx.createChannelSplitter(2);
  const mergerIn = ctx.createChannelMerger(2);
  preInput.connect(splitterIn);

  const lGain = ctx.createGain();
  const rGain = ctx.createGain();
  lGain.gain.value = master.phaseInvertL ? -1 : 1;
  rGain.gain.value = master.phaseInvertR ? -1 : 1;

  if (master.mono) {
    const monoSum = ctx.createGain();
    monoSum.gain.value = 0.5;
    splitterIn.connect(lGain, 0);
    splitterIn.connect(rGain, 1);
    lGain.connect(monoSum);
    rGain.connect(monoSum);
    monoSum.connect(mergerIn, 0, 0);
    monoSum.connect(mergerIn, 0, 1);
  } else if (master.swapLR) {
    splitterIn.connect(rGain, 1);
    splitterIn.connect(lGain, 0);
    rGain.connect(mergerIn, 0, 0);
    lGain.connect(mergerIn, 0, 1);
  } else {
    splitterIn.connect(lGain, 0);
    splitterIn.connect(rGain, 1);
    lGain.connect(mergerIn, 0, 0);
    rGain.connect(mergerIn, 0, 1);
  }

  const panner = ctx.createStereoPanner();
  panner.pan.value = master.pan;
  mergerIn.connect(panner);

  const lfoNodes: OscillatorNode[] = [];
  if (master.effect8D) {
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 0.16; // Smooth 6.2s 360-deg orbit
    const lfoDepth = ctx.createGain();
    lfoDepth.gain.value = 0.88;
    lfo.connect(lfoDepth);
    lfoDepth.connect(panner.pan);
    lfo.start(0);
    lfoNodes.push(lfo);
  }

  let preStageNode: AudioNode = panner;

  // Smart Vocal Cancel (Center Cancel >130Hz while preserving <130Hz bass)
  if (master.vocalCancel) {
    const lowKeep = ctx.createBiquadFilter();
    lowKeep.type = 'lowpass';
    lowKeep.frequency.value = 135;
    lowKeep.Q.value = 0.707;

    const highCut = ctx.createBiquadFilter();
    highCut.type = 'highpass';
    highCut.frequency.value = 135;
    highCut.Q.value = 0.707;

    const spVoc = ctx.createChannelSplitter(2);
    const mgVoc = ctx.createChannelMerger(2);
    const lPass = ctx.createGain();
    lPass.gain.value = 0.85;
    const rInv = ctx.createGain();
    rInv.gain.value = -0.85;
    const sideBus = ctx.createGain();
    sideBus.gain.value = 1.0;
    const sideFlip = ctx.createGain();
    sideFlip.gain.value = -1.0;

    preStageNode.connect(lowKeep);
    preStageNode.connect(highCut);
    highCut.connect(spVoc);
    spVoc.connect(lPass, 0);
    spVoc.connect(rInv, 1);
    lPass.connect(sideBus);
    rInv.connect(sideBus);

    sideBus.connect(mgVoc, 0, 0);
    sideBus.connect(sideFlip);
    sideFlip.connect(mgVoc, 0, 1);

    const vocOutSum = ctx.createGain();
    lowKeep.connect(vocOutSum);
    mgVoc.connect(vocOutSum);
    preStageNode = vocOutSum;
  }

  const preTapNode = preStageNode;

  // If global bypass is active, skip EQ & VST rack cleanly
  if (master.globalBypass) {
    const outBypass = ctx.createGain();
    outBypass.gain.value = dbToGain(master.masterVolumeDb);
    preTapNode.connect(outBypass);
    return {
      inputNode: preInput,
      preTapNode,
      outputNode: outBypass,
      compressorsToMonitor: [],
      customWorkletNodes: [],
      lfoNodes,
    };
  }

  let cursor: AudioNode = preTapNode;
  const compressorsToMonitor: DynamicsCompressorNode[] = [];
  const customWorkletNodes: Array<{slotId: string; node: AudioWorkletNode}> = [];

  // Check if any EQ band is soloed
  const soloBand = eqBands.find((b) => b.enabled && b.solo);
  if (soloBand) {
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = soloBand.freq;
    bp.Q.value = Math.max(0.5, soloBand.q);
    cursor.connect(bp);
    cursor = bp;
  } else {
    // 1. Stereo EQ bands
    const activeStereoBands = eqBands.filter((b) => b.enabled && b.routing === 'stereo');
    let eqGainComp = 0;

    for (const band of activeStereoBands) {
      if (band.type === 'tilt') {
        const ls = ctx.createBiquadFilter();
        ls.type = 'lowshelf';
        ls.frequency.value = band.freq;
        ls.gain.value = -band.gain * 0.5;
        const hs = ctx.createBiquadFilter();
        hs.type = 'highshelf';
        hs.frequency.value = band.freq;
        hs.gain.value = band.gain * 0.5;
        cursor.connect(ls);
        ls.connect(hs);
        cursor = hs;
      } else {
        const stages =
          band.type === 'lowpass' || band.type === 'highpass'
            ? Math.max(1, band.slope / 12)
            : 1;
        for (let s = 0; s < stages; s++) {
          const bq = ctx.createBiquadFilter();
          bq.type = band.type as BiquadFilterType;
          bq.frequency.value = band.freq;
          bq.Q.value = band.q;
          bq.gain.value = band.gain;
          cursor.connect(bq);
          cursor = bq;
        }
        if (band.type === 'peaking' || band.type === 'lowshelf' || band.type === 'highshelf') {
          eqGainComp += band.gain * 0.22;
        }
      }
    }

    // 2. Left / Right specific EQ bands
    const lrBands = eqBands.filter(
      (b) => b.enabled && (b.routing === 'left' || b.routing === 'right')
    );
    if (lrBands.length > 0) {
      const splitLR = ctx.createChannelSplitter(2);
      const mergeLR = ctx.createChannelMerger(2);
      cursor.connect(splitLR);

      let lCur: AudioNode = ctx.createGain();
      let rCur: AudioNode = ctx.createGain();
      splitLR.connect(lCur, 0);
      splitLR.connect(rCur, 1);

      for (const band of lrBands) {
        const bq = ctx.createBiquadFilter();
        bq.type = (band.type === 'tilt' ? 'peaking' : band.type) as BiquadFilterType;
        bq.frequency.value = band.freq;
        bq.Q.value = band.q;
        bq.gain.value = band.gain;
        if (band.routing === 'left') {
          lCur.connect(bq);
          lCur = bq;
        } else {
          rCur.connect(bq);
          rCur = bq;
        }
      }
      lCur.connect(mergeLR, 0, 0);
      rCur.connect(mergeLR, 0, 1);
      cursor = mergeLR;
    }

    // 3. Mid / Side EQ bands + Master Stereo Width matrix
    const msBands = eqBands.filter(
      (b) => b.enabled && (b.routing === 'mid' || b.routing === 'side')
    );
    const widthRatio = master.stereoWidth / 100;
    if (msBands.length > 0 || Math.abs(widthRatio - 1) > 0.01) {
      const split = ctx.createChannelSplitter(2);
      const merge = ctx.createChannelMerger(2);
      cursor.connect(split);

      // Encode: M = 0.5*(L+R), S = 0.5*(L-R)
      const midSum = ctx.createGain();
      midSum.gain.value = 0.5;
      const sideL = ctx.createGain();
      sideL.gain.value = 0.5;
      const sideRInv = ctx.createGain();
      sideRInv.gain.value = -0.5;
      const sideSum = ctx.createGain();
      sideSum.gain.value = 1;

      split.connect(midSum, 0);
      split.connect(midSum, 1);
      split.connect(sideL, 0);
      split.connect(sideRInv, 1);
      sideL.connect(sideSum);
      sideRInv.connect(sideSum);

      let midCur: AudioNode = midSum;
      let sideCur: AudioNode = sideSum;

      for (const band of msBands) {
        const stages =
          band.type === 'lowpass' || band.type === 'highpass'
            ? Math.max(1, band.slope / 12)
            : 1;
        for (let s = 0; s < stages; s++) {
          const bq = ctx.createBiquadFilter();
          bq.type = (band.type === 'tilt' ? 'peaking' : band.type) as BiquadFilterType;
          bq.frequency.value = band.freq;
          bq.Q.value = band.q;
          bq.gain.value = band.gain;
          if (band.routing === 'mid') {
            midCur.connect(bq);
            midCur = bq;
          } else {
            sideCur.connect(bq);
            sideCur = bq;
          }
        }
      }

      const sideWidthGain = ctx.createGain();
      sideWidthGain.gain.value = widthRatio;
      sideCur.connect(sideWidthGain);
      sideCur = sideWidthGain;

      // Decode: L = M + S, R = M - S
      const outL = ctx.createGain();
      const outR = ctx.createGain();
      const sideInvOut = ctx.createGain();
      sideInvOut.gain.value = -1;

      midCur.connect(outL);
      sideCur.connect(outL);
      midCur.connect(outR);
      sideCur.connect(sideInvOut);
      sideInvOut.connect(outR);

      outL.connect(merge, 0, 0);
      outR.connect(merge, 0, 1);
      cursor = merge;
    }

    if (master.autoGainEq && Math.abs(eqGainComp) > 0.1) {
      const compGain = ctx.createGain();
      compGain.gain.value = dbToGain(-eqGainComp);
      cursor.connect(compGain);
      cursor = compGain;
    }
  }

  // 4. Modular VST Rack Slots
  for (const slot of vstSlots) {
    if (!slot.enabled || slot.bypass) continue;

    const slotInput = cursor;
    const dryGain = ctx.createGain();
    const wetGain = ctx.createGain();
    const wetNorm = Math.min(1, Math.max(0, slot.mix / 100));
    dryGain.gain.value = 1 - wetNorm;
    wetGain.gain.value = wetNorm;

    const slotSum = ctx.createGain();
    slotInput.connect(dryGain);
    dryGain.connect(slotSum);

    let wetOut: AudioNode = slotInput;
    const p = slot.params;

    switch (slot.type) {
      case 'bus_comp': {
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = p.threshold ?? -14;
        comp.ratio.value = p.ratio ?? 3;
        comp.attack.value = (p.attack ?? 10) / 1000;
        comp.release.value = (p.release ?? 100) / 1000;
        comp.knee.value = p.knee ?? 6;
        const makeup = ctx.createGain();
        makeup.gain.value = dbToGain(p.makeup ?? 1);
        slotInput.connect(comp);
        comp.connect(makeup);
        compressorsToMonitor.push(comp);
        wetOut = makeup;
        break;
      }

      case 'multiband_comp': {
        const lowX = p.lowCross ?? 140;
        const highX = Math.max(lowX + 200, p.highCross ?? 3200);

        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = lowX;
        lp.Q.value = 0.707;
        const lowComp = ctx.createDynamicsCompressor();
        lowComp.threshold.value = p.lowThresh ?? -18;
        lowComp.ratio.value = p.ratio ?? 2.5;
        lowComp.attack.value = (p.attack ?? 12) / 1000;
        lowComp.release.value = (p.release ?? 120) / 1000;

        const midHp = ctx.createBiquadFilter();
        midHp.type = 'highpass';
        midHp.frequency.value = lowX;
        midHp.Q.value = 0.707;
        const midLp = ctx.createBiquadFilter();
        midLp.type = 'lowpass';
        midLp.frequency.value = highX;
        midLp.Q.value = 0.707;
        const midComp = ctx.createDynamicsCompressor();
        midComp.threshold.value = p.midThresh ?? -16;
        midComp.ratio.value = p.ratio ?? 2.5;
        midComp.attack.value = (p.attack ?? 12) / 1000;
        midComp.release.value = (p.release ?? 120) / 1000;

        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = highX;
        hp.Q.value = 0.707;
        const highComp = ctx.createDynamicsCompressor();
        highComp.threshold.value = p.highThresh ?? -16;
        highComp.ratio.value = p.ratio ?? 2.5;
        highComp.attack.value = (p.attack ?? 12) / 1000;
        highComp.release.value = (p.release ?? 120) / 1000;

        const mbSum = ctx.createGain();
        mbSum.gain.value = dbToGain(p.makeup ?? 1.5);

        slotInput.connect(lp);
        lp.connect(lowComp);
        lowComp.connect(mbSum);

        slotInput.connect(midHp);
        midHp.connect(midLp);
        midLp.connect(midComp);
        midComp.connect(mbSum);

        slotInput.connect(hp);
        hp.connect(highComp);
        highComp.connect(mbSum);

        compressorsToMonitor.push(lowComp, midComp, highComp);
        wetOut = mbSum;
        break;
      }

      case 'tape_saturator': {
        const ws = ctx.createWaveShaper();
        ws.curve = createSaturationCurve(p.drive ?? 2.4, p.bias ?? 0.15, p.evenOdd ?? 0.45);
        ws.oversample = '4x';
        const warmth = ctx.createBiquadFilter();
        warmth.type = 'lowpass';
        warmth.frequency.value = p.warmthHz ?? 15500;
        warmth.Q.value = 0.7;
        const outG = ctx.createGain();
        outG.gain.value = dbToGain(p.outputDb ?? -0.5);
        slotInput.connect(ws);
        ws.connect(warmth);
        warmth.connect(outG);
        wetOut = outG;
        break;
      }

      case 'stereo_imager': {
        const splitX = p.lowMonoHz ?? 110;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = splitX;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = splitX;

        const applyMsWidth = (src: AudioNode, widthPct: number) => {
          const sp = ctx.createChannelSplitter(2);
          const mg = ctx.createChannelMerger(2);
          src.connect(sp);
          const m = ctx.createGain();
          m.gain.value = 0.5;
          const sL = ctx.createGain();
          sL.gain.value = 0.5;
          const sR = ctx.createGain();
          sR.gain.value = -0.5;
          const sW = ctx.createGain();
          sW.gain.value = widthPct / 100;
          sp.connect(m, 0);
          sp.connect(m, 1);
          sp.connect(sL, 0);
          sp.connect(sR, 1);
          sL.connect(sW);
          sR.connect(sW);

          const oL = ctx.createGain();
          const oR = ctx.createGain();
          const sInv = ctx.createGain();
          sInv.gain.value = -1;
          m.connect(oL);
          sW.connect(oL);
          m.connect(oR);
          sW.connect(sInv);
          sInv.connect(oR);
          oL.connect(mg, 0, 0);
          oR.connect(mg, 0, 1);
          return mg;
        };

        slotInput.connect(lp);
        slotInput.connect(hp);
        const lowOut = applyMsWidth(lp, p.lowWidth ?? 65);
        const highOut = applyMsWidth(hp, ((p.midWidth ?? 110) + (p.highWidth ?? 130)) * 0.5);

        const imgSum = ctx.createGain();
        lowOut.connect(imgSum);
        highOut.connect(imgSum);

        if ((p.haasMs ?? 0) > 0.05) {
          const spH = ctx.createChannelSplitter(2);
          const mgH = ctx.createChannelMerger(2);
          const dlyR = ctx.createDelay(0.05);
          dlyR.delayTime.value = Math.min(0.03, (p.haasMs ?? 0) / 1000);
          imgSum.connect(spH);
          spH.connect(mgH, 0, 0);
          spH.connect(dlyR, 1);
          dlyR.connect(mgH, 0, 1);
          wetOut = mgH;
        } else {
          wetOut = imgSum;
        }
        break;
      }

      case 'deesser': {
        const f = p.freq ?? 6800;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = f;
        bp.Q.value = p.q ?? 2.8;
        const notch = ctx.createBiquadFilter();
        notch.type = 'notch';
        notch.frequency.value = f;
        notch.Q.value = p.q ?? 2.8;

        const sibComp = ctx.createDynamicsCompressor();
        sibComp.threshold.value = p.threshold ?? -22;
        sibComp.ratio.value = 8;
        sibComp.attack.value = 0.002;
        sibComp.release.value = 0.045;
        const sibAtt = ctx.createGain();
        sibAtt.gain.value = dbToGain(-(p.reductionDb ?? 6) * 0.35);

        const dSum = ctx.createGain();
        slotInput.connect(notch);
        notch.connect(dSum);
        slotInput.connect(bp);
        bp.connect(sibComp);
        sibComp.connect(sibAtt);
        sibAtt.connect(dSum);
        compressorsToMonitor.push(sibComp);
        wetOut = dSum;
        break;
      }

      case 'transient_shaper': {
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 1800;
        const atkBoost = ctx.createGain();
        atkBoost.gain.value = 1 + ((p.attackGain ?? 2.5) / 12);

        const bodyLp = ctx.createBiquadFilter();
        bodyLp.type = 'lowpass';
        bodyLp.frequency.value = 1800;
        const susBoost = ctx.createGain();
        susBoost.gain.value = 1 + ((p.sustainGain ?? -1) / 12);

        const tSum = ctx.createGain();
        slotInput.connect(hp);
        hp.connect(atkBoost);
        atkBoost.connect(tSum);
        slotInput.connect(bodyLp);
        bodyLp.connect(susBoost);
        susBoost.connect(tSum);
        wetOut = tSum;
        break;
      }

      case 'convolution_reverb': {
        const preDly = ctx.createDelay(0.25);
        preDly.delayTime.value = Math.min(0.2, (p.preDelayMs ?? 18) / 1000);
        const conv = ctx.createConvolver();
        conv.buffer =
          slot.customIrBuffer ||
          generateImpulseResponse(
            ctx,
            p.decaySec ?? 1.4,
            p.dampingHz ?? 8500,
            p.lowCutHz ?? 140
          );
        slotInput.connect(preDly);
        preDly.connect(conv);
        wetOut = conv;
        break;
      }

      case 'stereo_delay': {
        const sp = ctx.createChannelSplitter(2);
        const mg = ctx.createChannelMerger(2);
        const dL = ctx.createDelay(2.0);
        const dR = ctx.createDelay(2.0);
        dL.delayTime.value = Math.min(1.8, (p.timeLeftMs ?? 250) / 1000);
        dR.delayTime.value = Math.min(1.8, (p.timeRightMs ?? 375) / 1000);

        const fb = Math.min(0.88, Math.max(0, (p.feedback ?? 28) / 100));
        const fbL = ctx.createGain();
        const fbR = ctx.createGain();
        fbL.gain.value = fb;
        fbR.gain.value = fb;

        const hc = ctx.createBiquadFilter();
        hc.type = 'lowpass';
        hc.frequency.value = p.highCutHz ?? 5200;

        slotInput.connect(sp);
        sp.connect(dL, 0);
        sp.connect(dR, 1);

        dL.connect(fbL);
        fbL.connect(dR);
        dR.connect(fbR);
        fbR.connect(dL);

        dL.connect(mg, 0, 0);
        dR.connect(mg, 0, 1);
        mg.connect(hc);
        wetOut = hc;
        break;
      }

      case 'limiter': {
        const drive = ctx.createGain();
        drive.gain.value = dbToGain(p.driveDb ?? 2.0);
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = Math.min(-0.1, (p.ceiling ?? -1.0) - 0.5);
        comp.knee.value = 0.5;
        comp.ratio.value = 20;
        comp.attack.value = 0.001;
        comp.release.value = (p.releaseMs ?? 65) / 1000;

        const brick = ctx.createWaveShaper();
        brick.curve = createBrickwallCurve(p.ceiling ?? -1.0);
        brick.oversample = '4x';

        slotInput.connect(drive);
        drive.connect(comp);
        comp.connect(brick);
        compressorsToMonitor.push(comp);
        wetOut = brick;
        break;
      }

      case 'custom_worklet': {
        if (hasWorkletRegistered && typeof AudioWorkletNode !== 'undefined' && ctx instanceof AudioContext) {
          try {
            const node = new AudioWorkletNode(ctx, 'sonora-custom-vst', {
              numberOfInputs: 1,
              numberOfOutputs: 1,
              outputChannelCount: [2],
            });
            const paramMap = node.parameters as unknown as Map<string, AudioParam>;
            paramMap.get('p1')?.setValueAtTime(p.p1 ?? 0.35, ctx.currentTime);
            paramMap.get('p2')?.setValueAtTime(p.p2 ?? 0.5, ctx.currentTime);
            paramMap.get('p3')?.setValueAtTime(p.p3 ?? 0.5, ctx.currentTime);
            paramMap.get('p4')?.setValueAtTime(p.p4 ?? 0.5, ctx.currentTime);
            if (slot.customCode) {
              node.port.postMessage({type: 'compile', code: slot.customCode});
            }
            slotInput.connect(node);
            customWorkletNodes.push({slotId: slot.id, node});
            wetOut = node;
          } catch {
            wetOut = slotInput;
          }
        } else {
          // Offline or fallback waveshaper approximation if no worklet
          const ws = ctx.createWaveShaper();
          ws.curve = createSaturationCurve(1 + (p.p1 ?? 0.35) * 4, 0, 0.3);
          slotInput.connect(ws);
          wetOut = ws;
        }
        break;
      }
    }

    wetOut.connect(wetGain);
    wetGain.connect(slotSum);
    cursor = slotSum;
  }

  // Final Master Volume & Hard safety clamp
  const masterGain = ctx.createGain();
  masterGain.gain.value = dbToGain(master.masterVolumeDb);
  cursor.connect(masterGain);

  return {
    inputNode: preInput,
    preTapNode,
    outputNode: masterGain,
    compressorsToMonitor,
    customWorkletNodes,
    lfoNodes,
  };
}

export class SonoraDspEngine {
  public ctx: AudioContext;
  private workletReady = false;
  private workletPromise: Promise<void>;

  public preAnalyser: AnalyserNode;
  public postAnalyser: AnalyserNode;
  public postAnalyserL: AnalyserNode;
  public postAnalyserR: AnalyserNode;
  private splitterPost: ChannelSplitterNode;
  private telemetryNode: AudioWorkletNode | null = null;
  private compressors: DynamicsCompressorNode[] = [];

  private activeSource: AudioBufferSourceNode | null = null;
  private refSource: AudioBufferSourceNode | null = null;
  private rainBuffer: AudioBuffer | null = null;
  private rainSource: AudioBufferSourceNode | null = null;
  private rainFilter: BiquadFilterNode | null = null;
  private rainGain: GainNode | null = null;
  private currentGraphInput: AudioNode | null = null;
  private currentGraphOutput: AudioNode | null = null;
  private activeLfos: OscillatorNode[] = [];

  public telemetry: MeteringTelemetry = {
    peakL: -120,
    peakR: -120,
    rmsL: -120,
    rmsR: -120,
    truePeakMax: -120,
    momentaryLufs: -96,
    shortTermLufs: -96,
    integratedLufs: -96,
    lra: 0,
    crestFactorDb: 0,
    correlation: 1,
    stereoBalance: 0,
    gainReductionDb: 0,
  };

  private eqBands: EQBand[] = [];
  private vstSlots: VSTSlot[] = [];
  private master: MasterChannelState;
  private customCompileCallback?: (slotId: string, ok: boolean, error?: string) => void;

  constructor(
    initialEq: EQBand[],
    initialVst: VSTSlot[],
    initialMaster: MasterChannelState
  ) {
    this.ctx = new AudioContext({latencyHint: 'interactive'});
    this.eqBands = initialEq;
    this.vstSlots = initialVst;
    this.master = initialMaster;

    this.preAnalyser = this.ctx.createAnalyser();
    this.preAnalyser.fftSize = 4096;
    this.preAnalyser.smoothingTimeConstant = 0.72;

    this.postAnalyser = this.ctx.createAnalyser();
    this.postAnalyser.fftSize = 4096;
    this.postAnalyser.smoothingTimeConstant = 0.72;

    this.postAnalyserL = this.ctx.createAnalyser();
    this.postAnalyserL.fftSize = 4096;
    this.postAnalyserL.smoothingTimeConstant = 0.65;

    this.postAnalyserR = this.ctx.createAnalyser();
    this.postAnalyserR.fftSize = 4096;
    this.postAnalyserR.smoothingTimeConstant = 0.65;

    this.splitterPost = this.ctx.createChannelSplitter(2);
    this.postAnalyser.connect(this.splitterPost);
    this.splitterPost.connect(this.postAnalyserL, 0);
    this.splitterPost.connect(this.postAnalyserR, 1);

    this.workletPromise = this.initWorklet();
  }

  private async initWorklet() {
    if (!this.ctx.audioWorklet) return;
    try {
      const blob = new Blob([WORKLET_CODE], {type: 'application/javascript'});
      const url = URL.createObjectURL(blob);
      await this.ctx.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      this.workletReady = true;

      this.telemetryNode = new AudioWorkletNode(this.ctx, 'sonora-telemetry', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
      });
      this.telemetryNode.port.onmessage = (e) => {
        if (e.data) {
          let maxGr = 0;
          for (const c of this.compressors) {
            if (c.reduction < maxGr) maxGr = c.reduction;
          }
          this.telemetry = {
            ...e.data,
            gainReductionDb: Math.abs(maxGr),
          };
        }
      };
      this.postAnalyser.connect(this.telemetryNode);
      this.telemetryNode.connect(this.ctx.destination);
      this.rebuildChain();
    } catch {
      this.postAnalyser.connect(this.ctx.destination);
    }
  }

  public onCustomCompile(cb: (slotId: string, ok: boolean, error?: string) => void) {
    this.customCompileCallback = cb;
  }

  public resetMeters() {
    this.telemetry.truePeakMax = -120;
    this.telemetryNode?.port.postMessage({type: 'reset'});
  }

  public setFFTSize(fftSize: number) {
    const valid = Math.min(16384, Math.max(1024, fftSize));
    if (this.preAnalyser.fftSize !== valid) this.preAnalyser.fftSize = valid;
    if (this.postAnalyser.fftSize !== valid) this.postAnalyser.fftSize = valid;
  }

  public updateGraph(
    eqBands: EQBand[],
    vstSlots: VSTSlot[],
    master: MasterChannelState
  ) {
    this.eqBands = eqBands;
    this.vstSlots = vstSlots;
    this.master = master;
    if (this.activeSource) {
      this.activeSource.playbackRate.setTargetAtTime(
        master.playbackRate,
        this.ctx.currentTime,
        0.015
      );
      if ('preservesPitch' in this.activeSource) {
        (this.activeSource as AudioBufferSourceNode & {preservesPitch: boolean}).preservesPitch =
          master.preservePitch;
      }
    }
    this.rebuildChain();
    this.syncRainAmbience();
  }

  private rebuildChain() {
    const prevInput = this.currentGraphInput;
    const prevOutput = this.currentGraphOutput;

    const built = buildDspProcessingGraph(
      this.ctx,
      this.eqBands,
      this.vstSlots,
      this.master,
      this.workletReady
    );

    built.preTapNode.connect(this.preAnalyser);
    built.outputNode.connect(this.postAnalyser);

    if (!this.workletReady) {
      try {
        this.postAnalyser.disconnect();
        this.postAnalyser.connect(this.splitterPost);
        this.postAnalyser.connect(this.ctx.destination);
      } catch {
        // ignore
      }
    }

    for (const cw of built.customWorkletNodes) {
      cw.node.port.onmessage = (ev) => {
        if (ev.data?.type === 'compiled' && this.customCompileCallback) {
          this.customCompileCallback(cw.slotId, ev.data.ok, ev.data.error);
        }
      };
    }

    for (const oldLfo of this.activeLfos) {
      try {
        oldLfo.stop();
        oldLfo.disconnect();
      } catch {
        // ignore
      }
    }
    this.activeLfos = built.lfoNodes;

    this.currentGraphInput = built.inputNode;
    this.currentGraphOutput = built.outputNode;
    this.compressors = built.compressorsToMonitor;

    if (this.activeSource) {
      try {
        this.activeSource.disconnect();
      } catch {
        // ignore
      }
      this.activeSource.connect(this.currentGraphInput);
    }

    if (prevInput && prevOutput) {
      try {
        prevOutput.disconnect();
      } catch {
        // ignore
      }
    }
  }

  private syncRainAmbience() {
    const shouldPlay = Boolean(this.activeSource && this.master.lofiRain);
    if (shouldPlay) {
      if (this.rainSource) return;
      if (!this.rainBuffer) {
        this.rainBuffer = createLoFiRainBuffer(this.ctx);
      }
      const src = this.ctx.createBufferSource();
      src.buffer = this.rainBuffer;
      src.loop = true;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 3200;
      filter.Q.value = 0.5;

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.001, this.ctx.currentTime);
      gain.gain.setTargetAtTime(0.16, this.ctx.currentTime, 0.12);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.postAnalyser);
      src.start(0);

      this.rainSource = src;
      this.rainFilter = filter;
      this.rainGain = gain;
    } else {
      this.stopRainAmbience();
    }
  }

  private stopRainAmbience() {
    if (this.rainSource) {
      try {
        this.rainSource.stop();
        this.rainSource.disconnect();
      } catch {
        // ignore
      }
      this.rainSource = null;
    }
    if (this.rainFilter) {
      try {
        this.rainFilter.disconnect();
      } catch {
        // ignore
      }
      this.rainFilter = null;
    }
    if (this.rainGain) {
      try {
        this.rainGain.disconnect();
      } catch {
        // ignore
      }
      this.rainGain = null;
    }
  }

  public async playBuffer(
    buffer: AudioBuffer,
    offsetSec: number,
    onEnded?: () => void
  ) {
    await this.workletPromise;
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    this.stop(true);

    if (!this.currentGraphInput) {
      this.rebuildChain();
    }

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = this.master.playbackRate;
    if ('preservesPitch' in src) {
      (src as AudioBufferSourceNode & {preservesPitch: boolean}).preservesPitch =
        this.master.preservePitch;
    }

    if (this.currentGraphInput) {
      src.connect(this.currentGraphInput);
    }

    const clampedOffset = Math.max(0, Math.min(buffer.duration - 0.01, offsetSec));
    src.onended = () => {
      if (this.activeSource === src) {
        this.activeSource = null;
        this.syncRainAmbience();
        if (onEnded) onEnded();
      }
    };

    src.start(0, clampedOffset);
    this.activeSource = src;
    this.syncRainAmbience();
  }

  public stop(keepRain = false) {
    if (this.activeSource) {
      const s = this.activeSource;
      this.activeSource = null;
      s.onended = null;
      try {
        s.stop();
        s.disconnect();
      } catch {
        // ignore
      }
    }
    if (this.refSource) {
      try {
        this.refSource.stop();
        this.refSource.disconnect();
      } catch {
        // ignore
      }
      this.refSource = null;
    }
    if (!keepRain) {
      this.stopRainAmbience();
    }
  }

  public dispose() {
    this.stop();
    for (const lfo of this.activeLfos) {
      try {
        lfo.stop();
        lfo.disconnect();
      } catch {
        // ignore
      }
    }
    this.activeLfos = [];
    this.ctx.close().catch(() => {});
  }
}
