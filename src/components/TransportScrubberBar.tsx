import React, {useEffect, useRef, useState} from 'react';
import {
  FastForward,
  Pause,
  Play,
  Repeat,
  Rewind,
  SkipBack,
  SkipForward,
  Square,
  Volume2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {SonoraDspEngine} from '../audio/dspEngine';
import {clamp, formatTime} from '../audio/dspMath';
import type {MasterChannelState, TrackItem} from '../types/audio';

interface TransportScrubberBarProps {
  engine: SonoraDspEngine | null;
  track: TrackItem | undefined;
  isPlaying: boolean;
  currentTime: number;
  master: MasterChannelState;
  onTogglePlay: () => void;
  onStop: () => void;
  onPrevTrack: () => void;
  onNextTrack: () => void;
  onSeek: (timeSec: number) => void;
  onUpdateMaster: (patch: Partial<MasterChannelState>) => void;
}

export const TransportScrubberBar: React.FC<TransportScrubberBarProps> = ({
  engine,
  track,
  isPlaying,
  currentTime,
  master,
  onTogglePlay,
  onStop,
  onPrevTrack,
  onNextTrack,
  onSeek,
  onUpdateMaster,
}) => {
  const [zoom, setZoom] = useState(1);
  const [mobileVolumeOpen, setMobileVolumeOpen] = useState(false);
  const [meterReadout, setMeterReadout] = useState({
    peak: '-∞',
    lufs: '-∞',
    corr: '+1.00',
  });

  const waveWrapRef = useRef<HTMLDivElement>(null);
  const waveCanvasRef = useRef<HTMLCanvasElement>(null);
  const draggingWaveRef = useRef(false);

  const duration = track?.duration || 1;
  const viewDuration = duration / zoom;
  const halfView = viewDuration / 2;
  let viewStart = 0;
  if (zoom > 1) {
    viewStart = clamp(currentTime - halfView, 0, Math.max(0, duration - viewDuration));
  }
  const viewEnd = Math.min(duration, viewStart + viewDuration);

  // Sync compact telemetry readout at 12Hz
  useEffect(() => {
    const id = window.setInterval(() => {
      if (!engine) return;
      const t = engine.telemetry;
      const maxP = Math.max(t.peakL, t.peakR);
      setMeterReadout({
        peak: maxP > -80 ? maxP.toFixed(1) : '-∞',
        lufs: t.shortTermLufs > -80 ? t.shortTermLufs.toFixed(1) : '-∞',
        corr: `${t.correlation >= 0 ? '+' : ''}${t.correlation.toFixed(2)}`,
      });
    }, 85);
    return () => clearInterval(id);
  }, [engine]);

  // Draw Zoomable Waveform + Playhead + Loop A-B Region
  useEffect(() => {
    const wrap = waveWrapRef.current;
    const canvas = waveCanvasRef.current;
    if (!wrap || !canvas) return;

    const width = Math.max(160, wrap.clientWidth);
    const height = Math.max(38, wrap.clientHeight);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#070a10';
    ctx.fillRect(0, 0, width, height);

    // Loop A-B shaded region
    if (master.loopRegionEnabled && master.loopEnd > master.loopStart) {
      const lx1 = ((master.loopStart - viewStart) / (viewEnd - viewStart)) * width;
      const lx2 = ((master.loopEnd - viewStart) / (viewEnd - viewStart)) * width;
      if (lx2 >= 0 && lx1 <= width) {
        ctx.fillStyle = 'rgba(245, 158, 11, 0.16)';
        ctx.fillRect(Math.max(0, lx1), 0, Math.min(width, lx2) - Math.max(0, lx1), height);
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(lx1, 0);
        ctx.lineTo(lx1, height);
        ctx.moveTo(lx2, 0);
        ctx.lineTo(lx2, height);
        ctx.stroke();
      }
    }

    // Center zero line
    const midY = height / 2;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(width, midY);
    ctx.stroke();

    // Waveform peaks
    if (track?.peaks) {
      const peaks = track.peaks;
      const bucketCount = peaks.length / 2;
      const playFrac = (currentTime - viewStart) / (viewEnd - viewStart || 1);

      for (let x = 0; x < width; x++) {
        const tAtX = viewStart + (x / width) * (viewEnd - viewStart);
        const bucket = clamp(Math.floor((tAtX / duration) * bucketCount), 0, bucketCount - 1);
        const minV = peaks[bucket * 2];
        const maxV = peaks[bucket * 2 + 1];
        const yTop = midY - maxV * (height * 0.44);
        const yBot = midY - minV * (height * 0.44);
        const isPlayed = x / width <= playFrac;
        ctx.fillStyle = isPlayed ? '#06b6d4' : '#475569';
        ctx.fillRect(x, yTop, 1.2, Math.max(1.5, yBot - yTop));
      }
    }

    // Playhead cursor
    const px = ((currentTime - viewStart) / (viewEnd - viewStart || 1)) * width;
    if (px >= 0 && px <= width) {
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, height);
      ctx.stroke();
    }

    ctx.restore();
  }, [track, currentTime, zoom, viewStart, viewEnd, duration, master.loopRegionEnabled, master.loopStart, master.loopEnd]);

  const scrubFromClientX = (clientX: number) => {
    const canvas = waveCanvasRef.current;
    if (!canvas || !track) return;
    const rect = canvas.getBoundingClientRect();
    const norm = clamp((clientX - rect.left) / rect.width, 0, 1);
    const targetTime = viewStart + norm * (viewEnd - viewStart);
    onSeek(clamp(targetTime, 0, track.duration));
  };

  return (
    <footer className="bg-[var(--bg-panel)] border-t border-[var(--border-hairline)] px-2.5 sm:px-3 py-1.5 sm:py-2 space-y-1.5 sm:space-y-2 shrink-0">
      {/* Mobile Quick Track Title & Timecode Row */}
      <div className="flex sm:hidden items-center justify-between gap-2 text-[11px]">
        <span className="truncate text-[var(--text-secondary)] font-medium">
          {track?.name || 'Трек не выбран'}
        </span>
        <span className="font-mono tabular-nums text-[var(--text-primary)] shrink-0">
          {formatTime(currentTime).slice(0, 5)} / {formatTime(duration).slice(0, 5)}
        </span>
      </div>

      {/* Expandable Mobile Volume Slider */}
      {mobileVolumeOpen && (
        <div className="flex sm:hidden items-center gap-2 px-2 py-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border-hairline)]">
          <Volume2 className="w-4 h-4 text-[var(--accent)] shrink-0" />
          <input
            type="range"
            min={-60}
            max={12}
            step={0.5}
            value={master.masterVolumeDb}
            onChange={(e) =>
              onUpdateMaster({masterVolumeDb: parseFloat(e.target.value)})
            }
            aria-label="Громкость"
            className="flex-1 studio-slider"
          />
          <span className="font-mono tabular-nums text-[11px] text-[var(--text-primary)] w-14 text-right">
            {master.masterVolumeDb > 0 ? '+' : ''}
            {master.masterVolumeDb.toFixed(1)} dB
          </span>
        </div>
      )}

      {/* Waveform Scrubber Row */}
      <div className="flex items-center gap-1.5 sm:gap-2">
        <div
          ref={waveWrapRef}
          className="relative flex-1 h-10 sm:h-12 rounded border border-[var(--border-hairline)] overflow-hidden cursor-ew-resize select-none"
        >
          <canvas
            ref={waveCanvasRef}
            onPointerDown={(e) => {
              draggingWaveRef.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
              scrubFromClientX(e.clientX);
            }}
            onPointerMove={(e) => {
              if (draggingWaveRef.current) scrubFromClientX(e.clientX);
            }}
            onPointerUp={(e) => {
              draggingWaveRef.current = false;
              try {
                e.currentTarget.releasePointerCapture(e.pointerId);
              } catch {
                // ignore
              }
            }}
            className="block w-full h-full touch-none"
          />
        </div>

        {/* Waveform Zoom & A-B Controls */}
        <div className="flex flex-col gap-1 shrink-0">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(1, z / 2))}
              disabled={zoom <= 1}
              className="p-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] disabled:opacity-30 hover:text-[var(--text-primary)]"
              title="Отдалить волну"
            >
              <ZoomOut className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
            </button>
            <span className="text-[10px] sm:text-[11px] font-mono tabular-nums text-[var(--text-secondary)] w-6 sm:w-7 text-center">
              {zoom}x
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(16, z * 2))}
              disabled={zoom >= 16}
              className="p-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] disabled:opacity-30 hover:text-[var(--text-primary)]"
              title="Приблизить волну"
            >
              <ZoomIn className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
            </button>
          </div>
          <button
            type="button"
            onClick={() =>
              onUpdateMaster({loopRegionEnabled: !master.loopRegionEnabled})
            }
            className={`flex items-center justify-center gap-1 px-1.5 py-0.5 text-[10px] rounded border ${
              master.loopRegionEnabled
                ? 'bg-[var(--warn)] text-black border-[var(--warn)] font-semibold'
                : 'bg-[var(--bg-surface)] text-[var(--text-muted)] border-[var(--border-hairline)]'
            }`}
            title="Включить/выключить петлю A–B"
          >
            <Repeat className="w-3 h-3" />
            <span>A–B</span>
          </button>
        </div>
      </div>

      {/* Main Transport Controls & Precision Seek & Master Volume */}
      <div className="flex items-center justify-between gap-2">
        {/* Left: Track Play/Stop & Seek */}
        <div className="flex items-center gap-1 sm:gap-1.5">
          <button
            type="button"
            onClick={onPrevTrack}
            className="p-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            title="Предыдущий трек"
          >
            <SkipBack className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => onSeek(Math.max(0, currentTime - 10))}
            className="md:hidden px-2 py-2 text-[10px] font-mono rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
            title="Назад 10 сек"
          >
            -10s
          </button>

          <button
            type="button"
            onClick={onTogglePlay}
            className="flex items-center gap-1.5 px-3 sm:px-3.5 py-2 rounded bg-[var(--accent)] text-[var(--accent-contrast)] font-semibold text-xs hover:bg-[var(--accent-hover)] transition-colors"
          >
            {isPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
            <span className="hidden sm:inline">{isPlaying ? 'Пауза' : 'Играть'}</span>
          </button>

          <button
            type="button"
            onClick={onStop}
            className="hidden sm:block p-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            title="Стоп и возврат в начало"
          >
            <Square className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => onSeek(Math.min(duration, currentTime + 10))}
            className="md:hidden px-2 py-2 text-[10px] font-mono rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
            title="Вперёд 10 сек"
          >
            +10s
          </button>

          <button
            type="button"
            onClick={onNextTrack}
            className="p-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            title="Следующий трек"
          >
            <SkipForward className="w-4 h-4" />
          </button>

          {/* Desktop Precision Scrub Seek Buttons */}
          <div className="hidden md:flex items-center gap-1 ml-2 pl-2 border-l border-[var(--border-hairline)]">
            <button
              type="button"
              onClick={() => onSeek(Math.max(0, currentTime - 10))}
              className="px-2 py-1 text-[11px] font-mono rounded bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              title="Назад 10 сек"
            >
              -10s
            </button>
            <button
              type="button"
              onClick={() => onSeek(Math.max(0, currentTime - 1))}
              className="flex items-center gap-0.5 px-2 py-1 text-[11px] font-mono rounded bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              title="Назад 1 сек"
            >
              <Rewind className="w-3 h-3" />
              <span>1s</span>
            </button>
            <button
              type="button"
              onClick={() => onSeek(Math.max(0, currentTime - 0.1))}
              className="px-2 py-1 text-[11px] font-mono rounded bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              title="Назад 100 мс"
            >
              -100ms
            </button>
            <button
              type="button"
              onClick={() => onSeek(Math.min(duration, currentTime + 0.1))}
              className="px-2 py-1 text-[11px] font-mono rounded bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              title="Вперёд 100 мс"
            >
              +100ms
            </button>
            <button
              type="button"
              onClick={() => onSeek(Math.min(duration, currentTime + 1))}
              className="flex items-center gap-0.5 px-2 py-1 text-[11px] font-mono rounded bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              title="Вперёд 1 сек"
            >
              <span>1s</span>
              <FastForward className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => onSeek(Math.min(duration, currentTime + 10))}
              className="px-2 py-1 text-[11px] font-mono rounded bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              title="Вперёд 10 сек"
            >
              +10s
            </button>
          </div>
        </div>

        {/* Center: Desktop Track Name & Tabular Timecode */}
        <div className="hidden sm:flex items-center gap-4 min-w-0">
          <div className="hidden lg:block max-w-[220px] truncate text-xs text-[var(--text-secondary)]">
            {track?.name || 'Трек не выбран'}
          </div>
          <div className="font-mono tabular-nums text-xs font-semibold text-[var(--text-primary)] bg-[var(--bg-surface)] px-2.5 py-1 rounded border border-[var(--border-hairline)]">
            <span>{formatTime(currentTime)}</span>
            <span className="text-[var(--text-muted)] mx-1">/</span>
            <span className="text-[var(--text-secondary)]">{formatTime(duration)}</span>
          </div>
        </div>

        {/* Right: A/B Bypass, Telemetry Readout & Master Volume */}
        <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
          <div className="hidden xl:flex items-center gap-2 font-mono tabular-nums text-[11px] text-[var(--text-secondary)]">
            <span>Peak {meterReadout.peak} dB</span>
            <span aria-hidden="true">·</span>
            <span>{meterReadout.lufs} LUFS</span>
            <span aria-hidden="true">·</span>
            <span>Φ {meterReadout.corr}</span>
          </div>

          <button
            type="button"
            onClick={() => onUpdateMaster({globalBypass: !master.globalBypass})}
            className={`px-2 sm:px-2.5 py-1.5 text-[11px] sm:text-xs font-medium rounded border transition-colors whitespace-nowrap ${
              master.globalBypass
                ? 'bg-[var(--warn)] text-black border-[var(--warn)]'
                : 'bg-[var(--bg-surface)] text-[var(--text-primary)] border-[var(--border-hairline)] hover:border-[var(--accent)]'
            }`}
            title="Мгновенное A/B сравнение с оригиналом"
          >
            <span className="hidden sm:inline">
              {master.globalBypass ? 'A/B: Оригинал' : 'A/B: Мастер'}
            </span>
            <span className="sm:hidden">
              {master.globalBypass ? 'Ориг' : 'Мастер'}
            </span>
          </button>

          {/* Mobile Volume Toggle Button */}
          <button
            type="button"
            onClick={() => setMobileVolumeOpen((v) => !v)}
            className={`sm:hidden p-2 rounded border transition-colors ${
              mobileVolumeOpen
                ? 'border-[var(--accent)] bg-[var(--accent-muted)] text-[var(--accent)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
            }`}
            title="Громкость"
          >
            <Volume2 className="w-4 h-4" />
          </button>

          {/* Desktop/Tablet Inline Volume Slider */}
          <div className="hidden sm:flex items-center gap-2">
            <Volume2 className="w-4 h-4 text-[var(--text-secondary)]" />
            <input
              type="range"
              min={-60}
              max={12}
              step={0.5}
              value={master.masterVolumeDb}
              onChange={(e) =>
                onUpdateMaster({masterVolumeDb: parseFloat(e.target.value)})
              }
              aria-label="Мастер громкость"
              className="w-20 md:w-24 studio-slider"
            />
            <span className="font-mono tabular-nums text-xs text-[var(--text-primary)] w-14 text-right">
              {master.masterVolumeDb > 0 ? '+' : ''}
              {master.masterVolumeDb.toFixed(1)} dB
            </span>
          </div>
        </div>
      </div>
    </footer>
  );
};
