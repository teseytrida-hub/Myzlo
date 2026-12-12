import React from 'react';
import type {
  FrequencyScale,
  SpectrumDisplayMode,
  VisualizerPalette,
  VisualizerSettings,
  VisualizerSlotConfig,
} from '../types/audio';

interface VisualizerSettingsPanelProps {
  slot: VisualizerSlotConfig;
  onChange: (next: VisualizerSettings) => void;
  onClose: () => void;
}

const PALETTES: Array<{id: VisualizerPalette; label: string}> = [
  {id: 'cyan', label: 'Циан (Лазер)'},
  {id: 'amber', label: 'Янтарь (Аналог)'},
  {id: 'inferno', label: 'Инферно (Тепло)'},
  {id: 'viridis', label: 'Виридис (Научный)'},
  {id: 'plasma', label: 'Плазма'},
  {id: 'monochrome', label: 'Монохром'},
];

export const VisualizerSettingsPanel: React.FC<VisualizerSettingsPanelProps> = ({
  slot,
  onChange,
  onClose,
}) => {
  const s = slot.settings;
  const upd = <K extends keyof VisualizerSettings>(key: K, val: VisualizerSettings[K]) => {
    onChange({...s, [key]: val});
  };

  return (
    <div className="absolute right-2 top-10 z-30 w-80 max-w-[calc(100%-1rem)] max-h-[calc(100%-3rem)] overflow-y-auto bg-[var(--bg-panel)] border border-[var(--border-strong)] rounded-md shadow-xl p-3 text-xs space-y-3">
      <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-2">
        <span className="font-semibold text-[var(--text-primary)]">
          Настройки: {slot.title}
        </span>
        <button
          type="button"
          onClick={onClose}
          className="text-[var(--text-muted)] hover:text-[var(--text-primary)] px-1.5 py-0.5 rounded"
        >
          Закрыть
        </button>
      </div>

      {/* Common Visuals */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <label className="text-[var(--text-secondary)]">Цветовая палитра</label>
          <select
            value={s.palette}
            onChange={(e) => upd('palette', e.target.value as VisualizerPalette)}
            className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded px-2 py-1 text-[var(--text-primary)]"
          >
            {PALETTES.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center justify-between gap-2">
          <label className="text-[var(--text-secondary)]">Размер FFT</label>
          <select
            value={s.fftSize}
            onChange={(e) => upd('fftSize', Number(e.target.value) as VisualizerSettings['fftSize'])}
            className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded px-2 py-1 font-mono text-[var(--text-primary)]"
          >
            {[1024, 2048, 4096, 8192, 16384].map((n) => (
              <option key={n} value={n}>
                {n} pts
              </option>
            ))}
          </select>
        </div>

        <div>
          <div className="flex justify-between text-[var(--text-secondary)] mb-1">
            <span>Сглаживание (Smoothing)</span>
            <span className="font-mono tabular-nums text-[var(--text-primary)]">
              {(s.smoothing * 100).toFixed(0)}%
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={0.95}
            step={0.01}
            value={s.smoothing}
            onChange={(e) => upd('smoothing', parseFloat(e.target.value))}
            className="w-full studio-slider"
          />
        </div>

        <div className="flex items-center justify-between gap-2">
          <label className="text-[var(--text-secondary)]">Координатная сетка</label>
          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={s.showGrid}
              onChange={(e) => upd('showGrid', e.target.checked)}
              className="accent-[var(--accent)]"
            />
            <select
              value={s.gridDensity}
              disabled={!s.showGrid}
              onChange={(e) =>
                upd('gridDensity', e.target.value as VisualizerSettings['gridDensity'])
              }
              className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded px-1.5 py-0.5 text-[var(--text-primary)] disabled:opacity-40"
            >
              <option value="low">Редкая</option>
              <option value="medium">Средняя</option>
              <option value="high">Плотная</option>
            </select>
          </div>
        </div>
      </div>

      {/* Spectrum / Spectrogram / RTA / EQ-Phase controls */}
      {(slot.type === 'spectrum' ||
        slot.type === 'spectrogram' ||
        slot.type === 'rta_octave' ||
        slot.type === 'eq_phase') && (
        <div className="border-t border-[var(--border-hairline)] pt-2 space-y-2">
          {slot.type === 'spectrum' && (
            <div className="flex items-center justify-between gap-2">
              <label className="text-[var(--text-secondary)]">Режим спектра</label>
              <select
                value={s.spectrumMode}
                onChange={(e) => upd('spectrumMode', e.target.value as SpectrumDisplayMode)}
                className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded px-2 py-1 text-[var(--text-primary)]"
              >
                <option value="filled">Заливка + Кривая</option>
                <option value="curve">Тонкая кривая</option>
                <option value="bars">Столбцы</option>
                <option value="pre_post">До / После (A/B)</option>
              </select>
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <label className="text-[var(--text-secondary)]">Шкала частот</label>
            <div className="flex gap-1 bg-[var(--bg-surface)] p-0.5 rounded border border-[var(--border-hairline)]">
              {(['log', 'linear'] as FrequencyScale[]).map((sc) => (
                <button
                  key={sc}
                  type="button"
                  onClick={() => upd('freqScale', sc)}
                  className={`px-2 py-0.5 rounded text-[11px] ${
                    s.freqScale === sc
                      ? 'bg-[var(--accent)] text-[var(--accent-contrast)] font-medium'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  {sc === 'log' ? 'Лог' : 'Лин'}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <label className="text-[var(--text-secondary)]">Наклон (Slope)</label>
            <select
              value={s.slopeDbOct}
              onChange={(e) =>
                upd('slopeDbOct', Number(e.target.value) as VisualizerSettings['slopeDbOct'])
              }
              className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded px-2 py-1 font-mono text-[var(--text-primary)]"
            >
              <option value={0}>0 dB/oct (Flat)</option>
              <option value={3}>+3 dB/oct (Pink)</option>
              <option value={4.5}>+4.5 dB/oct (Master)</option>
              <option value={6}>+6 dB/oct (Bright)</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <span className="text-[var(--text-secondary)] block mb-1">Пол ({s.minDb} dB)</span>
              <input
                type="range"
                min={-120}
                max={-50}
                step={5}
                value={s.minDb}
                onChange={(e) => upd('minDb', Number(e.target.value))}
                className="w-full studio-slider"
              />
            </div>
            <div>
              <span className="text-[var(--text-secondary)] block mb-1">Потолок ({s.maxDb} dB)</span>
              <input
                type="range"
                min={-12}
                max={12}
                step={3}
                value={s.maxDb}
                onChange={(e) => upd('maxDb', Number(e.target.value))}
                className="w-full studio-slider"
              />
            </div>
          </div>

          {(slot.type === 'spectrum' || slot.type === 'rta_octave') && (
            <>
              <div className="flex items-center justify-between">
                <label className="text-[var(--text-secondary)]">Удержание пиков (Peak Hold)</label>
                <input
                  type="checkbox"
                  checked={s.peakHold}
                  onChange={(e) => upd('peakHold', e.target.checked)}
                  className="accent-[var(--accent)]"
                />
              </div>
              {s.peakHold && (
                <div>
                  <div className="flex justify-between text-[var(--text-secondary)] mb-1">
                    <span>Спад пиков</span>
                    <span className="font-mono tabular-nums">{s.peakDecay.toFixed(2)} dB/фрейм</span>
                  </div>
                  <input
                    type="range"
                    min={0.05}
                    max={1.5}
                    step={0.05}
                    value={s.peakDecay}
                    onChange={(e) => upd('peakDecay', parseFloat(e.target.value))}
                    className="w-full studio-slider"
                  />
                </div>
              )}
            </>
          )}

          {slot.type === 'spectrum' && (
            <div className="flex items-center justify-between">
              <label className="text-[var(--text-secondary)]">Показать спектр «До EQ»</label>
              <input
                type="checkbox"
                checked={s.showPreSpectrum}
                onChange={(e) => upd('showPreSpectrum', e.target.checked)}
                className="accent-[var(--accent)]"
              />
            </div>
          )}

          {slot.type === 'spectrogram' && (
            <div>
              <div className="flex justify-between text-[var(--text-secondary)] mb-1">
                <span>Скорость прокрутки</span>
                <span className="font-mono tabular-nums">{s.waterfallSpeed}x</span>
              </div>
              <input
                type="range"
                min={1}
                max={4}
                step={1}
                value={s.waterfallSpeed}
                onChange={(e) =>
                  upd('waterfallSpeed', Number(e.target.value) as VisualizerSettings['waterfallSpeed'])
                }
                className="w-full studio-slider"
              />
            </div>
          )}

          {slot.type === 'eq_phase' && (
            <div className="flex items-center justify-between">
              <label className="text-[var(--text-secondary)]">Кривая фазового сдвига (°)</label>
              <input
                type="checkbox"
                checked={s.showPhaseResponse}
                onChange={(e) => upd('showPhaseResponse', e.target.checked)}
                className="accent-[var(--accent)]"
              />
            </div>
          )}
        </div>
      )}

      {/* Oscilloscope settings */}
      {slot.type === 'oscilloscope' && (
        <div className="border-t border-[var(--border-hairline)] pt-2 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label className="text-[var(--text-secondary)]">Каналы</label>
            <select
              value={s.oscChannels}
              onChange={(e) =>
                upd('oscChannels', e.target.value as VisualizerSettings['oscChannels'])
              }
              className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded px-2 py-1 text-[var(--text-primary)]"
            >
              <option value="stereo">L / R Стерео</option>
              <option value="mid_side">Mid / Side</option>
              <option value="left">Только Левый (L)</option>
              <option value="right">Только Правый (R)</option>
            </select>
          </div>
          <div className="flex items-center justify-between">
            <label className="text-[var(--text-secondary)]">Триггер синхронизации (Zero-Cross)</label>
            <input
              type="checkbox"
              checked={s.oscTrigger}
              onChange={(e) => upd('oscTrigger', e.target.checked)}
              className="accent-[var(--accent)]"
            />
          </div>
          <div>
            <div className="flex justify-between text-[var(--text-secondary)] mb-1">
              <span>Послесвечение люминофора</span>
              <span className="font-mono tabular-nums">{(s.phosphorPersistence * 100).toFixed(0)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={0.92}
              step={0.04}
              value={s.phosphorPersistence}
              onChange={(e) => upd('phosphorPersistence', parseFloat(e.target.value))}
              className="w-full studio-slider"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <span className="text-[var(--text-secondary)] block mb-1">Зум X ({s.oscZoomX}x)</span>
              <input
                type="range"
                min={1}
                max={8}
                step={0.5}
                value={s.oscZoomX}
                onChange={(e) => upd('oscZoomX', parseFloat(e.target.value))}
                className="w-full studio-slider"
              />
            </div>
            <div>
              <span className="text-[var(--text-secondary)] block mb-1">Зум Y ({s.oscZoomY}x)</span>
              <input
                type="range"
                min={0.5}
                max={4}
                step={0.25}
                value={s.oscZoomY}
                onChange={(e) => upd('oscZoomY', parseFloat(e.target.value))}
                className="w-full studio-slider"
              />
            </div>
          </div>
        </div>
      )}

      {/* Vectorscope settings */}
      {slot.type === 'vectorscope' && (
        <div className="border-t border-[var(--border-hairline)] pt-2 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label className="text-[var(--text-secondary)]">Геометрия</label>
            <select
              value={s.vectorMode}
              onChange={(e) =>
                upd('vectorMode', e.target.value as VisualizerSettings['vectorMode'])
              }
              className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded px-2 py-1 text-[var(--text-primary)]"
            >
              <option value="lissajous">Лиссажу (Goniometer)</option>
              <option value="polar">Полярный радар</option>
            </select>
          </div>
          <div className="flex items-center justify-between">
            <label className="text-[var(--text-secondary)]">Оси Mid/Side (45°)</label>
            <input
              type="checkbox"
              checked={s.vectorRotation45}
              onChange={(e) => upd('vectorRotation45', e.target.checked)}
              className="accent-[var(--accent)]"
            />
          </div>
          <div>
            <div className="flex justify-between text-[var(--text-secondary)] mb-1">
              <span>Шлейф люминофора</span>
              <span className="font-mono tabular-nums">{(s.phosphorPersistence * 100).toFixed(0)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={0.92}
              step={0.04}
              value={s.phosphorPersistence}
              onChange={(e) => upd('phosphorPersistence', parseFloat(e.target.value))}
              className="w-full studio-slider"
            />
          </div>
        </div>
      )}

      {/* VU / LUFS settings */}
      {slot.type === 'vu_lufs' && (
        <div className="border-t border-[var(--border-hairline)] pt-2 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label className="text-[var(--text-secondary)]">Баллистика стрелок</label>
            <select
              value={s.vuBallistics}
              onChange={(e) =>
                upd('vuBallistics', e.target.value as VisualizerSettings['vuBallistics'])
              }
              className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded px-2 py-1 text-[var(--text-primary)]"
            >
              <option value="vintage">Классика VU (300 ms)</option>
              <option value="ppm">Broadcast PPM</option>
              <option value="fast">Быстрый пик (Peak)</option>
            </select>
          </div>
          <div>
            <div className="flex justify-between text-[var(--text-secondary)] mb-1">
              <span>Целевой LUFS ориентир</span>
              <span className="font-mono tabular-nums">{s.vuTargetLufs} LUFS</span>
            </div>
            <input
              type="range"
              min={-24}
              max={-6}
              step={1}
              value={s.vuTargetLufs}
              onChange={(e) => upd('vuTargetLufs', Number(e.target.value))}
              className="w-full studio-slider"
            />
          </div>
        </div>
      )}

      {/* Radial 360 Spectrum settings */}
      {slot.type === 'radial_spectrum' && (
        <div className="border-t border-[var(--border-hairline)] pt-2 space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-[var(--text-secondary)]">Зеркальная симметрия 360°</label>
            <input
              type="checkbox"
              checked={s.radialMirror ?? true}
              onChange={(e) => upd('radialMirror', e.target.checked)}
              className="accent-[var(--accent)]"
            />
          </div>
          <div>
            <div className="flex justify-between text-[var(--text-secondary)] mb-1">
              <span>Скорость вращения</span>
              <span className="font-mono tabular-nums">{(s.radialSpinSpeed ?? 0.35).toFixed(2)}x</span>
            </div>
            <input
              type="range"
              min={0}
              max={2}
              step={0.05}
              value={s.radialSpinSpeed ?? 0.35}
              onChange={(e) => upd('radialSpinSpeed', parseFloat(e.target.value))}
              className="w-full studio-slider"
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <label className="text-[var(--text-secondary)]">Наклон (Slope)</label>
            <select
              value={s.slopeDbOct}
              onChange={(e) =>
                upd('slopeDbOct', Number(e.target.value) as VisualizerSettings['slopeDbOct'])
              }
              className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded px-2 py-1 font-mono text-[var(--text-primary)]"
            >
              <option value={0}>0 dB/oct</option>
              <option value={3}>+3 dB/oct</option>
              <option value={4.5}>+4.5 dB/oct</option>
              <option value={6}>+6 dB/oct</option>
            </select>
          </div>
        </div>
      )}

      {/* 3D Spectral Terrain settings */}
      {slot.type === 'waveform_3d' && (
        <div className="border-t border-[var(--border-hairline)] pt-2 space-y-2">
          <div>
            <div className="flex justify-between text-[var(--text-secondary)] mb-1">
              <span>Глубина рядов (Слои)</span>
              <span className="font-mono tabular-nums">{s.terrainRows ?? 24}</span>
            </div>
            <input
              type="range"
              min={12}
              max={40}
              step={2}
              value={s.terrainRows ?? 24}
              onChange={(e) => upd('terrainRows', Number(e.target.value))}
              className="w-full studio-slider"
            />
          </div>
          <div>
            <div className="flex justify-between text-[var(--text-secondary)] mb-1">
              <span>Наклон перспективы</span>
              <span className="font-mono tabular-nums">{((s.terrainTilt ?? 0.55) * 100).toFixed(0)}%</span>
            </div>
            <input
              type="range"
              min={0.2}
              max={0.9}
              step={0.05}
              value={s.terrainTilt ?? 0.55}
              onChange={(e) => upd('terrainTilt', parseFloat(e.target.value))}
              className="w-full studio-slider"
            />
          </div>
        </div>
      )}

      {/* Harmonic Orb settings */}
      {slot.type === 'harmonic_orb' && (
        <div className="border-t border-[var(--border-hairline)] pt-2 space-y-2">
          <div>
            <div className="flex justify-between text-[var(--text-secondary)] mb-1">
              <span>Гармоники симметрии (Лепестки)</span>
              <span className="font-mono tabular-nums">{s.orbComplexity ?? 3}</span>
            </div>
            <input
              type="range"
              min={1}
              max={8}
              step={1}
              value={s.orbComplexity ?? 3}
              onChange={(e) => upd('orbComplexity', Number(e.target.value))}
              className="w-full studio-slider"
            />
          </div>
          <div>
            <div className="flex justify-between text-[var(--text-secondary)] mb-1">
              <span>Послесвечение люминофора</span>
              <span className="font-mono tabular-nums">{(s.phosphorPersistence * 100).toFixed(0)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={0.92}
              step={0.04}
              value={s.phosphorPersistence}
              onChange={(e) => upd('phosphorPersistence', parseFloat(e.target.value))}
              className="w-full studio-slider"
            />
          </div>
        </div>
      )}

      {/* Line Thickness */}
      <div className="border-t border-[var(--border-hairline)] pt-2">
        <div className="flex justify-between text-[var(--text-secondary)] mb-1">
          <span>Толщина линий графика</span>
          <span className="font-mono tabular-nums">{s.lineWidth.toFixed(1)} px</span>
        </div>
        <input
          type="range"
          min={1}
          max={3.5}
          step={0.25}
          value={s.lineWidth}
          onChange={(e) => upd('lineWidth', parseFloat(e.target.value))}
          className="w-full studio-slider"
        />
      </div>
    </div>
  );
};
