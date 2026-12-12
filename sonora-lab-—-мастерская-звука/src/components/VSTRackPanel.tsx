import React, {useRef, useState} from 'react';
import {
  ArrowDown,
  ArrowUp,
  Code2,
  Download,
  FileUp,
  Plus,
  Power,
  Trash2,
} from 'lucide-react';
import {
  createVSTSlot,
  exportPresetToVstXml,
  parsePresetFile,
  VST_MODULE_CATALOG,
} from '../audio/vstPresets';
import type {EQBand, VSTModuleType, VSTSlot} from '../types/audio';
import {PrecisionKnob} from './PrecisionKnob';

interface VSTRackPanelProps {
  ctx: AudioContext | null;
  eqBands: EQBand[];
  vstSlots: VSTSlot[];
  onChangeSlots: (slots: VSTSlot[]) => void;
  onImportPreset: (eqBands?: EQBand[], vstSlots?: VSTSlot[], name?: string) => void;
  compileStatuses: Record<string, {ok: boolean; error?: string}>;
}

interface KnobMeta {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  unit?: string;
  decimals?: number;
  bipolar?: boolean;
  log?: boolean;
}

const PARAM_SPECS: Record<VSTModuleType, KnobMeta[]> = {
  multiband_comp: [
    {key: 'lowCross', label: 'Кросс НЧ', min: 50, max: 500, step: 5, unit: 'Hz', decimals: 0, log: true},
    {key: 'highCross', label: 'Кросс ВЧ', min: 1000, max: 10000, step: 50, unit: 'Hz', decimals: 0, log: true},
    {key: 'lowThresh', label: 'Порог Low', min: -48, max: 0, step: 0.5, unit: 'dB', decimals: 1},
    {key: 'midThresh', label: 'Порог Mid', min: -48, max: 0, step: 0.5, unit: 'dB', decimals: 1},
    {key: 'highThresh', label: 'Порог High', min: -48, max: 0, step: 0.5, unit: 'dB', decimals: 1},
    {key: 'ratio', label: 'Сжатие', min: 1, max: 12, step: 0.1, unit: ':1', decimals: 1},
    {key: 'attack', label: 'Атака', min: 1, max: 100, step: 1, unit: 'ms', decimals: 0},
    {key: 'release', label: 'Релиз', min: 20, max: 600, step: 5, unit: 'ms', decimals: 0},
    {key: 'makeup', label: 'Выход', min: -6, max: 12, step: 0.2, unit: 'dB', decimals: 1, bipolar: true},
  ],
  bus_comp: [
    {key: 'threshold', label: 'Порог', min: -48, max: 0, step: 0.5, unit: 'dB', decimals: 1},
    {key: 'ratio', label: 'Сжатие', min: 1.2, max: 16, step: 0.2, unit: ':1', decimals: 1},
    {key: 'attack', label: 'Атака', min: 0.5, max: 80, step: 0.5, unit: 'ms', decimals: 1},
    {key: 'release', label: 'Релиз', min: 20, max: 800, step: 10, unit: 'ms', decimals: 0},
    {key: 'knee', label: 'Колено', min: 0, max: 20, step: 0.5, unit: 'dB', decimals: 1},
    {key: 'makeup', label: 'Компенс.', min: -6, max: 12, step: 0.2, unit: 'dB', decimals: 1, bipolar: true},
  ],
  tape_saturator: [
    {key: 'drive', label: 'Драйв', min: 0.5, max: 10, step: 0.1, decimals: 1},
    {key: 'bias', label: 'Подмагнич.', min: -0.8, max: 0.8, step: 0.02, decimals: 2, bipolar: true},
    {key: 'evenOdd', label: 'Чётн./Нечёт.', min: 0, max: 1, step: 0.02, decimals: 2},
    {key: 'warmthHz', label: 'Срез ВЧ', min: 4000, max: 20000, step: 100, unit: 'Hz', decimals: 0, log: true},
    {key: 'outputDb', label: 'Выход', min: -12, max: 6, step: 0.2, unit: 'dB', decimals: 1, bipolar: true},
  ],
  stereo_imager: [
    {key: 'lowMonoHz', label: 'Моно-бас', min: 40, max: 350, step: 5, unit: 'Hz', decimals: 0},
    {key: 'lowWidth', label: 'Ширина НЧ', min: 0, max: 150, step: 2, unit: '%', decimals: 0},
    {key: 'midWidth', label: 'Ширина СЧ', min: 0, max: 200, step: 2, unit: '%', decimals: 0},
    {key: 'highWidth', label: 'Ширина ВЧ', min: 0, max: 200, step: 2, unit: '%', decimals: 0},
    {key: 'haasMs', label: 'Хаас-сдвиг', min: 0, max: 20, step: 0.2, unit: 'ms', decimals: 1},
  ],
  deesser: [
    {key: 'freq', label: 'Частота', min: 2500, max: 12000, step: 50, unit: 'Hz', decimals: 0, log: true},
    {key: 'q', label: 'Ширина Q', min: 0.5, max: 10, step: 0.1, decimals: 1},
    {key: 'threshold', label: 'Порог', min: -48, max: 0, step: 0.5, unit: 'dB', decimals: 1},
    {key: 'reductionDb', label: 'Подавление', min: 0, max: 18, step: 0.5, unit: 'dB', decimals: 1},
  ],
  transient_shaper: [
    {key: 'attackGain', label: 'Атака', min: -12, max: 12, step: 0.2, unit: 'dB', decimals: 1, bipolar: true},
    {key: 'sustainGain', label: 'Сустейн', min: -12, max: 12, step: 0.2, unit: 'dB', decimals: 1, bipolar: true},
    {key: 'sensitivity', label: 'Чувств.', min: 0.1, max: 1, step: 0.05, decimals: 2},
  ],
  convolution_reverb: [
    {key: 'decaySec', label: 'Затухание', min: 0.2, max: 5.5, step: 0.1, unit: 's', decimals: 1},
    {key: 'preDelayMs', label: 'Pre-Delay', min: 0, max: 150, step: 1, unit: 'ms', decimals: 0},
    {key: 'dampingHz', label: 'Демпфер ВЧ', min: 1500, max: 18000, step: 100, unit: 'Hz', decimals: 0, log: true},
    {key: 'lowCutHz', label: 'Срез НЧ', min: 40, max: 600, step: 10, unit: 'Hz', decimals: 0},
  ],
  stereo_delay: [
    {key: 'timeLeftMs', label: 'Задержка Л', min: 10, max: 1500, step: 5, unit: 'ms', decimals: 0},
    {key: 'timeRightMs', label: 'Задержка П', min: 10, max: 1500, step: 5, unit: 'ms', decimals: 0},
    {key: 'feedback', label: 'Обрат. связь', min: 0, max: 85, step: 1, unit: '%', decimals: 0},
    {key: 'highCutHz', label: 'Срез ВЧ', min: 800, max: 18000, step: 100, unit: 'Hz', decimals: 0, log: true},
  ],
  limiter: [
    {key: 'ceiling', label: 'Потолок dBTP', min: -6, max: -0.1, step: 0.1, unit: 'dB', decimals: 1},
    {key: 'driveDb', label: 'Разгон', min: 0, max: 18, step: 0.2, unit: 'dB', decimals: 1},
    {key: 'releaseMs', label: 'Релиз', min: 10, max: 350, step: 5, unit: 'ms', decimals: 0},
  ],
  custom_worklet: [
    {key: 'p1', label: 'Macro P1', min: 0, max: 1, step: 0.01, decimals: 2},
    {key: 'p2', label: 'Macro P2', min: 0, max: 1, step: 0.01, decimals: 2},
    {key: 'p3', label: 'Macro P3', min: 0, max: 1, step: 0.01, decimals: 2},
    {key: 'p4', label: 'Macro P4', min: 0, max: 1, step: 0.01, decimals: 2},
  ],
};

export const VSTRackPanel: React.FC<VSTRackPanelProps> = ({
  ctx,
  eqBands,
  vstSlots,
  onChangeSlots,
  onImportPreset,
  compileStatuses,
}) => {
  const [selectedModuleToAdd, setSelectedModuleToAdd] = useState<VSTModuleType>('multiband_comp');
  const [expandedEditorId, setExpandedEditorId] = useState<string | null>(null);
  const [importFeedback, setImportFeedback] = useState<string | null>(null);
  const presetInputRef = useRef<HTMLInputElement>(null);
  const irInputRef = useRef<HTMLInputElement>(null);
  const [irTargetSlotId, setIrTargetSlotId] = useState<string | null>(null);

  const updateSlot = (id: string, patch: Partial<VSTSlot>) => {
    onChangeSlots(vstSlots.map((s) => (s.id === id ? {...s, ...patch} : s)));
  };

  const updateSlotParam = (id: string, key: string, val: number) => {
    onChangeSlots(
      vstSlots.map((s) =>
        s.id === id ? {...s, params: {...s.params, [key]: val}} : s
      )
    );
  };

  const moveSlot = (idx: number, dir: -1 | 1) => {
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= vstSlots.length) return;
    const copy = [...vstSlots];
    const [removed] = copy.splice(idx, 1);
    copy.splice(targetIdx, 0, removed);
    onChangeSlots(copy);
  };

  const handleExportVstPreset = (format: 'vstpreset' | 'json') => {
    const content =
      format === 'vstpreset'
        ? exportPresetToVstXml('Sonora_Master_Chain', eqBands, vstSlots)
        : JSON.stringify(
            {
              name: 'Sonora Master Chain',
              eqBands,
              vstSlots: vstSlots.map(({customIrBuffer: _b, ...r}) => r),
            },
            null,
            2
          );
    const blob = new Blob([content], {
      type: format === 'vstpreset' ? 'application/xml' : 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = format === 'vstpreset' ? 'sonora_chain.vstpreset' : 'sonora_chain.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handlePresetFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const parsed = parsePresetFile(text);
    if (parsed && (parsed.eqBands || parsed.vstSlots)) {
      onImportPreset(parsed.eqBands, parsed.vstSlots, parsed.name || file.name);
      setImportFeedback(`Загружен пресет: ${parsed.name || file.name}`);
    } else {
      setImportFeedback('Не удалось распознать формат .vstpreset или .json');
    }
    e.target.value = '';
  };

  const handleIrUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !ctx || !irTargetSlotId) return;
    try {
      const ab = await file.arrayBuffer();
      const buf = await ctx.decodeAudioData(ab);
      updateSlot(irTargetSlotId, {
        customIrBuffer: buf,
        customIrName: file.name,
      });
    } catch {
      setImportFeedback('Ошибка декодирования импульсного отклика (.wav)');
    }
    e.target.value = '';
  };

  return (
    <div className="flex flex-col h-auto lg:h-full lg:min-h-0 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-md overflow-hidden">
      {/* Top Rack Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 px-2.5 sm:px-3 py-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="flex items-center gap-2 flex-wrap w-full lg:w-auto">
          <span className="text-xs font-semibold text-[var(--text-primary)] whitespace-nowrap">
            Модульная VST / WAM Стойка
          </span>
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <select
              value={selectedModuleToAdd}
              onChange={(e) => setSelectedModuleToAdd(e.target.value as VSTModuleType)}
              className="flex-1 min-w-0 sm:flex-initial bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded px-2 py-1.5 sm:py-1 text-xs text-[var(--text-primary)]"
            >
              {VST_MODULE_CATALOG.map((m) => (
                <option key={m.type} value={m.type}>
                  {m.name} ({m.vendor})
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => onChangeSlots([...vstSlots, createVSTSlot(selectedModuleToAdd)])}
              className="flex items-center gap-1 px-2.5 py-1.5 sm:py-1 text-xs font-medium rounded bg-[var(--accent)] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Добавить</span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
          {importFeedback && (
            <span className="text-[11px] text-[var(--accent)]">{importFeedback}</span>
          )}
          <input
            ref={presetInputRef}
            type="file"
            accept=".vstpreset,.json,.xml"
            onChange={handlePresetFileChange}
            className="hidden"
          />
          <input
            ref={irInputRef}
            type="file"
            accept=".wav,.aiff,.flac,.mp3,.ogg"
            onChange={handleIrUpload}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => presetInputRef.current?.click()}
            className="flex items-center gap-1.5 px-2.5 py-1 text-xs rounded border border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] whitespace-nowrap"
          >
            <FileUp className="w-3.5 h-3.5" />
            <span>Импорт</span>
          </button>
          <button
            type="button"
            onClick={() => handleExportVstPreset('vstpreset')}
            className="flex items-center gap-1.5 px-2.5 py-1 text-xs rounded border border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>.vstpreset</span>
          </button>
          <button
            type="button"
            onClick={() => handleExportVstPreset('json')}
            className="flex items-center gap-1.5 px-2.5 py-1 text-xs rounded border border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] whitespace-nowrap"
          >
            <span>JSON</span>
          </button>
        </div>
      </div>

      {/* Rack Slots List */}
      <div className="flex-1 lg:overflow-y-auto p-2.5 sm:p-3 space-y-3">
        {vstSlots.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-center border border-dashed border-[var(--border-strong)] rounded-md">
            <p className="text-sm text-[var(--text-secondary)] mb-2">
              Цепь VST-плагинов пуста
            </p>
            <button
              type="button"
              onClick={() => onChangeSlots([createVSTSlot('bus_comp'), createVSTSlot('limiter')])}
              className="px-3 py-1.5 text-xs font-medium rounded bg-[var(--accent)] text-[var(--accent-contrast)]"
            >
              Добавить базовую мастеринг-цепь
            </button>
          </div>
        ) : (
          vstSlots.map((slot, index) => {
            const knobs = PARAM_SPECS[slot.type] || [];
            const compileStatus = compileStatuses[slot.id];
            const isEditorOpen = expandedEditorId === slot.id;

            return (
              <div
                key={slot.id}
                className={`border rounded-md transition-opacity ${
                  slot.bypass || !slot.enabled
                    ? 'border-[var(--border-hairline)] bg-[var(--bg-surface)] opacity-65'
                    : 'border-[var(--border-strong)] bg-[var(--bg-surface)]'
                }`}
              >
                {/* Slot Header */}
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="font-mono text-[11px] text-[var(--text-muted)]">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <button
                      type="button"
                      onClick={() => updateSlot(slot.id, {bypass: !slot.bypass})}
                      className={`flex items-center gap-1 px-2 py-0.5 text-[11px] rounded border transition-colors ${
                        !slot.bypass
                          ? 'bg-[var(--accent)] text-[var(--accent-contrast)] border-[var(--accent)] font-semibold'
                          : 'bg-[var(--bg-panel)] text-[var(--text-muted)] border-[var(--border-hairline)]'
                      }`}
                    >
                      <Power className="w-3 h-3" />
                      <span>{slot.bypass ? 'Bypass' : 'Active'}</span>
                    </button>
                    <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                      {slot.name}
                    </span>
                    <span className="text-[11px] text-[var(--text-muted)] hidden sm:inline">
                      · {slot.vendor}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {slot.type === 'convolution_reverb' && (
                      <button
                        type="button"
                        onClick={() => {
                          setIrTargetSlotId(slot.id);
                          irInputRef.current?.click();
                        }}
                        className="px-2 py-1 text-[11px] rounded border border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      >
                        {slot.customIrName ? `IR: ${slot.customIrName}` : 'Загрузить IR (.wav)'}
                      </button>
                    )}

                    {slot.type === 'custom_worklet' && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedEditorId(isEditorOpen ? null : slot.id)
                        }
                        className="flex items-center gap-1 px-2 py-1 text-[11px] rounded border border-[var(--accent)] bg-[var(--accent-muted)] text-[var(--text-primary)]"
                      >
                        <Code2 className="w-3 h-3" />
                        <span>{isEditorOpen ? 'Скрыть код DSP' : 'Код DSP / WAM'}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={index === 0}
                      onClick={() => moveSlot(index, -1)}
                      className="p-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[var(--text-secondary)] disabled:opacity-30 hover:text-[var(--text-primary)]"
                      title="Переместить выше в цепи"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={index === vstSlots.length - 1}
                      onClick={() => moveSlot(index, 1)}
                      className="p-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[var(--text-secondary)] disabled:opacity-30 hover:text-[var(--text-primary)]"
                      title="Переместить ниже в цепи"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onChangeSlots(vstSlots.filter((s) => s.id !== slot.id))
                      }
                      className="p-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:text-[var(--danger)]"
                      title="Удалить слот"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Slot Parameters Grid */}
                <div className="grid grid-cols-3 sm:flex sm:flex-wrap items-center justify-items-center sm:justify-start gap-3 sm:gap-5 px-2.5 sm:px-4 py-3">
                  {knobs.map((k) => (
                    <PrecisionKnob
                      key={k.key}
                      label={k.label}
                      value={slot.params[k.key] ?? k.min}
                      min={k.min}
                      max={k.max}
                      step={k.step}
                      unit={k.unit}
                      decimals={k.decimals ?? 1}
                      bipolar={k.bipolar}
                      logScale={k.log}
                      onChange={(v) => updateSlotParam(slot.id, k.key, v)}
                    />
                  ))}

                  <div className="sm:pl-3 sm:border-l sm:border-[var(--border-hairline)]">
                    <PrecisionKnob
                      label="Dry / Wet"
                      value={slot.mix}
                      min={0}
                      max={100}
                      step={1}
                      defaultValue={100}
                      unit="%"
                      decimals={0}
                      onChange={(v) => updateSlot(slot.id, {mix: v})}
                    />
                  </div>
                </div>

                {/* Custom AudioWorklet JS Code Editor */}
                {slot.type === 'custom_worklet' && isEditorOpen && (
                  <div className="px-3 pb-3 pt-2 border-t border-[var(--border-hairline)] bg-[var(--bg-panel)] space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[var(--text-secondary)]">
                        Ядро AudioWorklet (выполняется посэмплово в реальном времени и при экспорте)
                      </span>
                      {compileStatus && (
                        <span
                          className={
                            compileStatus.ok
                              ? 'text-[var(--ok)] font-mono'
                              : 'text-[var(--danger)] font-mono'
                          }
                        >
                          {compileStatus.ok
                            ? 'Скомпилировано успешно'
                            : compileStatus.error}
                        </span>
                      )}
                    </div>
                    <textarea
                      value={slot.customCode || ''}
                      onChange={(e) => updateSlot(slot.id, {customCode: e.target.value})}
                      rows={7}
                      spellCheck={false}
                      className="w-full p-2.5 font-mono text-xs bg-[var(--bg-canvas)] text-[var(--text-primary)] border border-[var(--border-strong)] rounded focus:outline-none focus:border-[var(--accent)]"
                    />
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
