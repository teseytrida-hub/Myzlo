import React, {useEffect, useRef, useState} from 'react';
import {Headphones, Power, RotateCcw} from 'lucide-react';
import type {SonoraDspEngine} from '../audio/dspEngine';
import {
  clamp,
  evaluateBandResponse,
  evaluateCombinedEQResponse,
  formatFreq,
} from '../audio/dspMath';
import {createDefaultEQBands} from '../audio/vstPresets';
import type {EQBand, EQFilterType, EQRouting, EQSlope} from '../types/audio';
import {PrecisionKnob} from './PrecisionKnob';

interface ParametricEQPanelProps {
  engine: SonoraDspEngine | null;
  bands: EQBand[];
  onChangeBands: (bands: EQBand[]) => void;
  autoGainEq: boolean;
  onToggleAutoGain: () => void;
}

const FILTER_TYPES: Array<{id: EQFilterType; label: string}> = [
  {id: 'peaking', label: 'Bell (Колокол)'},
  {id: 'lowshelf', label: 'Low Shelf (НЧ полка)'},
  {id: 'highshelf', label: 'High Shelf (ВЧ полка)'},
  {id: 'lowpass', label: 'Low Pass (ФНЧ)'},
  {id: 'highpass', label: 'High Pass (ФВЧ)'},
  {id: 'notch', label: 'Notch (Режектор)'},
  {id: 'bandpass', label: 'Band Pass (Полосовой)'},
  {id: 'tilt', label: 'Tilt (Наклон АЧХ)'},
  {id: 'allpass', label: 'All Pass (Фазовый)'},
];

const ROUTINGS: Array<{id: EQRouting; label: string}> = [
  {id: 'stereo', label: 'Stereo'},
  {id: 'mid', label: 'Mid (Центр)'},
  {id: 'side', label: 'Side (Стерео)'},
  {id: 'left', label: 'Left (Л)'},
  {id: 'right', label: 'Right (П)'},
];

function freqToMusicalNote(hz: number): string {
  if (hz < 16) return '';
  const notes = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const midi = 69 + 12 * Math.log2(hz / 440);
  const rounded = Math.round(midi);
  const cents = Math.round((midi - rounded) * 100);
  const name = notes[((rounded % 12) + 12) % 12];
  const octave = Math.floor(rounded / 12) - 1;
  return `${name}${octave}${cents === 0 ? '' : cents > 0 ? ` +${cents}c` : ` ${cents}c`}`;
}

export const ParametricEQPanel: React.FC<ParametricEQPanelProps> = ({
  engine,
  bands,
  onChangeBands,
  autoGainEq,
  onToggleAutoGain,
}) => {
  const [selectedId, setSelectedId] = useState<string>(bands[1]?.id || bands[0].id);
  const [showSpectrumBg, setShowSpectrumBg] = useState(true);
  const [showPhaseOverlay, setShowPhaseOverlay] = useState(false);
  const [hoverText, setHoverText] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const draggingBandRef = useRef<string | null>(null);

  const latestRef = useRef({
    engine,
    bands,
    selectedId,
    showSpectrumBg,
    showPhaseOverlay,
  });
  latestRef.current = {engine, bands, selectedId, showSpectrumBg, showPhaseOverlay};

  const selectedBand = bands.find((b) => b.id === selectedId) || bands[0];

  const updateBand = (id: string, patch: Partial<EQBand>) => {
    onChangeBands(bands.map((b) => (b.id === id ? {...b, ...patch} : b)));
  };

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    let width = container.clientWidth || 700;
    let height = container.clientHeight || 280;
    let dpr = Math.min(2, window.devicePixelRatio || 1);

    const resize = () => {
      width = Math.max(200, container.clientWidth);
      height = Math.max(180, container.clientHeight);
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
    let postFreq = new Float32Array(4096);
    let preFreq = new Float32Array(4096);

    const draw = () => {
      rafId = requestAnimationFrame(draw);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const {
        engine: eng,
        bands: curBands,
        selectedId: selId,
        showSpectrumBg: showSpec,
        showPhaseOverlay: showPhase,
      } = latestRef.current;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.fillStyle = '#070a10';
      ctx.fillRect(0, 0, width, height);

      const padL = 42;
      const padR = 42;
      const padT = 16;
      const padB = 26;
      const plotW = Math.max(60, width - padL - padR);
      const plotH = Math.max(60, height - padT - padB);
      const minFreq = 20;
      const maxFreq = 20000;
      const minGain = -24;
      const maxGain = 24;

      const freqToX = (f: number) =>
        padL + (Math.log(clamp(f, minFreq, maxFreq) / minFreq) / Math.log(maxFreq / minFreq)) * plotW;
      const gainToY = (g: number) =>
        padT + plotH * (1 - (clamp(g, minGain, maxGain) - minGain) / (maxGain - minGain));

      // Grid
      const gridFreqs = [20, 30, 50, 80, 100, 200, 300, 500, 1000, 2000, 4000, 6000, 10000, 16000, 20000];
      ctx.lineWidth = 1;
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';

      for (const f of gridFreqs) {
        const x = freqToX(f);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.13)';
        ctx.beginPath();
        ctx.moveTo(x, padT);
        ctx.lineTo(x, padT + plotH);
        ctx.stroke();

        ctx.fillStyle = 'rgba(148, 163, 184, 0.68)';
        ctx.fillText(f >= 1000 ? `${f / 1000}k` : `${f}`, x, padT + plotH + 15);
      }

      const gridGains = [-24, -18, -12, -6, 0, 6, 12, 18, 24];
      ctx.textAlign = 'right';
      for (const g of gridGains) {
        const y = gainToY(g);
        ctx.strokeStyle = g === 0 ? 'rgba(248, 250, 252, 0.3)' : 'rgba(148, 163, 184, 0.11)';
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(padL + plotW, y);
        ctx.stroke();

        ctx.fillStyle = 'rgba(148, 163, 184, 0.68)';
        ctx.fillText(`${g > 0 ? '+' : ''}${g}`, padL - 6, y + 3);
      }

      const sr = eng?.ctx.sampleRate || 48000;

      // Live Pre & Post FFT Overlay
      if (showSpec && eng) {
        const bins = eng.postAnalyser.frequencyBinCount;
        if (postFreq.length !== bins) {
          postFreq = new Float32Array(bins);
          preFreq = new Float32Array(bins);
        }
        eng.postAnalyser.getFloatFrequencyData(postFreq);
        eng.preAnalyser.getFloatFrequencyData(preFreq);
        const nyquist = sr / 2;

        const specDbToY = (db: number) => {
          const norm = (db + 100) / 100;
          return padT + plotH * (1 - clamp(norm, 0, 1));
        };

        // Pre spectrum
        ctx.beginPath();
        const pts = 200;
        for (let i = 0; i <= pts; i++) {
          const x = padL + (i / pts) * plotW;
          const f = minFreq * Math.pow(maxFreq / minFreq, i / pts);
          const bin = Math.min(bins - 1, Math.floor((f / nyquist) * bins));
          const slope = 4.5 * Math.log2(f / 1000);
          const y = specDbToY((Number.isFinite(preFreq[bin]) ? preFreq[bin] : -100) + slope);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
        ctx.lineWidth = 1;
        ctx.stroke();

        // Post spectrum filled
        ctx.beginPath();
        for (let i = 0; i <= pts; i++) {
          const x = padL + (i / pts) * plotW;
          const f = minFreq * Math.pow(maxFreq / minFreq, i / pts);
          const bin = Math.min(bins - 1, Math.floor((f / nyquist) * bins));
          const slope = 4.5 * Math.log2(f / 1000);
          const y = specDbToY((Number.isFinite(postFreq[bin]) ? postFreq[bin] : -100) + slope);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.lineTo(padL + plotW, padT + plotH);
        ctx.lineTo(padL, padT + plotH);
        ctx.closePath();
        ctx.fillStyle = 'rgba(6, 182, 212, 0.14)';
        ctx.fill();
      }

      // Compute exact EQ Curve
      const N = 260;
      const freqs = new Float32Array(N);
      for (let i = 0; i < N; i++) {
        freqs[i] = minFreq * Math.pow(maxFreq / minFreq, i / (N - 1));
      }

      // Selected Band Bell Fill
      const selBand = curBands.find((b) => b.id === selId);
      if (selBand && selBand.enabled) {
        const {magDb: bMag} = evaluateBandResponse(selBand, freqs, sr);
        const zeroY = gainToY(0);
        ctx.beginPath();
        ctx.moveTo(padL, zeroY);
        for (let i = 0; i < N; i++) {
          const x = padL + (i / (N - 1)) * plotW;
          ctx.lineTo(x, gainToY(bMag[i]));
        }
        ctx.lineTo(padL + plotW, zeroY);
        ctx.closePath();
        ctx.fillStyle = `${selBand.color}28`;
        ctx.fill();
        ctx.strokeStyle = selBand.color;
        ctx.lineWidth = 1.25;
        ctx.stroke();
      }

      const {magDb, phaseDeg} = evaluateCombinedEQResponse(curBands, freqs, sr);

      if (showPhase) {
        ctx.beginPath();
        for (let i = 0; i < N; i++) {
          const x = padL + (i / (N - 1)) * plotW;
          const y = padT + plotH * (1 - (phaseDeg[i] + 180) / 360);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.65)';
        ctx.lineWidth = 1.25;
        ctx.setLineDash([4, 3]);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = 'rgba(245, 158, 11, 0.85)';
        ctx.textAlign = 'left';
        ctx.fillText('+180°', padL + plotW + 5, padT + 8);
        ctx.fillText('0°', padL + plotW + 5, padT + plotH * 0.5 + 3);
        ctx.fillText('-180°', padL + plotW + 5, padT + plotH);
      }

      // Total Combined EQ Curve
      ctx.beginPath();
      for (let i = 0; i < N; i++) {
        const x = padL + (i / (N - 1)) * plotW;
        const y = gainToY(magDb[i]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 2.2;
      ctx.stroke();

      // Band Control Nodes
      curBands.forEach((b, index) => {
        const bx = freqToX(b.freq);
        const by =
          b.type === 'highpass' || b.type === 'lowpass' || b.type === 'allpass' || b.type === 'notch'
            ? gainToY(0)
            : gainToY(b.gain);
        const isSel = b.id === selId;

        ctx.save();
        ctx.globalAlpha = b.enabled ? 1 : 0.35;

        if (isSel) {
          ctx.beginPath();
          ctx.arc(bx, by, 13, 0, Math.PI * 2);
          ctx.strokeStyle = b.color;
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }

        ctx.beginPath();
        ctx.arc(bx, by, isSel ? 9 : 7.5, 0, Math.PI * 2);
        ctx.fillStyle = b.enabled ? b.color : '#334155';
        ctx.fill();
        ctx.strokeStyle = '#090c11';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 9px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${index + 1}`, bx, by + 0.5);
        ctx.restore();
      });

      ctx.restore();
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, []);

  const canvasCoordsToValues = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return {freq: 1000, gain: 0};
    const rect = canvas.getBoundingClientRect();
    const padL = 42;
    const padR = 42;
    const padT = 16;
    const padB = 26;
    const plotW = Math.max(60, rect.width - padL - padR);
    const plotH = Math.max(60, rect.height - padT - padB);

    const x = clamp(clientX - rect.left - padL, 0, plotW);
    const y = clamp(clientY - rect.top - padT, 0, plotH);

    const freq = 20 * Math.pow(20000 / 20, x / plotW);
    const gain = 24 - (y / plotH) * 48;
    return {
      freq: Math.round(clamp(freq, 20, 20000)),
      gain: Number(clamp(gain, -24, 24).toFixed(1)),
      xPx: clientX - rect.left,
      yPx: clientY - rect.top,
      rect,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const {rect, xPx, yPx} = canvasCoordsToValues(e.clientX, e.clientY);
    if (!rect) return;
    const padL = 42;
    const padR = 42;
    const padT = 16;
    const padB = 26;
    const plotW = Math.max(60, rect.width - padL - padR);
    const plotH = Math.max(60, rect.height - padT - padB);

    let closestId: string | null = null;
    let closestDist = 20;

    for (const b of bands) {
      const bx = padL + (Math.log(clamp(b.freq, 20, 20000) / 20) / Math.log(1000)) * plotW;
      const gVal =
        b.type === 'highpass' || b.type === 'lowpass' || b.type === 'allpass' || b.type === 'notch'
          ? 0
          : b.gain;
      const by = padT + plotH * (1 - (gVal + 24) / 48);
      const dist = Math.hypot(xPx - bx, yPx - by);
      if (dist < closestDist) {
        closestDist = dist;
        closestId = b.id;
      }
    }

    if (closestId) {
      setSelectedId(closestId);
      draggingBandRef.current = closestId;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const {freq, gain} = canvasCoordsToValues(e.clientX, e.clientY);
    setHoverText(`${formatFreq(freq)} (${freqToMusicalNote(freq)}) · ${gain >= 0 ? '+' : ''}${gain.toFixed(1)} dB`);

    if (draggingBandRef.current) {
      const target = bands.find((b) => b.id === draggingBandRef.current);
      if (!target) return;
      const patch: Partial<EQBand> = {
        enabled: true,
        freq,
      };
      if (
        target.type !== 'highpass' &&
        target.type !== 'lowpass' &&
        target.type !== 'allpass' &&
        target.type !== 'notch'
      ) {
        patch.gain = gain;
      }
      updateBand(draggingBandRef.current, patch);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (draggingBandRef.current) {
      draggingBandRef.current = null;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const {freq, gain} = canvasCoordsToValues(e.clientX, e.clientY);
    const disabled = bands.find((b) => !b.enabled);
    const target = disabled || selectedBand;
    if (target) {
      setSelectedId(target.id);
      updateBand(target.id, {
        enabled: true,
        freq,
        gain:
          target.type === 'highpass' || target.type === 'lowpass' ? 0 : gain,
      });
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    const nextQ = clamp(Number((selectedBand.q * factor).toFixed(2)), 0.1, 24);
    updateBand(selectedBand.id, {q: nextQ});
  };

  return (
    <div className="flex flex-col h-auto lg:h-full lg:min-h-0 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-md overflow-hidden">
      {/* EQ Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 sm:px-3 py-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="flex items-center gap-3">
          <span className="text-xs font-semibold text-[var(--text-primary)] whitespace-nowrap">
            12-Полосный M/S Эквалайзер
          </span>
          <span className="text-xs text-[var(--text-muted)] hidden xl:inline whitespace-nowrap">
            Тяните точки на графике · Колесо мыши — Q · Двойной клик — новая полоса
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => setShowSpectrumBg((v) => !v)}
            className={`px-2 sm:px-2.5 py-1 text-[11px] sm:text-xs rounded border transition-colors whitespace-nowrap ${
              showSpectrumBg
                ? 'bg-[var(--accent-muted)] border-[var(--accent)] text-[var(--text-primary)]'
                : 'bg-[var(--bg-panel)] border-[var(--border-hairline)] text-[var(--text-secondary)]'
            }`}
          >
            Спектр
          </button>

          <button
            type="button"
            onClick={() => setShowPhaseOverlay((v) => !v)}
            className={`px-2 sm:px-2.5 py-1 text-[11px] sm:text-xs rounded border transition-colors whitespace-nowrap ${
              showPhaseOverlay
                ? 'bg-[var(--accent-muted)] border-[var(--accent)] text-[var(--text-primary)]'
                : 'bg-[var(--bg-panel)] border-[var(--border-hairline)] text-[var(--text-secondary)]'
            }`}
          >
            Фаза (°)
          </button>

          <button
            type="button"
            onClick={onToggleAutoGain}
            className={`px-2 sm:px-2.5 py-1 text-[11px] sm:text-xs rounded border transition-colors whitespace-nowrap ${
              autoGainEq
                ? 'bg-[var(--accent)] text-[var(--accent-contrast)] border-[var(--accent)] font-medium'
                : 'bg-[var(--bg-panel)] border-[var(--border-hairline)] text-[var(--text-secondary)]'
            }`}
          >
            Auto-Gain
          </button>

          <button
            type="button"
            onClick={() => onChangeBands(createDefaultEQBands())}
            className="flex items-center gap-1 px-2 sm:px-2.5 py-1 text-[11px] sm:text-xs rounded border border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Сброс</span>
          </button>
        </div>
      </div>

      {/* Interactive EQ Canvas */}
      <div ref={containerRef} className="relative flex-1 min-h-[230px] sm:min-h-[280px] lg:min-h-[210px]">
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onDoubleClick={handleDoubleClick}
          onWheel={handleWheel}
          onMouseLeave={() => setHoverText(null)}
          className="block w-full h-full cursor-crosshair touch-none"
        />
        {hoverText && (
          <div className="pointer-events-none absolute left-12 top-2 px-2 py-0.5 bg-black/75 border border-white/15 rounded text-[11px] font-mono tabular-nums text-slate-200">
            {hoverText}
          </div>
        )}
      </div>

      {/* Band Selector Strip (1..12) */}
      <div className="flex items-center gap-1 px-3 py-1.5 bg-[var(--bg-surface)] border-t border-b border-[var(--border-hairline)] overflow-x-auto">
        {bands.map((b, i) => {
          const active = b.id === selectedBand.id;
          return (
            <button
              key={b.id}
              type="button"
              onClick={() => setSelectedId(b.id)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-mono tabular-nums border transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-[var(--bg-elevated)] border-[var(--accent)] text-[var(--text-primary)]'
                  : 'bg-[var(--bg-panel)] border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              } ${!b.enabled ? 'opacity-50' : ''}`}
            >
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{backgroundColor: b.color}}
              />
              <span>B{i + 1}</span>
              <span className="text-[10px] text-[var(--text-muted)]">
                {b.freq >= 1000 ? `${(b.freq / 1000).toFixed(1)}k` : `${Math.round(b.freq)}`}
              </span>
            </button>
          );
        })}
      </div>

      {/* Selected Band Precision Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 px-3 sm:px-4 py-3 bg-[var(--bg-panel)]">
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-3 sm:gap-4 w-full lg:w-auto">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => updateBand(selectedBand.id, {enabled: !selectedBand.enabled})}
              className={`flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium border transition-colors ${
                selectedBand.enabled
                  ? 'bg-[var(--accent)] text-[var(--accent-contrast)] border-[var(--accent)]'
                  : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-hairline)]'
              }`}
            >
              <Power className="w-3.5 h-3.5" />
              <span>{selectedBand.enabled ? 'Вкл' : 'Выкл'}</span>
            </button>

            <button
              type="button"
              onClick={() =>
                onChangeBands(
                  bands.map((b) =>
                    b.id === selectedBand.id ? {...b, solo: !b.solo} : {...b, solo: false}
                  )
                )
              }
              className={`flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium border transition-colors ${
                selectedBand.solo
                  ? 'bg-[var(--warn)] text-black border-[var(--warn)]'
                  : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-hairline)]'
              }`}
              title="Прослушать изолированную полосу частот"
            >
              <Headphones className="w-3.5 h-3.5" />
              <span>Соло полосы</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 w-full sm:w-auto">
            <div>
              <label className="block text-[10px] text-[var(--text-muted)] mb-1">
                Тип фильтра
              </label>
              <select
                value={selectedBand.type}
                onChange={(e) =>
                  updateBand(selectedBand.id, {type: e.target.value as EQFilterType})
                }
                className="w-full bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded px-2 py-1.5 sm:py-1 text-xs text-[var(--text-primary)]"
              >
                {FILTER_TYPES.map((ft) => (
                  <option key={ft.id} value={ft.id}>
                    {ft.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[10px] text-[var(--text-muted)] mb-1">
                Канал (M/S & L/R)
              </label>
              <select
                value={selectedBand.routing}
                onChange={(e) =>
                  updateBand(selectedBand.id, {routing: e.target.value as EQRouting})
                }
                className="w-full bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded px-2 py-1.5 sm:py-1 text-xs text-[var(--text-primary)]"
              >
                {ROUTINGS.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[10px] text-[var(--text-muted)] mb-1">
                Крутизна (Slope)
              </label>
              <select
                value={selectedBand.slope}
                disabled={selectedBand.type !== 'lowpass' && selectedBand.type !== 'highpass'}
                onChange={(e) =>
                  updateBand(selectedBand.id, {slope: Number(e.target.value) as EQSlope})
                }
                className="w-full bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded px-2 py-1.5 sm:py-1 text-xs font-mono text-[var(--text-primary)] disabled:opacity-40"
              >
                <option value={12}>12 dB/oct</option>
                <option value={24}>24 dB/oct</option>
                <option value={36}>36 dB/oct</option>
                <option value={48}>48 dB/oct</option>
              </select>
            </div>
          </div>
        </div>

        {/* Rotary Knobs */}
        <div className="flex items-center justify-around sm:justify-start gap-4 w-full lg:w-auto pt-2 lg:pt-0 border-t lg:border-t-0 border-[var(--border-hairline)]">
          <PrecisionKnob
            label="Частота"
            value={selectedBand.freq}
            min={20}
            max={20000}
            step={1}
            defaultValue={1000}
            logScale
            decimals={0}
            formatValue={(v) => formatFreq(v)}
            onChange={(v) => updateBand(selectedBand.id, {freq: v, enabled: true})}
          />
          <PrecisionKnob
            label="Усиление"
            value={selectedBand.gain}
            min={-24}
            max={24}
            step={0.1}
            defaultValue={0}
            bipolar
            unit="dB"
            decimals={1}
            onChange={(v) => updateBand(selectedBand.id, {gain: v, enabled: true})}
          />
          <PrecisionKnob
            label="Добротность Q"
            value={selectedBand.q}
            min={0.1}
            max={24}
            step={0.05}
            defaultValue={1.0}
            logScale
            decimals={2}
            onChange={(v) => updateBand(selectedBand.id, {q: v, enabled: true})}
          />
        </div>
      </div>
    </div>
  );
};
