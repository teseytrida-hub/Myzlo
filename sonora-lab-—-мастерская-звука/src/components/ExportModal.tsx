import React, {useState} from 'react';
import {Download, X} from 'lucide-react';
import {renderHighResExport, type ExportResult} from '../audio/offlineExporter';
import type {
  EQBand,
  ExportBitDepth,
  ExportDither,
  ExportNormalize,
  ExportSampleRate,
  ExportScope,
  ExportSettings,
  MasterChannelState,
  TrackItem,
  VSTSlot,
} from '../types/audio';

interface ExportModalProps {
  tracks: TrackItem[];
  activeTrackId: string;
  eqBands: EQBand[];
  vstSlots: VSTSlot[];
  master: MasterChannelState;
  onClose: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  tracks,
  activeTrackId,
  eqBands,
  vstSlots,
  master,
  onClose,
}) => {
  const activeTrack = tracks.find((t) => t.id === activeTrackId) || tracks[0];

  const [settings, setSettings] = useState<ExportSettings>({
    bitDepth: '24',
    sampleRate: 48000,
    dither: 'tpdf',
    normalize: 'tp_1',
    scope: 'track',
    fileName: activeTrack ? `${activeTrack.name}_master` : 'sonora_master',
  });

  const [rendering, setRendering] = useState(false);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<ExportResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleRender = async () => {
    setRendering(true);
    setProgress(5);
    setResult(null);
    setErrorMsg(null);
    try {
      const res = await renderHighResExport(
        tracks,
        activeTrackId,
        eqBands,
        vstSlots,
        master,
        settings,
        setProgress
      );
      setResult(res);
      const url = URL.createObjectURL(res.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = res.fileName;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Ошибка рендеринга');
    } finally {
      setRendering(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-lg bg-[var(--bg-panel)] border border-[var(--border-strong)] rounded-md shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            Экспорт мастера в высоком разрешении
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4 text-xs">
          <div>
            <label className="block text-[var(--text-secondary)] mb-1">
              Имя выходного файла
            </label>
            <input
              type="text"
              value={settings.fileName}
              onChange={(e) => setSettings({...settings, fileName: e.target.value})}
              className="w-full px-3 py-2 bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded text-[var(--text-primary)] font-mono focus:outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[var(--text-secondary)] mb-1">
                Разрядность (WAV)
              </label>
              <select
                value={settings.bitDepth}
                onChange={(e) =>
                  setSettings({...settings, bitDepth: e.target.value as ExportBitDepth})
                }
                className="w-full px-2.5 py-2 bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded text-[var(--text-primary)] font-mono"
              >
                <option value="16">16-bit PCM (CD)</option>
                <option value="24">24-bit PCM (Studio)</option>
                <option value="32f">32-bit IEEE Float (Master)</option>
              </select>
            </div>

            <div>
              <label className="block text-[var(--text-secondary)] mb-1">
                Частота дискретизации
              </label>
              <select
                value={settings.sampleRate}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    sampleRate: Number(e.target.value) as ExportSampleRate,
                  })
                }
                className="w-full px-2.5 py-2 bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded text-[var(--text-primary)] font-mono"
              >
                <option value={44100}>44.1 kHz</option>
                <option value={48000}>48.0 kHz</option>
                <option value={88200}>88.2 kHz (Hi-Res)</option>
                <option value={96000}>96.0 kHz (Hi-Res)</option>
              </select>
            </div>

            <div>
              <label className="block text-[var(--text-secondary)] mb-1">
                Дитеринг (Dither)
              </label>
              <select
                value={settings.dither}
                disabled={settings.bitDepth === '32f'}
                onChange={(e) =>
                  setSettings({...settings, dither: e.target.value as ExportDither})
                }
                className="w-full px-2.5 py-2 bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded text-[var(--text-primary)] disabled:opacity-40"
              >
                <option value="none">Выключен</option>
                <option value="tpdf">TPDF (Треугольный)</option>
                <option value="noise_shaping">Noise Shaping</option>
              </select>
            </div>

            <div>
              <label className="block text-[var(--text-secondary)] mb-1">
                Нормализация
              </label>
              <select
                value={settings.normalize}
                onChange={(e) =>
                  setSettings({...settings, normalize: e.target.value as ExportNormalize})
                }
                className="w-full px-2.5 py-2 bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded text-[var(--text-primary)]"
              >
                <option value="none">Без нормализации</option>
                <option value="tp_1">True Peak -1.0 dBTP</option>
                <option value="lufs_14">Стриминг (-14 LUFS)</option>
                <option value="lufs_9">Клубный мастер (-9 LUFS)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-[var(--text-secondary)] mb-1">
              Область рендеринга
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  {id: 'track', label: 'Текущий трек'},
                  {id: 'loop', label: 'Петля A–B'},
                  {id: 'queue', label: 'Вся очередь'},
                ] as Array<{id: ExportScope; label: string}>
              ).map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  disabled={
                    sc.id === 'loop' &&
                    (!master.loopRegionEnabled || master.loopEnd <= master.loopStart)
                  }
                  onClick={() => setSettings({...settings, scope: sc.id})}
                  className={`py-2 px-2 rounded border text-center transition-colors disabled:opacity-35 ${
                    settings.scope === sc.id
                      ? 'bg-[var(--accent)] text-[var(--accent-contrast)] border-[var(--accent)] font-semibold'
                      : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-hairline)]'
                  }`}
                >
                  {sc.label}
                </button>
              ))}
            </div>
          </div>

          {rendering && (
            <div className="space-y-1.5">
              <div className="flex justify-between font-mono text-[11px] text-[var(--text-secondary)]">
                <span>Офлайн-рендеринг DSP цепи...</span>
                <span>{progress}%</span>
              </div>
              <div className="w-full h-2 bg-[var(--meter-track)] rounded overflow-hidden">
                <div
                  className="h-full bg-[var(--accent)] transition-all duration-150"
                  style={{width: `${progress}%`}}
                />
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="p-2.5 rounded border border-[var(--danger)] text-[var(--danger)] bg-[var(--bg-surface)]">
              {errorMsg}
            </div>
          )}

          {result && (
            <div className="p-3 rounded border border-[var(--ok)] bg-[var(--bg-surface)] space-y-1 font-mono text-[11px]">
              <div className="text-[var(--ok)] font-semibold">
                Файл готов: {result.fileName}
              </div>
              <div className="text-[var(--text-secondary)]">
                Длительность: {result.durationSec.toFixed(2)}s · Пик: {result.peakDb.toFixed(2)} dBFS · Громкость: {result.lufs.toFixed(1)} LUFS
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 text-xs rounded border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            Закрыть
          </button>
          <button
            type="button"
            disabled={rendering || tracks.length === 0}
            onClick={handleRender}
            className="flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded bg-[var(--accent)] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{rendering ? 'Рендеринг...' : 'Рендерить и скачать WAV'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
