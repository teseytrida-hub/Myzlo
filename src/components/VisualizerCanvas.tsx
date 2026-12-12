import React, {useEffect, useRef, useState} from 'react';
import type {SonoraDspEngine} from '../audio/dspEngine';
import {evaluateCombinedEQResponse, formatFreq} from '../audio/dspMath';
import type {
  EQBand,
  ThemeId,
  VisualizerPalette,
  VisualizerSettings,
  VisualizerType,
} from '../types/audio';

interface VisualizerCanvasProps {
  engine: SonoraDspEngine | null;
  type: VisualizerType;
  settings: VisualizerSettings;
  eqBands: EQBand[];
  isPlaying: boolean;
  theme: ThemeId;
  resetSignal: number;
}

function getPaletteColors(palette: VisualizerPalette): {
  primary: string;
  secondary: string;
  fillTop: string;
  fillBottom: string;
  peak: string;
  phase: string;
} {
  switch (palette) {
    case 'amber':
      return {
        primary: '#f59e0b',
        secondary: '#fb923c',
        fillTop: 'rgba(245, 158, 11, 0.36)',
        fillBottom: 'rgba(245, 158, 11, 0.02)',
        peak: '#fef08a',
        phase: '#38bdf8',
      };
    case 'inferno':
      return {
        primary: '#f97316',
        secondary: '#ec4899',
        fillTop: 'rgba(249, 115, 22, 0.4)',
        fillBottom: 'rgba(139, 92, 246, 0.04)',
        peak: '#fde047',
        phase: '#22d3ee',
      };
    case 'viridis':
      return {
        primary: '#10b981',
        secondary: '#38bdf8',
        fillTop: 'rgba(16, 185, 129, 0.36)',
        fillBottom: 'rgba(30, 58, 138, 0.04)',
        peak: '#bef264',
        phase: '#f472b6',
      };
    case 'plasma':
      return {
        primary: '#a855f7',
        secondary: '#06b6d4',
        fillTop: 'rgba(168, 85, 247, 0.36)',
        fillBottom: 'rgba(6, 182, 212, 0.03)',
        peak: '#f0abfc',
        phase: '#fbbf24',
      };
    case 'monochrome':
      return {
        primary: '#e2e8f0',
        secondary: '#94a3b8',
        fillTop: 'rgba(226, 232, 240, 0.24)',
        fillBottom: 'rgba(226, 232, 240, 0.02)',
        peak: '#ffffff',
        phase: '#38bdf8',
      };
    case 'cyan':
    default:
      return {
        primary: '#06b6d4',
        secondary: '#3b82f6',
        fillTop: 'rgba(6, 182, 212, 0.36)',
        fillBottom: 'rgba(6, 182, 212, 0.02)',
        peak: '#67e8f9',
        phase: '#f59e0b',
      };
  }
}

function sampleHeatmapColor(t: number, palette: VisualizerPalette): [number, number, number] {
  const v = Math.max(0, Math.min(1, t));
  if (palette === 'monochrome') {
    const c = Math.round(v * 255);
    return [c, c, c];
  }
  if (palette === 'amber') {
    return [
      Math.round(Math.min(255, v * 320)),
      Math.round(Math.pow(v, 1.4) * 210),
      Math.round(Math.pow(v, 3) * 110),
    ];
  }
  if (palette === 'viridis') {
    return [
      Math.round(68 * (1 - v) + 253 * Math.pow(v, 2.2)),
      Math.round(1 + 230 * Math.pow(v, 0.85)),
      Math.round(84 + 100 * Math.sin(v * Math.PI)),
    ];
  }
  if (palette === 'inferno') {
    return [
      Math.round(Math.min(255, v * 360)),
      Math.round(Math.pow(v, 2.1) * 230),
      Math.round(120 * Math.sin(v * Math.PI) + 120 * Math.pow(v, 3)),
    ];
  }
  if (palette === 'plasma') {
    return [
      Math.round(15 + 240 * Math.pow(v, 0.8)),
      Math.round(10 + 210 * Math.pow(v, 2.2)),
      Math.round(140 + 115 * Math.sin(v * Math.PI * 0.9)),
    ];
  }
  // cyan
  return [
    Math.round(Math.pow(v, 2.6) * 210),
    Math.round(Math.pow(v, 0.9) * 235),
    Math.round(30 + v * 225),
  ];
}

const ISO_31_FREQS = [
  20, 25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630,
  800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000,
  12500, 16000, 20000,
];

export const VisualizerCanvas: React.FC<VisualizerCanvasProps> = ({
  engine,
  type,
  settings,
  eqBands,
  theme,
  resetSignal,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const waterfallRef = useRef<HTMLCanvasElement | null>(null);
  const peakHoldRef = useRef<Float32Array>(new Float32Array(8192).fill(-120));
  const rtaPeakRef = useRef<Float32Array>(new Float32Array(31).fill(-120));
  const vuNeedleRef = useRef<{l: number; r: number}>({l: -40, r: -40});
  const terrainHistoryRef = useRef<Float32Array[]>([]);

  const [hoverHud, setHoverHud] = useState<string | null>(null);
  const mouseRef = useRef<{x: number; y: number; active: boolean}>({
    x: 0,
    y: 0,
    active: false,
  });

  // Keep latest props in refs so rAF loop runs seamlessly without resetting canvases
  const propsRef = useRef({engine, type, settings, eqBands, theme});
  propsRef.current = {engine, type, settings, eqBands, theme};

  useEffect(() => {
    peakHoldRef.current.fill(-120);
    rtaPeakRef.current.fill(-120);
  }, [resetSignal, type]);

  useEffect(() => {
    if (!engine) return;
    engine.setFFTSize(settings.fftSize);
    engine.preAnalyser.smoothingTimeConstant = settings.smoothing;
    engine.postAnalyser.smoothingTimeConstant = settings.smoothing;
  }, [engine, settings.fftSize, settings.smoothing]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    let width = container.clientWidth || 400;
    let height = container.clientHeight || 220;
    let dpr = Math.min(2, window.devicePixelRatio || 1);

    const resize = () => {
      if (!container || !canvas) return;
      width = Math.max(100, container.clientWidth);
      height = Math.max(100, container.clientHeight);
      dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    };
    resize();

    const ro = new ResizeObserver(resize);
    ro.observe(container);

    let rafId = 0;
    let postFreqBuf = new Float32Array(8192);
    let preFreqBuf = new Float32Array(8192);
    let timeBufL = new Float32Array(8192);
    let timeBufR = new Float32Array(8192);

    const renderFrame = () => {
      rafId = requestAnimationFrame(renderFrame);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const {
        engine: eng,
        type: visType,
        settings: cfg,
        eqBands: bands,
      } = propsRef.current;

      const colors = getPaletteColors(cfg.palette);
      ctx.save();
      ctx.scale(dpr, dpr);

      // Background / Phosphor persistence for Oscilloscope, Vectorscope & Harmonic Orb
      if (
        (visType === 'oscilloscope' ||
          visType === 'vectorscope' ||
          visType === 'harmonic_orb') &&
        cfg.phosphorPersistence > 0.05
      ) {
        ctx.fillStyle = `rgba(7, 9, 13, ${1 - cfg.phosphorPersistence})`;
        ctx.fillRect(0, 0, width, height);
      } else {
        ctx.fillStyle = '#070a10';
        ctx.fillRect(0, 0, width, height);
      }

      const padL = visType === 'vectorscope' || visType === 'vu_lufs' ? 12 : 42;
      const padR = visType === 'eq_phase' ? 42 : 14;
      const padT = 14;
      const padB = visType === 'vectorscope' || visType === 'vu_lufs' ? 14 : 24;
      const plotW = Math.max(40, width - padL - padR);
      const plotH = Math.max(40, height - padT - padB);

      const sampleRate = eng?.ctx.sampleRate || 48000;
      const postAnalyser = eng?.postAnalyser;
      const preAnalyser = eng?.preAnalyser;

      const freqToX = (freq: number) => {
        const minF = cfg.minFreq;
        const maxF = Math.min(sampleRate * 0.49, cfg.maxFreq);
        if (cfg.freqScale === 'linear') {
          return padL + ((freq - minF) / (maxF - minF)) * plotW;
        }
        const norm = Math.log(Math.max(minF, freq) / minF) / Math.log(maxF / minF);
        return padL + Math.max(0, Math.min(1, norm)) * plotW;
      };

      const xToFreq = (x: number) => {
        const minF = cfg.minFreq;
        const maxF = Math.min(sampleRate * 0.49, cfg.maxFreq);
        const norm = Math.max(0, Math.min(1, (x - padL) / plotW));
        if (cfg.freqScale === 'linear') {
          return minF + norm * (maxF - minF);
        }
        return minF * Math.pow(maxF / minF, norm);
      };

      const dbToY = (db: number) => {
        const norm = (db - cfg.minDb) / (cfg.maxDb - cfg.minDb || 1);
        return padT + plotH * (1 - Math.max(0, Math.min(1, norm)));
      };

      const drawFreqGrid = () => {
        if (!cfg.showGrid) return;
        const freqs =
          cfg.gridDensity === 'low'
            ? [50, 200, 1000, 5000, 16000]
            : cfg.gridDensity === 'medium'
            ? [30, 60, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]
            : [20, 30, 50, 80, 100, 160, 250, 400, 630, 1000, 1600, 2500, 4000, 6300, 10000, 16000, 20000];

        ctx.lineWidth = 1;
        ctx.font = '10px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';

        for (const f of freqs) {
          if (f < cfg.minFreq || f > cfg.maxFreq) continue;
          const x = freqToX(f);
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
          ctx.beginPath();
          ctx.moveTo(x, padT);
          ctx.lineTo(x, padT + plotH);
          ctx.stroke();

          ctx.fillStyle = 'rgba(148, 163, 184, 0.65)';
          const lbl = f >= 1000 ? `${f / 1000}k` : `${f}`;
          ctx.fillText(lbl, x, padT + plotH + 14);
        }

        const stepDb = cfg.gridDensity === 'high' ? 10 : 15;
        ctx.textAlign = 'right';
        for (let db = Math.ceil(cfg.minDb / stepDb) * stepDb; db <= cfg.maxDb; db += stepDb) {
          const y = dbToY(db);
          ctx.strokeStyle =
            db === 0 ? 'rgba(248, 250, 252, 0.25)' : 'rgba(148, 163, 184, 0.12)';
          ctx.beginPath();
          ctx.moveTo(padL, y);
          ctx.lineTo(padL + plotW, y);
          ctx.stroke();

          ctx.fillStyle = 'rgba(148, 163, 184, 0.65)';
          ctx.fillText(`${db}`, padL - 6, y + 3);
        }
      };

      // ============================
      // 1. SPECTRUM ANALYZER
      // ============================
      if (visType === 'spectrum') {
        drawFreqGrid();

        if (postAnalyser) {
          const bins = postAnalyser.frequencyBinCount;
          if (postFreqBuf.length !== bins) {
            postFreqBuf = new Float32Array(bins);
            preFreqBuf = new Float32Array(bins);
          }
          postAnalyser.getFloatFrequencyData(postFreqBuf);
          if ((cfg.showPreSpectrum || cfg.spectrumMode === 'pre_post') && preAnalyser) {
            preAnalyser.getFloatFrequencyData(preFreqBuf);
          }

          const nyquist = sampleRate / 2;
          const pointsCount = Math.min(360, Math.floor(plotW));

          const getDbAtFreq = (arr: Float32Array, f: number) => {
            const binFloat = (f / nyquist) * bins;
            const b0 = Math.max(0, Math.min(bins - 1, Math.floor(binFloat)));
            const b1 = Math.max(0, Math.min(bins - 1, b0 + 1));
            const frac = binFloat - b0;
            const raw = arr[b0] * (1 - frac) + arr[b1] * frac;
            const slopeOffset =
              cfg.slopeDbOct > 0 ? cfg.slopeDbOct * Math.log2(Math.max(20, f) / 1000) : 0;
            return (Number.isFinite(raw) ? raw : -120) + slopeOffset;
          };

          // Pre-EQ Spectrum Ghost
          if (cfg.showPreSpectrum || cfg.spectrumMode === 'pre_post') {
            ctx.beginPath();
            for (let i = 0; i <= pointsCount; i++) {
              const x = padL + (i / pointsCount) * plotW;
              const f = xToFreq(x);
              const db = getDbAtFreq(preFreqBuf, f);
              const y = dbToY(db);
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.strokeStyle = 'rgba(148, 163, 184, 0.52)';
            ctx.lineWidth = 1.25;
            ctx.setLineDash([4, 3]);
            ctx.stroke();
            ctx.setLineDash([]);
          }

          // Bars mode
          if (cfg.spectrumMode === 'bars') {
            const barCount = Math.min(96, Math.floor(plotW / 5));
            const barW = plotW / barCount - 1.5;
            for (let i = 0; i < barCount; i++) {
              const x = padL + (i / barCount) * plotW;
              const f = xToFreq(x + barW * 0.5);
              const db = getDbAtFreq(postFreqBuf, f);
              if (db > peakHoldRef.current[i]) peakHoldRef.current[i] = db;
              else peakHoldRef.current[i] = Math.max(cfg.minDb, peakHoldRef.current[i] - cfg.peakDecay);

              const y = dbToY(db);
              const h = padT + plotH - y;
              const grad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
              grad.addColorStop(0, colors.peak);
              grad.addColorStop(0.5, colors.primary);
              grad.addColorStop(1, colors.secondary);
              ctx.fillStyle = grad;
              ctx.fillRect(x, y, Math.max(2, barW), Math.max(0, h));

              if (cfg.peakHold) {
                const py = dbToY(peakHoldRef.current[i]);
                ctx.fillStyle = colors.peak;
                ctx.fillRect(x, py - 1.5, Math.max(2, barW), 2);
              }
            }
          } else {
            // Curve / Filled / Pre-Post
            ctx.beginPath();
            const ys: number[] = [];
            for (let i = 0; i <= pointsCount; i++) {
              const x = padL + (i / pointsCount) * plotW;
              const f = xToFreq(x);
              const db = getDbAtFreq(postFreqBuf, f);
              if (db > peakHoldRef.current[i]) peakHoldRef.current[i] = db;
              else peakHoldRef.current[i] = Math.max(cfg.minDb, peakHoldRef.current[i] - cfg.peakDecay);

              const y = dbToY(db);
              ys.push(y);
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }

            if (cfg.spectrumMode === 'filled' || cfg.spectrumMode === 'pre_post') {
              ctx.save();
              ctx.lineTo(padL + plotW, padT + plotH);
              ctx.lineTo(padL, padT + plotH);
              ctx.closePath();
              const grad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
              grad.addColorStop(0, colors.fillTop);
              grad.addColorStop(1, colors.fillBottom);
              ctx.fillStyle = grad;
              ctx.fill();
              ctx.restore();
            }

            ctx.beginPath();
            for (let i = 0; i <= pointsCount; i++) {
              const x = padL + (i / pointsCount) * plotW;
              if (i === 0) ctx.moveTo(x, ys[i]);
              else ctx.lineTo(x, ys[i]);
            }
            ctx.strokeStyle = colors.primary;
            ctx.lineWidth = cfg.lineWidth;
            ctx.stroke();

            if (cfg.peakHold) {
              ctx.beginPath();
              for (let i = 0; i <= pointsCount; i++) {
                const x = padL + (i / pointsCount) * plotW;
                const py = dbToY(peakHoldRef.current[i]);
                if (i === 0) ctx.moveTo(x, py);
                else ctx.lineTo(x, py);
              }
              ctx.strokeStyle = colors.peak;
              ctx.lineWidth = 1;
              ctx.globalAlpha = 0.72;
              ctx.stroke();
              ctx.globalAlpha = 1;
            }
          }
        }
      }

      // ============================
      // 2. WATERFALL SPECTROGRAM
      // ============================
      else if (visType === 'spectrogram') {
        if (!waterfallRef.current) {
          waterfallRef.current = document.createElement('canvas');
        }
        const wf = waterfallRef.current;
        const wInt = Math.max(32, Math.floor(plotW));
        const hInt = Math.max(32, Math.floor(plotH));
        if (wf.width !== wInt || wf.height !== hInt) {
          wf.width = wInt;
          wf.height = hInt;
          const wctx = wf.getContext('2d');
          if (wctx) {
            wctx.fillStyle = '#070a10';
            wctx.fillRect(0, 0, wInt, hInt);
          }
        }

        const wctx = wf.getContext('2d');
        if (wctx && postAnalyser) {
          const bins = postAnalyser.frequencyBinCount;
          if (postFreqBuf.length !== bins) postFreqBuf = new Float32Array(bins);
          postAnalyser.getFloatFrequencyData(postFreqBuf);

          const speed = cfg.waterfallSpeed || 2;
          // Shift existing spectrogram down by speed pixels
          wctx.drawImage(wf, 0, 0, wInt, hInt - speed, 0, speed, wInt, hInt - speed);

          const rowImg = wctx.createImageData(wInt, speed);
          const nyquist = sampleRate / 2;
          const dbSpan = Math.max(12, cfg.maxDb - cfg.minDb);

          for (let x = 0; x < wInt; x++) {
            const normX = x / wInt;
            const freq =
              cfg.freqScale === 'linear'
                ? cfg.minFreq + normX * (cfg.maxFreq - cfg.minFreq)
                : cfg.minFreq * Math.pow(cfg.maxFreq / cfg.minFreq, normX);
            const bin = Math.min(bins - 1, Math.max(0, Math.floor((freq / nyquist) * bins)));
            const slopeOffset =
              cfg.slopeDbOct > 0 ? cfg.slopeDbOct * Math.log2(Math.max(20, freq) / 1000) : 0;
            const db = (Number.isFinite(postFreqBuf[bin]) ? postFreqBuf[bin] : -120) + slopeOffset;
            const level = Math.max(0, Math.min(1, (db - cfg.minDb) / dbSpan));
            const [r, g, b] = sampleHeatmapColor(level, cfg.palette);

            for (let row = 0; row < speed; row++) {
              const idx = (row * wInt + x) * 4;
              rowImg.data[idx] = r;
              rowImg.data[idx + 1] = g;
              rowImg.data[idx + 2] = b;
              rowImg.data[idx + 3] = 255;
            }
          }
          wctx.putImageData(rowImg, 0, 0);
        }

        ctx.drawImage(wf, padL, padT, plotW, plotH);
        drawFreqGrid();
      }

      // ============================
      // 3. PRECISION OSCILLOSCOPE
      // ============================
      else if (visType === 'oscilloscope') {
        if (cfg.showGrid) {
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
          ctx.lineWidth = 1;
          const divX = cfg.gridDensity === 'high' ? 12 : 8;
          const divY = cfg.gridDensity === 'high' ? 8 : 4;
          for (let i = 0; i <= divX; i++) {
            const x = padL + (i / divX) * plotW;
            ctx.beginPath();
            ctx.moveTo(x, padT);
            ctx.lineTo(x, padT + plotH);
            ctx.stroke();
          }
          for (let j = 0; j <= divY; j++) {
            const y = padT + (j / divY) * plotH;
            ctx.beginPath();
            ctx.moveTo(padL, y);
            ctx.lineTo(padL + plotW, y);
            ctx.stroke();
          }
          ctx.strokeStyle = 'rgba(248, 250, 252, 0.25)';
          ctx.beginPath();
          ctx.moveTo(padL, padT + plotH * 0.5);
          ctx.lineTo(padL + plotW, padT + plotH * 0.5);
          ctx.stroke();
        }

        if (eng) {
          const n = eng.postAnalyserL.fftSize;
          if (timeBufL.length !== n) {
            timeBufL = new Float32Array(n);
            timeBufR = new Float32Array(n);
          }
          eng.postAnalyserL.getFloatTimeDomainData(timeBufL);
          eng.postAnalyserR.getFloatTimeDomainData(timeBufR);

          // Rising zero-crossing trigger
          let triggerIdx = 0;
          if (cfg.oscTrigger) {
            const searchLimit = Math.floor(n * 0.5);
            for (let i = 1; i < searchLimit; i++) {
              if (timeBufL[i - 1] < 0 && timeBufL[i] >= 0) {
                triggerIdx = i;
                break;
              }
            }
          }

          const windowSamples = Math.max(64, Math.floor((n - triggerIdx) / cfg.oscZoomX));
          const midY = padT + plotH * 0.5;
          const scaleY = (plotH * 0.45) * cfg.oscZoomY;

          const drawChannel = (getVal: (i: number) => number, strokeColor: string, alpha = 1) => {
            ctx.beginPath();
            const pts = Math.min(windowSamples, Math.floor(plotW * 1.5));
            for (let p = 0; p < pts; p++) {
              const sIdx = triggerIdx + Math.floor((p / pts) * windowSamples);
              const x = padL + (p / (pts - 1)) * plotW;
              const y = midY - getVal(sIdx) * scaleY;
              if (p === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.strokeStyle = strokeColor;
            ctx.lineWidth = cfg.lineWidth;
            ctx.globalAlpha = alpha;
            ctx.stroke();
            ctx.globalAlpha = 1;
          };

          if (cfg.oscChannels === 'stereo') {
            drawChannel((i) => timeBufR[i], colors.secondary, 0.72);
            drawChannel((i) => timeBufL[i], colors.primary, 1);
          } else if (cfg.oscChannels === 'mid_side') {
            drawChannel((i) => (timeBufL[i] - timeBufR[i]) * 0.5, colors.phase, 0.8);
            drawChannel((i) => (timeBufL[i] + timeBufR[i]) * 0.5, colors.primary, 1);
          } else if (cfg.oscChannels === 'left') {
            drawChannel((i) => timeBufL[i], colors.primary, 1);
          } else {
            drawChannel((i) => timeBufR[i], colors.secondary, 1);
          }

          ctx.fillStyle = 'rgba(148, 163, 184, 0.7)';
          ctx.font = '10px "JetBrains Mono", monospace';
          ctx.textAlign = 'left';
          ctx.fillText(
            `${((windowSamples / sampleRate) * 1000).toFixed(1)} ms / развёртка`,
            padL + 6,
            padT + plotH + 14
          );
        }
      }

      // ============================
      // 4. STEREO VECTORSCOPE / GONIOMETER
      // ============================
      else if (visType === 'vectorscope') {
        const cx = padL + plotW * 0.5;
        const cy = padT + plotH * 0.5;
        const radius = Math.min(plotW, plotH) * 0.44;

        if (cfg.showGrid) {
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
          ctx.lineWidth = 1;
          for (const rFrac of [0.33, 0.66, 1.0]) {
            ctx.beginPath();
            ctx.arc(cx, cy, radius * rFrac, 0, Math.PI * 2);
            ctx.stroke();
          }

          const angle = cfg.vectorRotation45 ? Math.PI / 4 : 0;
          const drawAxis = (a: number, labelA: string, labelB: string) => {
            const dx = Math.cos(a) * radius;
            const dy = Math.sin(a) * radius;
            ctx.beginPath();
            ctx.moveTo(cx - dx, cy - dy);
            ctx.lineTo(cx + dx, cy + dy);
            ctx.stroke();
            ctx.fillStyle = 'rgba(148, 163, 184, 0.75)';
            ctx.font = '10px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.fillText(labelA, cx + dx * 1.12, cy + dy * 1.12 + 3);
            ctx.fillText(labelB, cx - dx * 1.12, cy - dy * 1.12 + 3);
          };

          drawAxis(-Math.PI / 2 + angle, cfg.vectorRotation45 ? 'M' : '+L', cfg.vectorRotation45 ? '-M' : '-L');
          drawAxis(angle, cfg.vectorRotation45 ? '+S' : '+R', cfg.vectorRotation45 ? '-S' : '-R');
        }

        if (eng) {
          const n = Math.min(2048, eng.postAnalyserL.fftSize);
          if (timeBufL.length !== eng.postAnalyserL.fftSize) {
            timeBufL = new Float32Array(eng.postAnalyserL.fftSize);
            timeBufR = new Float32Array(eng.postAnalyserL.fftSize);
          }
          eng.postAnalyserL.getFloatTimeDomainData(timeBufL);
          eng.postAnalyserR.getFloatTimeDomainData(timeBufR);

          if (cfg.vectorMode === 'polar') {
            ctx.beginPath();
            const step = 2;
            for (let i = 0; i < n; i += step) {
              const l = timeBufL[i];
              const r = timeBufR[i];
              const mid = (l + r) * 0.707;
              const side = (l - r) * 0.707;
              const amp = Math.min(1, Math.sqrt(l * l + r * r));
              const theta = Math.atan2(side, Math.abs(mid) + 0.0001);
              const px = cx + Math.sin(theta) * amp * radius;
              const py = cy - Math.cos(theta) * amp * radius * 0.9;
              if (i === 0) ctx.moveTo(px, py);
              else ctx.lineTo(px, py);
            }
            ctx.strokeStyle = colors.primary;
            ctx.lineWidth = Math.max(1, cfg.lineWidth * 0.8);
            ctx.globalAlpha = 0.75;
            ctx.stroke();
            ctx.globalAlpha = 1;
          } else {
            ctx.fillStyle = colors.primary;
            for (let i = 0; i < n; i += 2) {
              const l = timeBufL[i];
              const r = timeBufR[i];
              let xVal = l;
              let yVal = r;
              if (cfg.vectorRotation45) {
                xVal = (l - r) * 0.7071;
                yVal = (l + r) * 0.7071;
              }
              const px = cx + xVal * radius;
              const py = cy - yVal * radius;
              ctx.fillRect(px, py, cfg.lineWidth, cfg.lineWidth);
            }
          }

          // Live Correlation Meter Bar at bottom
          const corr = eng.telemetry.correlation;
          const barW = Math.min(240, plotW * 0.7);
          const barX = cx - barW * 0.5;
          const barY = height - 18;
          ctx.fillStyle = 'rgba(30, 41, 59, 0.8)';
          ctx.fillRect(barX, barY, barW, 6);
          const normCorr = (corr + 1) * 0.5;
          ctx.fillStyle = corr < 0 ? '#ef4444' : corr < 0.25 ? '#f59e0b' : colors.primary;
          ctx.fillRect(barX + barW * 0.5, barY, (normCorr - 0.5) * barW, 6);
          ctx.fillStyle = 'rgba(148, 163, 184, 0.8)';
          ctx.font = '10px "JetBrains Mono", monospace';
          ctx.textAlign = 'center';
          ctx.fillText(`Корреляция: ${corr >= 0 ? '+' : ''}${corr.toFixed(2)}`, cx, barY - 4);
        }
      }

      // ============================
      // 5. ANALOG VU / PPM & LUFS RADAR
      // ============================
      else if (visType === 'vu_lufs') {
        const tel = eng?.telemetry || {
          peakL: -96,
          peakR: -96,
          rmsL: -96,
          rmsR: -96,
          truePeakMax: -96,
          momentaryLufs: -96,
          shortTermLufs: -96,
          integratedLufs: -96,
          lra: 0,
          crestFactorDb: 0,
          correlation: 1,
          stereoBalance: 0,
          gainReductionDb: 0,
        };

        const coeff =
          cfg.vuBallistics === 'fast'
            ? 0.45
            : cfg.vuBallistics === 'ppm'
            ? 0.25
            : 0.12;
        const targetL = cfg.vuBallistics === 'fast' ? tel.peakL : tel.rmsL;
        const targetR = cfg.vuBallistics === 'fast' ? tel.peakR : tel.rmsR;
        vuNeedleRef.current.l += (targetL - vuNeedleRef.current.l) * coeff;
        vuNeedleRef.current.r += (targetR - vuNeedleRef.current.r) * coeff;

        const meterAreaW = Math.min(plotW * 0.58, 420);
        const singleW = (meterAreaW - 12) / 2;
        const meterH = Math.min(plotH * 0.72, 170);

        const drawNeedleMeter = (mx: number, my: number, mw: number, mh: number, db: number, chLabel: string) => {
          ctx.fillStyle = '#14110e';
          ctx.strokeStyle = 'rgba(234, 179, 8, 0.35)';
          ctx.lineWidth = 1;
          ctx.fillRect(mx, my, mw, mh);
          ctx.strokeRect(mx, my, mw, mh);

          // Warm analog backlight gradient
          const bg = ctx.createRadialGradient(mx + mw * 0.5, my + mh * 0.85, 8, mx + mw * 0.5, my + mh * 0.5, mw * 0.7);
          bg.addColorStop(0, 'rgba(251, 191, 36, 0.16)');
          bg.addColorStop(1, 'rgba(20, 17, 14, 0)');
          ctx.fillStyle = bg;
          ctx.fillRect(mx, my, mw, mh);

          const pivotX = mx + mw * 0.5;
          const pivotY = my + mh * 0.92;
          const arcR = Math.min(mw * 0.44, mh * 0.74);

          // Arc scale -20 .. +3 dB (mapped from -36..0 dBFS)
          const minA = -Math.PI * 0.78;
          const maxA = -Math.PI * 0.22;
          const redStart = minA + 0.76 * (maxA - minA);

          ctx.lineWidth = 2.5;
          ctx.strokeStyle = 'rgba(245, 239, 230, 0.6)';
          ctx.beginPath();
          ctx.arc(pivotX, pivotY, arcR, minA, redStart);
          ctx.stroke();

          ctx.strokeStyle = '#ef4444';
          ctx.beginPath();
          ctx.arc(pivotX, pivotY, arcR, redStart, maxA);
          ctx.stroke();

          // Ticks
          const marks = [-30, -20, -10, -5, -3, 0];
          ctx.font = '9px "JetBrains Mono", monospace';
          ctx.textAlign = 'center';
          for (const m of marks) {
            const frac = (m + 36) / 36;
            const a = minA + frac * (maxA - minA);
            const x1 = pivotX + Math.cos(a) * (arcR - 5);
            const y1 = pivotY + Math.sin(a) * (arcR - 5);
            const x2 = pivotX + Math.cos(a) * (arcR + 3);
            const y2 = pivotY + Math.sin(a) * (arcR + 3);
            ctx.strokeStyle = m >= -3 ? '#ef4444' : 'rgba(245, 239, 230, 0.55)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(x1, y1);
            ctx.lineTo(x2, y2);
            ctx.stroke();
            ctx.fillStyle = m >= -3 ? '#fca5a5' : 'rgba(245, 239, 230, 0.75)';
            ctx.fillText(`${m}`, pivotX + Math.cos(a) * (arcR - 14), pivotY + Math.sin(a) * (arcR - 14) + 3);
          }

          // Needle
          const clampedFrac = Math.max(0, Math.min(1, (db + 36) / 36));
          const needleA = minA + clampedFrac * (maxA - minA);
          ctx.strokeStyle = '#fef3c7';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.moveTo(pivotX, pivotY);
          ctx.lineTo(pivotX + Math.cos(needleA) * (arcR + 2), pivotY + Math.sin(needleA) * (arcR + 2));
          ctx.stroke();

          ctx.fillStyle = '#eab308';
          ctx.beginPath();
          ctx.arc(pivotX, pivotY, 4, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = 'rgba(245, 239, 230, 0.85)';
          ctx.font = '11px "JetBrains Mono", monospace';
          ctx.textAlign = 'left';
          ctx.fillText(chLabel, mx + 8, my + 16);
          ctx.textAlign = 'right';
          ctx.fillText(`${db > -90 ? db.toFixed(1) : '-∞'} dB`, mx + mw - 8, my + 16);
        };

        const startY = padT + Math.max(4, (plotH - meterH) * 0.4);
        drawNeedleMeter(padL, startY, singleW, meterH, vuNeedleRef.current.l, 'VU L');
        drawNeedleMeter(padL + singleW + 10, startY, singleW, meterH, vuNeedleRef.current.r, 'VU R');

        // Right-side LUFS & Loudness Telemetry Table
        const statsX = padL + meterAreaW + 18;
        const statsW = Math.max(120, plotW - meterAreaW - 18);
        if (statsW > 95) {
          const rows = [
            {k: 'Momentary', v: `${tel.momentaryLufs > -80 ? tel.momentaryLufs.toFixed(1) : '-∞'} LUFS`},
            {k: 'Short-Term', v: `${tel.shortTermLufs > -80 ? tel.shortTermLufs.toFixed(1) : '-∞'} LUFS`},
            {k: 'Integrated', v: `${tel.integratedLufs > -80 ? tel.integratedLufs.toFixed(1) : '-∞'} LUFS`},
            {k: 'True Peak', v: `${tel.truePeakMax > -80 ? tel.truePeakMax.toFixed(2) : '-∞'} dBTP`},
            {k: 'Crest Factor', v: `${tel.crestFactorDb.toFixed(1)} dB`},
            {k: 'Gain Red.', v: `-${tel.gainReductionDb.toFixed(1)} dB`},
          ];

          ctx.font = '11px "JetBrains Mono", monospace';
          rows.forEach((row, idx) => {
            const ry = padT + 18 + idx * 24;
            if (ry > height - 14) return;
            ctx.fillStyle = 'rgba(148, 163, 184, 0.75)';
            ctx.textAlign = 'left';
            ctx.fillText(row.k, statsX, ry);
            ctx.fillStyle =
              row.k === 'True Peak' && tel.truePeakMax > -0.3
                ? '#ef4444'
                : colors.primary;
            ctx.textAlign = 'right';
            ctx.fillText(row.v, statsX + statsW - 4, ry);
          });

          // Target LUFS delta bar
          const barY = padT + 18 + rows.length * 24 + 4;
          if (barY < height - 16) {
            const delta = tel.shortTermLufs - cfg.vuTargetLufs;
            ctx.fillStyle = 'rgba(148, 163, 184, 0.7)';
            ctx.textAlign = 'left';
            ctx.fillText(`Цель: ${cfg.vuTargetLufs} LUFS (Δ ${delta >= 0 ? '+' : ''}${delta.toFixed(1)})`, statsX, barY);
          }
        }
      }

      // ============================
      // 6. EQ TRANSFER & PHASE RESPONSE
      // ============================
      else if (visType === 'eq_phase') {
        drawFreqGrid();

        const N = 220;
        const freqs = new Float32Array(N);
        for (let i = 0; i < N; i++) {
          freqs[i] = xToFreq(padL + (i / (N - 1)) * plotW);
        }
        const {magDb, phaseDeg} = evaluateCombinedEQResponse(bands, freqs, sampleRate);

        const magToY = (db: number) => {
          const norm = (db + 24) / 48;
          return padT + plotH * (1 - Math.max(0, Math.min(1, norm)));
        };

        // 0 dB center line
        ctx.strokeStyle = 'rgba(248, 250, 252, 0.25)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(padL, magToY(0));
        ctx.lineTo(padL + plotW, magToY(0));
        ctx.stroke();

        // Phase curve (-180 .. +180 deg)
        if (cfg.showPhaseResponse) {
          ctx.beginPath();
          for (let i = 0; i < N; i++) {
            const x = padL + (i / (N - 1)) * plotW;
            const y = padT + plotH * (1 - (phaseDeg[i] + 180) / 360);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.strokeStyle = colors.phase;
          ctx.lineWidth = 1.25;
          ctx.globalAlpha = 0.7;
          ctx.stroke();
          ctx.globalAlpha = 1;

          // Right Y-axis phase labels
          ctx.fillStyle = colors.phase;
          ctx.font = '10px "JetBrains Mono", monospace';
          ctx.textAlign = 'left';
          ctx.fillText('+180°', padL + plotW + 4, padT + 8);
          ctx.fillText('0°', padL + plotW + 4, padT + plotH * 0.5 + 3);
          ctx.fillText('-180°', padL + plotW + 4, padT + plotH);
        }

        // Magnitude curve
        ctx.beginPath();
        for (let i = 0; i < N; i++) {
          const x = padL + (i / (N - 1)) * plotW;
          const y = magToY(magDb[i]);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = colors.primary;
        ctx.lineWidth = cfg.lineWidth + 0.5;
        ctx.stroke();
      }

      // ============================
      // 7. 31-BAND 1/3-OCTAVE RTA
      // ============================
      else if (visType === 'rta_octave') {
        drawFreqGrid();
        if (postAnalyser) {
          const bins = postAnalyser.frequencyBinCount;
          if (postFreqBuf.length !== bins) postFreqBuf = new Float32Array(bins);
          postAnalyser.getFloatFrequencyData(postFreqBuf);
          const nyquist = sampleRate / 2;

          const barW = plotW / ISO_31_FREQS.length - 3;
          ISO_31_FREQS.forEach((f, idx) => {
            const fLow = f / 1.122;
            const fHigh = f * 1.122;
            const b0 = Math.max(0, Math.floor((fLow / nyquist) * bins));
            const b1 = Math.min(bins - 1, Math.ceil((fHigh / nyquist) * bins));
            let maxVal = -120;
            for (let b = b0; b <= b1; b++) {
              if (postFreqBuf[b] > maxVal) maxVal = postFreqBuf[b];
            }
            const slopeOffset =
              cfg.slopeDbOct > 0 ? cfg.slopeDbOct * Math.log2(f / 1000) : 0;
            const db = (Number.isFinite(maxVal) ? maxVal : -120) + slopeOffset;

            if (db > rtaPeakRef.current[idx]) rtaPeakRef.current[idx] = db;
            else rtaPeakRef.current[idx] = Math.max(cfg.minDb, rtaPeakRef.current[idx] - cfg.peakDecay);

            const x = padL + (idx / ISO_31_FREQS.length) * plotW + 1.5;
            const y = dbToY(db);
            const h = padT + plotH - y;

            const grad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
            grad.addColorStop(0, colors.peak);
            grad.addColorStop(0.55, colors.primary);
            grad.addColorStop(1, colors.secondary);
            ctx.fillStyle = grad;
            ctx.fillRect(x, y, Math.max(2, barW), Math.max(0, h));

            if (cfg.peakHold) {
              const py = dbToY(rtaPeakRef.current[idx]);
              ctx.fillStyle = colors.peak;
              ctx.fillRect(x, py - 1.5, Math.max(2, barW), 2);
            }
          });
        }
      }

      // ============================
      // 8. RADIAL 360° SPECTRUM RADAR
      // ============================
      else if (visType === 'radial_spectrum') {
        const cx = width * 0.5;
        const cy = height * 0.5;
        const outerR = Math.min(width, height) * 0.43;
        const innerR = outerR * 0.28;
        const spinOffset =
          ((performance.now() / 1000) * (cfg.radialSpinSpeed ?? 0.35)) % (Math.PI * 2);

        if (cfg.showGrid) {
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
          ctx.lineWidth = 1;
          for (const frac of [0.28, 0.52, 0.76, 1.0]) {
            ctx.beginPath();
            ctx.arc(cx, cy, outerR * frac, 0, Math.PI * 2);
            ctx.stroke();
          }
          for (let s = 0; s < 8; s++) {
            const a = (s / 8) * Math.PI * 2;
            ctx.beginPath();
            ctx.moveTo(cx + Math.cos(a) * innerR, cy + Math.sin(a) * innerR);
            ctx.lineTo(cx + Math.cos(a) * outerR, cy + Math.sin(a) * outerR);
            ctx.stroke();
          }
        }

        if (postAnalyser) {
          const bins = postAnalyser.frequencyBinCount;
          if (postFreqBuf.length !== bins) postFreqBuf = new Float32Array(bins);
          postAnalyser.getFloatFrequencyData(postFreqBuf);
          const nyquist = sampleRate / 2;

          const spokeCount = cfg.radialMirror ? 64 : 120;
          const totalSpokes = cfg.radialMirror ? spokeCount * 2 : spokeCount;
          const dbSpan = Math.max(12, cfg.maxDb - cfg.minDb);

          // Sub-bass energy pulse for core ring
          let bassSum = 0;
          const bassEnd = Math.min(bins - 1, Math.floor((140 / nyquist) * bins));
          for (let b = 1; b <= bassEnd; b++) {
            const normB = Math.max(0, (postFreqBuf[b] - cfg.minDb) / dbSpan);
            bassSum += normB;
          }
          const bassPulse = bassEnd > 0 ? bassSum / bassEnd : 0;

          // Inner glowing bass halo
          ctx.beginPath();
          ctx.arc(cx, cy, innerR * (0.9 + bassPulse * 0.28), 0, Math.PI * 2);
          ctx.strokeStyle = colors.secondary;
          ctx.lineWidth = 1.5;
          ctx.stroke();

          ctx.lineCap = 'round';
          for (let i = 0; i < totalSpokes; i++) {
            const halfIdx = cfg.radialMirror
              ? i < spokeCount
                ? i
                : totalSpokes - 1 - i
              : i;
            const normFreq = halfIdx / Math.max(1, (cfg.radialMirror ? spokeCount : totalSpokes) - 1);
            const freq = cfg.minFreq * Math.pow(Math.min(nyquist, cfg.maxFreq) / cfg.minFreq, normFreq);
            const bin = Math.min(bins - 1, Math.max(0, Math.floor((freq / nyquist) * bins)));
            const slopeOffset =
              cfg.slopeDbOct > 0 ? cfg.slopeDbOct * Math.log2(Math.max(20, freq) / 1000) : 0;
            const db = (Number.isFinite(postFreqBuf[bin]) ? postFreqBuf[bin] : -120) + slopeOffset;
            const level = Math.max(0, Math.min(1, (db - cfg.minDb) / dbSpan));

            if (db > peakHoldRef.current[i]) peakHoldRef.current[i] = db;
            else peakHoldRef.current[i] = Math.max(cfg.minDb, peakHoldRef.current[i] - cfg.peakDecay);
            const peakLevel = Math.max(0, Math.min(1, (peakHoldRef.current[i] - cfg.minDb) / dbSpan));

            const angle = (i / totalSpokes) * Math.PI * 2 - Math.PI / 2 + spinOffset;
            const r0 = innerR * (0.95 + bassPulse * 0.12);
            const r1 = r0 + level * (outerR - innerR);

            const [hr, hg, hb] = sampleHeatmapColor(0.25 + level * 0.75, cfg.palette);
            ctx.strokeStyle = `rgb(${hr}, ${hg}, ${hb})`;
            ctx.lineWidth = Math.max(1.2, cfg.lineWidth * 1.15);
            ctx.beginPath();
            ctx.moveTo(cx + Math.cos(angle) * r0, cy + Math.sin(angle) * r0);
            ctx.lineTo(cx + Math.cos(angle) * r1, cy + Math.sin(angle) * r1);
            ctx.stroke();

            if (cfg.peakHold && peakLevel > 0.04) {
              const rp = r0 + peakLevel * (outerR - innerR) + 3;
              ctx.fillStyle = colors.peak;
              ctx.fillRect(cx + Math.cos(angle) * rp - 1, cy + Math.sin(angle) * rp - 1, 2.2, 2.2);
            }
          }
          ctx.lineCap = 'butt';
        }
      }

      // ============================
      // 9. 3D SPECTRAL RIDGE TERRAIN
      // ============================
      else if (visType === 'waveform_3d') {
        const rowsTarget = cfg.terrainRows ?? 24;
        const tilt = cfg.terrainTilt ?? 0.55;
        const cols = 72;

        if (postAnalyser) {
          const bins = postAnalyser.frequencyBinCount;
          if (postFreqBuf.length !== bins) postFreqBuf = new Float32Array(bins);
          postAnalyser.getFloatFrequencyData(postFreqBuf);
          const nyquist = sampleRate / 2;
          const dbSpan = Math.max(12, cfg.maxDb - cfg.minDb);

          const slice = new Float32Array(cols);
          for (let c = 0; c < cols; c++) {
            const normX = c / (cols - 1);
            const freq = cfg.minFreq * Math.pow(Math.min(nyquist, cfg.maxFreq) / cfg.minFreq, normX);
            const bin = Math.min(bins - 1, Math.max(0, Math.floor((freq / nyquist) * bins)));
            const slopeOffset =
              cfg.slopeDbOct > 0 ? cfg.slopeDbOct * Math.log2(Math.max(20, freq) / 1000) : 0;
            const db = (Number.isFinite(postFreqBuf[bin]) ? postFreqBuf[bin] : -120) + slopeOffset;
            slice[c] = Math.max(0, Math.min(1, (db - cfg.minDb) / dbSpan));
          }

          terrainHistoryRef.current.unshift(slice);
          while (terrainHistoryRef.current.length > rowsTarget) {
            terrainHistoryRef.current.pop();
          }
        }

        const history = terrainHistoryRef.current;
        const topY = height * (0.18 + (1 - tilt) * 0.25);
        const bottomY = height - 16;
        const ridgeMaxH = height * 0.28;

        // Draw back-to-front so front ridges cleanly occlude back ones
        for (let r = history.length - 1; r >= 0; r--) {
          const rowData = history[r];
          if (!rowData || rowData.length === 0) continue;
          const depth = r / Math.max(1, rowsTarget - 1); // 0 = front, 1 = far back
          const perspScale = 1 - depth * 0.42;
          const baseY = bottomY - depth * (bottomY - topY);
          const rowW = (width - 32) * perspScale;
          const startX = (width - rowW) * 0.5;
          const rowCols = Math.min(cols, rowData.length);

          ctx.beginPath();
          for (let c = 0; c < rowCols; c++) {
            const x = startX + (c / (rowCols - 1)) * rowW;
            const amp = rowData[c] * ridgeMaxH * (1 - depth * 0.35);
            const y = baseY - amp;
            if (c === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }

          // Occlusion polygon fill
          ctx.save();
          ctx.lineTo(startX + rowW, baseY + 6);
          ctx.lineTo(startX, baseY + 6);
          ctx.closePath();
          ctx.fillStyle = '#070a10';
          ctx.fill();
          ctx.restore();

          // Colored ridge stroke fading into distance
          const alpha = 1 - depth * 0.72;
          const [cr, cg, cb] = sampleHeatmapColor(1 - depth * 0.75, cfg.palette);
          ctx.strokeStyle = `rgba(${cr}, ${cg}, ${cb}, ${alpha.toFixed(2)})`;
          ctx.lineWidth = Math.max(1, cfg.lineWidth * (1 - depth * 0.35));
          ctx.stroke();
        }
      }

      // ============================
      // 10. HARMONIC STEREO ORB ATTRACTOR
      // ============================
      else if (visType === 'harmonic_orb') {
        const cx = width * 0.5;
        const cy = height * 0.5;
        const radius = Math.min(width, height) * 0.4;
        const petals = cfg.orbComplexity ?? 3;
        const tSec = performance.now() / 1000;

        if (cfg.showGrid) {
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.1)';
          ctx.lineWidth = 1;
          for (const f of [0.35, 0.7, 1.0]) {
            ctx.beginPath();
            ctx.arc(cx, cy, radius * f, 0, Math.PI * 2);
            ctx.stroke();
          }
        }

        if (eng) {
          const n = Math.min(1024, eng.postAnalyserL.fftSize);
          if (timeBufL.length !== eng.postAnalyserL.fftSize) {
            timeBufL = new Float32Array(eng.postAnalyserL.fftSize);
            timeBufR = new Float32Array(eng.postAnalyserR.fftSize);
          }
          eng.postAnalyserL.getFloatTimeDomainData(timeBufL);
          eng.postAnalyserR.getFloatTimeDomainData(timeBufR);

          // Stereo RMS energy boost
          let energy = 0;
          for (let i = 0; i < n; i += 4) {
            energy += Math.abs(timeBufL[i]) + Math.abs(timeBufR[i]);
          }
          energy = Math.min(1, (energy / (n / 2)) * 2.2);

          // Harmonic Ribbon Path
          ctx.beginPath();
          const pts = 360;
          for (let i = 0; i <= pts; i++) {
            const idx = Math.floor((i / pts) * (n - 1));
            const l = timeBufL[idx];
            const r = timeBufR[idx];
            const mid = (l + r) * 0.5;
            const side = (l - r) * 0.5;

            const theta = (i / pts) * Math.PI * 2 + tSec * 0.35;
            const harmonicMod = Math.cos(theta * petals + tSec * 0.9) * (0.22 + energy * 0.18);
            const rad =
              radius * (0.48 + harmonicMod + mid * 0.52) + Math.abs(side) * radius * 0.35;

            const px = cx + Math.cos(theta) * rad;
            const py = cy + Math.sin(theta) * rad;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();

          const grad = ctx.createRadialGradient(cx, cy, radius * 0.1, cx, cy, radius * 1.1);
          grad.addColorStop(0, colors.fillTop);
          grad.addColorStop(1, colors.fillBottom);
          ctx.fillStyle = grad;
          ctx.fill();

          ctx.strokeStyle = colors.primary;
          ctx.lineWidth = cfg.lineWidth;
          ctx.stroke();

          // Counter-rotating Stereo Side Ring
          ctx.beginPath();
          for (let i = 0; i <= pts; i++) {
            const idx = Math.floor((i / pts) * (n - 1));
            const diff = timeBufL[idx] - timeBufR[idx];
            const theta = (i / pts) * Math.PI * 2 - tSec * 0.5;
            const rad = radius * (0.34 + Math.sin(theta * (petals + 1)) * 0.08 + diff * 0.4);
            const px = cx + Math.cos(theta) * rad;
            const py = cy + Math.sin(theta) * rad;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.strokeStyle = colors.secondary;
          ctx.lineWidth = Math.max(1, cfg.lineWidth * 0.75);
          ctx.globalAlpha = 0.8;
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
      }

      // Mouse Crosshair Probe
      if (mouseRef.current.active) {
        const mx = mouseRef.current.x;
        const my = mouseRef.current.y;
        if (mx >= padL && mx <= padL + plotW && my >= padT && my <= padT + plotH) {
          ctx.strokeStyle = 'rgba(248, 250, 252, 0.35)';
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(mx, padT);
          ctx.lineTo(mx, padT + plotH);
          ctx.moveTo(padL, my);
          ctx.lineTo(padL + plotW, my);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      ctx.restore();
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, []);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    mouseRef.current = {x, y, active: true};

    const width = rect.width;
    const height = rect.height;
    const padL = type === 'vectorscope' || type === 'vu_lufs' ? 12 : 42;
    const padR = type === 'eq_phase' ? 42 : 14;
    const padT = 14;
    const padB = type === 'vectorscope' || type === 'vu_lufs' ? 14 : 24;
    const plotW = Math.max(40, width - padL - padR);
    const plotH = Math.max(40, height - padT - padB);

    if (
      type === 'spectrum' ||
      type === 'spectrogram' ||
      type === 'rta_octave' ||
      type === 'eq_phase'
    ) {
      const normX = Math.max(0, Math.min(1, (x - padL) / plotW));
      const maxF = Math.min((engine?.ctx.sampleRate || 48000) * 0.49, settings.maxFreq);
      const f =
        settings.freqScale === 'linear'
          ? settings.minFreq + normX * (maxF - settings.minFreq)
          : settings.minFreq * Math.pow(maxF / settings.minFreq, normX);

      const normY = 1 - Math.max(0, Math.min(1, (y - padT) / plotH));
      const db =
        type === 'eq_phase'
          ? -24 + normY * 48
          : settings.minDb + normY * (settings.maxDb - settings.minDb);
      setHoverHud(`${formatFreq(f)} · ${db.toFixed(1)} dB`);
    } else if (type === 'oscilloscope') {
      const normY = (0.5 - Math.max(0, Math.min(1, (y - padT) / plotH))) * 2;
      setHoverHud(`Амплитуда: ${(normY / settings.oscZoomY).toFixed(3)}`);
    } else {
      setHoverHud(null);
    }
  };

  return (
    <div ref={containerRef} className="relative w-full h-full overflow-hidden">
      <canvas
        ref={canvasRef}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => {
          mouseRef.current.active = false;
          setHoverHud(null);
        }}
        className="block w-full h-full cursor-crosshair"
      />
      {hoverHud && (
        <div className="pointer-events-none absolute left-12 top-2 px-2 py-0.5 bg-black/75 border border-white/15 rounded text-[11px] font-mono tabular-nums text-slate-200">
          {hoverHud}
        </div>
      )}
    </div>
  );
};
