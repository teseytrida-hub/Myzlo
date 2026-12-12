import React, {useState} from 'react';
import {RotateCcw, SlidersHorizontal} from 'lucide-react';
import type {SonoraDspEngine} from '../audio/dspEngine';
import type {
  EQBand,
  ThemeId,
  VisualizerLayout,
  VisualizerSettings,
  VisualizerSlotConfig,
  VisualizerType,
} from '../types/audio';
import {VisualizerCanvas} from './VisualizerCanvas';
import {VisualizerSettingsPanel} from './VisualizerSettingsPanel';

interface VisualizersStageProps {
  engine: SonoraDspEngine | null;
  layout: VisualizerLayout;
  onLayoutChange: (l: VisualizerLayout) => void;
  slots: VisualizerSlotConfig[];
  onUpdateSlot: (id: string, next: Partial<VisualizerSlotConfig>) => void;
  eqBands: EQBand[];
  isPlaying: boolean;
  theme: ThemeId;
}

const VIS_TYPE_OPTIONS: Array<{id: VisualizerType; label: string}> = [
  {id: 'spectrum', label: 'FFT Спектроанализатор'},
  {id: 'spectrogram', label: 'Спектрограмма (Водопад)'},
  {id: 'radial_spectrum', label: 'Круговой 360° Спектр-Радар'},
  {id: 'waveform_3d', label: '3D Волновой Ландшафт'},
  {id: 'harmonic_orb', label: 'Стерео-Гармонический Аттрактор'},
  {id: 'oscilloscope', label: 'Осциллограф (Триггер)'},
  {id: 'vectorscope', label: 'Стерео-векторскоп'},
  {id: 'vu_lufs', label: 'VU-метры и LUFS Радар'},
  {id: 'eq_phase', label: 'АЧХ и Фаза (EQ Phase)'},
  {id: 'rta_octave', label: '31-полосный RTA (1/3 окт.)'},
];

export const VisualizersStage: React.FC<VisualizersStageProps> = ({
  engine,
  layout,
  onLayoutChange,
  slots,
  onUpdateSlot,
  eqBands,
  isPlaying,
  theme,
}) => {
  const [openSettingsId, setOpenSettingsId] = useState<string | null>(null);
  const [resetSignal, setResetSignal] = useState(0);

  const visibleCount =
    layout === '1x1' ? 1 : layout === '2x1' ? 2 : layout === '1+2' ? 3 : 4;
  const activeSlots = slots.slice(0, visibleCount);

  const gridClass =
    layout === '1x1'
      ? 'grid-cols-1 grid-rows-1'
      : layout === '2x1'
      ? 'grid-cols-1 lg:grid-cols-2 grid-rows-1'
      : layout === '1+2'
      ? 'grid-cols-1 lg:grid-cols-2 grid-rows-2'
      : 'grid-cols-1 lg:grid-cols-2 grid-rows-2';

  return (
    <div className="flex flex-col h-auto lg:h-full lg:min-h-0 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-md overflow-hidden">
      {/* Stage Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 sm:px-3 py-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-xs font-semibold text-[var(--text-primary)] whitespace-nowrap">
            Матрица визуализаций
          </span>
          <span className="text-xs text-[var(--text-muted)] hidden md:inline whitespace-nowrap">
            Нажмите на шестерёнку в любом окне для глубокой настройки
          </span>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <div className="flex items-center bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded p-0.5 gap-0.5">
            {(['1x1', '2x1', '1+2', '2x2'] as VisualizerLayout[]).map((l) => (
              <button
                key={l}
                type="button"
                onClick={() => onLayoutChange(l)}
                className={`px-2 py-1 text-[11px] font-mono rounded transition-colors whitespace-nowrap shrink-0 ${
                  layout === l
                    ? 'bg-[var(--accent)] text-[var(--accent-contrast)] font-semibold'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {l}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              setResetSignal((c) => c + 1);
              engine?.resetMeters();
            }}
            className="flex items-center gap-1.5 px-2 sm:px-2.5 py-1 text-xs bg-[var(--bg-panel)] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors whitespace-nowrap shrink-0"
            title="Сбросить удержанные пики и интегральный LUFS"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Сброс пиков</span>
            <span className="sm:hidden">Сброс</span>
          </button>
        </div>
      </div>

      {/* Grid of Visualizer Windows */}
      <div className={`grid ${gridClass} gap-px bg-[var(--border-hairline)] flex-1 min-h-[260px]`}>
        {activeSlots.map((slot, idx) => {
          const isSpanTop = layout === '1+2' && idx === 0;
          return (
            <div
              key={slot.id}
              className={`relative flex flex-col min-h-[220px] sm:min-h-[250px] lg:min-h-[190px] bg-[var(--bg-panel)] ${
                isSpanTop ? 'lg:col-span-2' : ''
              }`}
            >
              {/* Slot Sub-header */}
              <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-[var(--bg-surface)] border-b border-[var(--border-hairline)]">
                <select
                  aria-label={`Тип визуализации окна ${idx + 1}`}
                  value={slot.type}
                  onChange={(e) => {
                    const nextType = e.target.value as VisualizerType;
                    const opt = VIS_TYPE_OPTIONS.find((o) => o.id === nextType);
                    onUpdateSlot(slot.id, {
                      type: nextType,
                      title: opt ? opt.label : slot.title,
                    });
                  }}
                  className="bg-transparent text-xs font-medium text-[var(--text-primary)] focus:outline-none cursor-pointer truncate min-w-0 flex-1 max-w-[230px]"
                >
                  {VIS_TYPE_OPTIONS.map((o) => (
                    <option key={o.id} value={o.id} className="bg-[var(--bg-panel)] text-[var(--text-primary)]">
                      {o.label}
                    </option>
                  ))}
                </select>

                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-[11px] font-mono text-[var(--text-muted)] hidden md:inline">
                    {slot.settings.fftSize} · {slot.settings.palette}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setOpenSettingsId(openSettingsId === slot.id ? null : slot.id)
                    }
                    className={`flex items-center gap-1 px-2 py-0.5 text-[11px] rounded border transition-colors whitespace-nowrap shrink-0 ${
                      openSettingsId === slot.id
                        ? 'bg-[var(--accent)] text-[var(--accent-contrast)] border-[var(--accent)]'
                        : 'bg-[var(--bg-panel)] text-[var(--text-secondary)] border-[var(--border-hairline)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <SlidersHorizontal className="w-3 h-3" />
                    <span>Настроить</span>
                  </button>
                </div>
              </div>

              {/* Canvas Viewport */}
              <div className="flex-1 min-h-0 relative">
                <VisualizerCanvas
                  engine={engine}
                  type={slot.type}
                  settings={slot.settings}
                  eqBands={eqBands}
                  isPlaying={isPlaying}
                  theme={theme}
                  resetSignal={resetSignal}
                />
              </div>

              {/* Per-Slot Inspector Drawer */}
              {openSettingsId === slot.id && (
                <VisualizerSettingsPanel
                  slot={slot}
                  onChange={(nextSettings: VisualizerSettings) =>
                    onUpdateSlot(slot.id, {settings: nextSettings})
                  }
                  onClose={() => setOpenSettingsId(null)}
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
