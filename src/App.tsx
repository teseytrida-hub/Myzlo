import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  Activity,
  BookmarkPlus,
  Check,
  ChevronDown,
  CloudRain,
  Download,
  FolderPlus,
  Layers,
  ListMusic,
  MicOff,
  Orbit,
  Play,
  Power,
  Sliders,
  Sparkles,
  Trash2,
  Wand2,
  Waves,
  Zap,
} from 'lucide-react';
import {analyzeTrackAndAutoMaster, estimateTrackBpm} from './audio/autoMaster';
import {
  decodeAudioFile,
  decodeOnlineTrack,
  generateDemoTracks,
} from './audio/demoTracks';
import {SonoraDspEngine} from './audio/dspEngine';
import {formatTime} from './audio/dspMath';
import {
  createDefaultEQBands,
  createDefaultVSTRack,
  createVSTSlot,
  FACTORY_PRESETS,
} from './audio/vstPresets';
import {ExportModal} from './components/ExportModal';
import {ParametricEQPanel} from './components/ParametricEQPanel';
import {QueuePanel} from './components/QueuePanel';
import {TransportScrubberBar} from './components/TransportScrubberBar';
import {VisualizersStage} from './components/VisualizersStage';
import {VSTRackPanel} from './components/VSTRackPanel';
import type {
  EQBand,
  MasterChannelState,
  MasteringPreset,
  OnlineTrackResult,
  ThemeId,
  TrackItem,
  VisualizerLayout,
  VisualizerSettings,
  VisualizerSlotConfig,
  VSTSlot,
  WorkspaceTab,
} from './types/audio';

const DEFAULT_VIS_SETTINGS: VisualizerSettings = {
  fftSize: 4096,
  smoothing: 0.72,
  slopeDbOct: 4.5,
  minDb: -100,
  maxDb: 0,
  freqScale: 'log',
  minFreq: 20,
  maxFreq: 20000,
  palette: 'cyan',
  spectrumMode: 'filled',
  peakHold: true,
  peakDecay: 0.25,
  showPreSpectrum: true,
  showGrid: true,
  gridDensity: 'medium',
  lineWidth: 1.75,
  phosphorPersistence: 0.45,
  oscTrigger: true,
  oscZoomX: 2,
  oscZoomY: 1,
  oscChannels: 'stereo',
  vectorMode: 'lissajous',
  vectorRotation45: true,
  waterfallSpeed: 2,
  vuBallistics: 'vintage',
  vuTargetLufs: -14,
  showPhaseResponse: true,
  radialMirror: true,
  radialSpinSpeed: 0.35,
  terrainTilt: 0.55,
  terrainRows: 24,
  orbComplexity: 3,
};

function createInitialVisualizerSlots(): VisualizerSlotConfig[] {
  return [
    {
      id: 'vis_slot_1',
      title: 'FFT Спектроанализатор',
      type: 'spectrum',
      settings: {...DEFAULT_VIS_SETTINGS},
    },
    {
      id: 'vis_slot_2',
      title: 'Спектрограмма (Водопад)',
      type: 'spectrogram',
      settings: {...DEFAULT_VIS_SETTINGS, palette: 'inferno', slopeDbOct: 3},
    },
    {
      id: 'vis_slot_3',
      title: 'Стерео-векторскоп',
      type: 'vectorscope',
      settings: {...DEFAULT_VIS_SETTINGS, palette: 'cyan', phosphorPersistence: 0.52},
    },
    {
      id: 'vis_slot_4',
      title: 'VU-метры и LUFS Радар',
      type: 'vu_lufs',
      settings: {...DEFAULT_VIS_SETTINGS, palette: 'amber'},
    },
  ];
}

const DEFAULT_MASTER: MasterChannelState = {
  preGainDb: 0,
  masterVolumeDb: 0,
  pan: 0,
  stereoWidth: 100,
  playbackRate: 1,
  preservePitch: true,
  mono: false,
  phaseInvertL: false,
  phaseInvertR: false,
  swapLR: false,
  globalBypass: false,
  autoGainEq: false,
  crossfadeSec: 0,
  repeatMode: 'queue',
  loopRegionEnabled: false,
  loopStart: 0,
  loopEnd: 4,
  effect8D: false,
  vocalCancel: false,
  lofiRain: false,
};

function loadJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export default function App() {
  const theme: ThemeId = 'console';
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('analyze');
  const [showExportModal, setShowExportModal] = useState(false);
  const [globalDragOver, setGlobalDragOver] = useState(false);

  const [eqBands, setEqBands] = useState<EQBand[]>(() =>
    loadJsonStorage<EQBand[]>('sonora_eq_bands', createDefaultEQBands())
  );
  const [vstSlots, setVstSlots] = useState<VSTSlot[]>(() =>
    loadJsonStorage<VSTSlot[]>('sonora_vst_slots', createDefaultVSTRack())
  );
  const [master, setMaster] = useState<MasterChannelState>(DEFAULT_MASTER);

  const [visLayout, setVisLayout] = useState<VisualizerLayout>(() =>
    loadJsonStorage<VisualizerLayout>('sonora_vis_layout', '2x2')
  );
  const [visSlots, setVisSlots] = useState<VisualizerSlotConfig[]>(() => {
    const loaded = loadJsonStorage<VisualizerSlotConfig[]>(
      'sonora_vis_slots',
      createInitialVisualizerSlots()
    );
    return loaded.map((slot) => ({
      ...slot,
      settings: {...DEFAULT_VIS_SETTINGS, ...slot.settings},
    }));
  });

  const [tracks, setTracks] = useState<TrackItem[]>([]);
  const [activeTrackId, setActiveTrackId] = useState<string>('');
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [activePresetId, setActivePresetId] = useState<string>('custom');
  const [userPresets, setUserPresets] = useState<MasteringPreset[]>(() =>
    loadJsonStorage<MasteringPreset[]>('sonora_user_presets', [])
  );
  const [savingPreset, setSavingPreset] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const [autoMasterBanner, setAutoMasterBanner] = useState<string | null>(null);
  const [slowedMode, setSlowedMode] = useState(false);
  const [nightcoreMode, setNightcoreMode] = useState(false);
  const [effectsMenuOpen, setEffectsMenuOpen] = useState(false);
  const [compileStatuses, setCompileStatuses] = useState<
    Record<string, {ok: boolean; error?: string}>
  >({});

  const engineRef = useRef<SonoraDspEngine | null>(null);
  const fileDropInputRef = useRef<HTMLInputElement>(null);
  const effectsMenuRef = useRef<HTMLDivElement>(null);

  // Playback timing refs
  const playStartPerfRef = useRef(0);
  const playStartOffsetRef = useRef(0);
  const currentTimeRef = useRef(0);
  const isPlayingRef = useRef(false);
  const tracksRef = useRef<TrackItem[]>([]);
  const activeTrackIdRef = useRef('');
  const masterRef = useRef(master);

  isPlayingRef.current = isPlaying;
  tracksRef.current = tracks;
  activeTrackIdRef.current = activeTrackId;
  masterRef.current = master;

  // Enforce dark console theme on root html
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', 'console');
    document.documentElement.classList.add('dark');
  }, []);

  // Persist user configs
  useEffect(() => {
    try {
      localStorage.setItem('sonora_eq_bands', JSON.stringify(eqBands));
      localStorage.setItem(
        'sonora_vst_slots',
        JSON.stringify(vstSlots.map(({customIrBuffer: _b, ...rest}) => rest))
      );
      localStorage.setItem('sonora_vis_layout', JSON.stringify(visLayout));
      localStorage.setItem('sonora_vis_slots', JSON.stringify(visSlots));
      localStorage.setItem('sonora_user_presets', JSON.stringify(userPresets));
    } catch {
      // ignore
    }
  }, [eqBands, vstSlots, visLayout, visSlots, userPresets]);

  // Initialize DSP Engine & Demo Tracks once
  useEffect(() => {
    const engine = new SonoraDspEngine(eqBands, vstSlots, master);
    engine.onCustomCompile((slotId, ok, error) => {
      setCompileStatuses((prev) => ({...prev, [slotId]: {ok, error}}));
    });
    engineRef.current = engine;

    const demos = generateDemoTracks(engine.ctx);
    setTracks(demos);
    if (demos[0]) {
      setActiveTrackId(demos[0].id);
      setMaster((m) => ({...m, loopEnd: Math.min(8, demos[0].duration)}));
    }

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync EQ / VST / Master changes to DSP graph
  useEffect(() => {
    engineRef.current?.updateGraph(eqBands, vstSlots, master);
  }, [eqBands, vstSlots, master]);

  const startPlaybackAt = useCallback(
    async (trackId: string, offsetSec: number) => {
      const eng = engineRef.current;
      const trk = tracksRef.current.find((t) => t.id === trackId);
      if (!eng || !trk) return;

      const safeOffset = Math.max(0, Math.min(trk.duration - 0.02, offsetSec));
      currentTimeRef.current = safeOffset;
      setCurrentTime(safeOffset);
      playStartOffsetRef.current = safeOffset;
      playStartPerfRef.current = performance.now();
      setIsPlaying(true);

      await eng.playBuffer(trk.buffer, safeOffset, () => {
        // Natural track end callback
        if (!isPlayingRef.current) return;
        const m = masterRef.current;
        const list = tracksRef.current;
        const idx = list.findIndex((x) => x.id === activeTrackIdRef.current);

        if (m.repeatMode === 'track') {
          startPlaybackAt(activeTrackIdRef.current, 0);
        } else if (m.repeatMode === 'queue' && list.length > 0) {
          const nextTrk = list[(idx + 1) % list.length];
          setActiveTrackId(nextTrk.id);
          startPlaybackAt(nextTrk.id, 0);
        } else if (idx >= 0 && idx < list.length - 1) {
          const nextTrk = list[idx + 1];
          setActiveTrackId(nextTrk.id);
          startPlaybackAt(nextTrk.id, 0);
        } else {
          setIsPlaying(false);
          currentTimeRef.current = 0;
          setCurrentTime(0);
        }
      });
    },
    []
  );

  // High-resolution Playhead & Loop A-B animation loop
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;

    const tick = () => {
      rafId = requestAnimationFrame(tick);
      const trk = tracksRef.current.find((t) => t.id === activeTrackIdRef.current);
      if (!trk) return;

      const now = performance.now();
      const elapsed = ((now - playStartPerfRef.current) / 1000) * masterRef.current.playbackRate;
      const pos = playStartOffsetRef.current + elapsed;

      if (
        masterRef.current.loopRegionEnabled &&
        masterRef.current.loopEnd > masterRef.current.loopStart + 0.05 &&
        pos >= masterRef.current.loopEnd
      ) {
        startPlaybackAt(trk.id, masterRef.current.loopStart);
        return;
      }

      const clamped = Math.min(trk.duration, pos);
      currentTimeRef.current = clamped;
      setCurrentTime(clamped);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, startPlaybackAt]);

  // Adjust anchor when playbackRate changes mid-play
  const prevRateRef = useRef(master.playbackRate);
  useEffect(() => {
    if (prevRateRef.current !== master.playbackRate) {
      if (isPlayingRef.current) {
        playStartOffsetRef.current = currentTimeRef.current;
        playStartPerfRef.current = performance.now();
      }
      prevRateRef.current = master.playbackRate;
    }
  }, [master.playbackRate]);

  const handleTogglePlay = useCallback(() => {
    if (isPlaying) {
      engineRef.current?.stop();
      setIsPlaying(false);
    } else {
      const targetId = activeTrackId || tracks[0]?.id;
      if (targetId) {
        startPlaybackAt(targetId, currentTimeRef.current);
      }
    }
  }, [isPlaying, activeTrackId, tracks, startPlaybackAt]);

  const handleStop = useCallback(() => {
    engineRef.current?.stop();
    setIsPlaying(false);
    currentTimeRef.current = 0;
    setCurrentTime(0);
  }, []);

  const handleSeek = useCallback(
    (timeSec: number) => {
      const trk = tracks.find((t) => t.id === activeTrackId);
      if (!trk) return;
      const clamped = Math.max(0, Math.min(trk.duration, timeSec));
      currentTimeRef.current = clamped;
      setCurrentTime(clamped);
      if (isPlaying) {
        startPlaybackAt(trk.id, clamped);
      }
    },
    [tracks, activeTrackId, isPlaying, startPlaybackAt]
  );

  const handleSelectTrack = useCallback(
    (id: string, autoPlay = true) => {
      setActiveTrackId(id);
      const trk = tracks.find((t) => t.id === id);
      if (trk) {
        setMaster((m) => ({
          ...m,
          loopStart: 0,
          loopEnd: Math.min(8, trk.duration),
        }));
      }
      currentTimeRef.current = 0;
      setCurrentTime(0);
      if (autoPlay || isPlaying) {
        startPlaybackAt(id, 0);
      }
    },
    [tracks, isPlaying, startPlaybackAt]
  );

  const handlePrevNextTrack = useCallback(
    (dir: -1 | 1) => {
      if (tracks.length === 0) return;
      const idx = tracks.findIndex((t) => t.id === activeTrackId);
      const nextIdx = (idx + dir + tracks.length) % tracks.length;
      handleSelectTrack(tracks[nextIdx].id, isPlaying);
    },
    [tracks, activeTrackId, isPlaying, handleSelectTrack]
  );

  const handleAddFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const eng = engineRef.current;
      if (!eng) return;
      const files = Array.from(fileList);
      const decoded: TrackItem[] = [];
      for (const file of files) {
        try {
          const item = await decodeAudioFile(eng.ctx, file);
          decoded.push(item);
        } catch {
          // skip unreadable file
        }
      }
      if (decoded.length > 0) {
        tracksRef.current = [...tracksRef.current, ...decoded];
        setTracks((prev) => [...prev, ...decoded]);
        if (!activeTrackId) {
          setActiveTrackId(decoded[0].id);
        }
      }
    },
    [activeTrackId]
  );

  const handleAddOnlineTrack = useCallback(
    async (item: OnlineTrackResult, autoPlay = false): Promise<TrackItem> => {
      const eng = engineRef.current;
      if (!eng) {
        throw new Error('Аудиодвижок не инициализирован');
      }
      const decoded = await decodeOnlineTrack(eng.ctx, item);
      tracksRef.current = [...tracksRef.current, decoded];
      setTracks((prev) => [...prev, decoded]);

      if (autoPlay || !activeTrackIdRef.current) {
        setActiveTrackId(decoded.id);
        activeTrackIdRef.current = decoded.id;
        setMaster((m) => ({
          ...m,
          loopStart: 0,
          loopEnd: Math.min(8, decoded.duration),
        }));
      }
      if (autoPlay) {
        await startPlaybackAt(decoded.id, 0);
      }
      return decoded;
    },
    [startPlaybackAt]
  );

  const handleRemoveTrack = (id: string) => {
    if (tracks.length <= 1) return;
    const nextTracks = tracks.filter((t) => t.id !== id);
    setTracks(nextTracks);
    if (activeTrackId === id && nextTracks[0]) {
      handleSelectTrack(nextTracks[0].id, isPlaying);
    }
  };

  const handleMoveTrack = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= tracks.length) return;
    const copy = [...tracks];
    const [item] = copy.splice(idx, 1);
    copy.splice(target, 0, item);
    setTracks(copy);
  };

  const handleApplyPreset = (presetId: string) => {
    setActivePresetId(presetId);
    const allPresets = [...userPresets, ...FACTORY_PRESETS];
    const preset = allPresets.find((p) => p.id === presetId);
    if (!preset) return;
    setEqBands(preset.eqBands.map((b) => ({...b})));
    setVstSlots(
      preset.vstSlots.map((s) => ({
        ...s,
        id: `vst_${s.type}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        params: {...s.params},
      }))
    );
  };

  const handleSaveUserPreset = () => {
    const trimmed = newPresetName.trim();
    if (!trimmed) return;
    const newPreset: MasteringPreset = {
      id: `user_${Date.now()}`,
      name: trimmed,
      category: 'Мои пресеты',
      description: `Сохранённая цепь (${eqBands.filter((b) => b.enabled).length} полос EQ, ${vstSlots.length} VST)`,
      eqBands: eqBands.map((b) => ({...b})),
      vstSlots: vstSlots.map(({customIrBuffer: _b, ...rest}) => ({
        ...rest,
        params: {...rest.params},
      })),
    };
    setUserPresets((prev) => [newPreset, ...prev]);
    setActivePresetId(newPreset.id);
    setNewPresetName('');
    setSavingPreset(false);
  };

  const handleDeleteUserPreset = (id: string) => {
    setUserPresets((prev) => prev.filter((p) => p.id !== id));
    if (activePresetId === id) setActivePresetId('custom');
  };

  const handleRunAutoMaster = () => {
    const trk = tracks.find((t) => t.id === activeTrackId);
    if (!trk) return;
    const res = analyzeTrackAndAutoMaster(trk.buffer);
    setEqBands(res.eqBands);
    setVstSlots(res.vstSlots);
    setActivePresetId('custom');
    setAutoMasterBanner(res.summary);
  };

  const handleToggleSlowedReverb = () => {
    if (!slowedMode) {
      setSlowedMode(true);
      setNightcoreMode(false);
      setMaster((m) => ({...m, playbackRate: 0.84, preservePitch: false}));
      setVstSlots((prev) => {
        const hasRev = prev.some((s) => s.type === 'convolution_reverb');
        if (hasRev) {
          return prev.map((s) =>
            s.type === 'convolution_reverb'
              ? {
                  ...s,
                  bypass: false,
                  enabled: true,
                  mix: 34,
                  params: {...s.params, decaySec: 3.1, dampingHz: 5200},
                }
              : s
          );
        }
        const rev = createVSTSlot('convolution_reverb');
        rev.mix = 34;
        rev.params = {decaySec: 3.1, preDelayMs: 28, dampingHz: 5200, lowCutHz: 150};
        return [rev, ...prev];
      });
    } else {
      setSlowedMode(false);
      setMaster((m) => ({...m, playbackRate: 1.0, preservePitch: true}));
      setVstSlots((prev) =>
        prev.map((s) =>
          s.type === 'convolution_reverb' ? {...s, bypass: true} : s
        )
      );
    }
  };

  const handleToggleNightcore = () => {
    if (!nightcoreMode) {
      setNightcoreMode(true);
      if (slowedMode) {
        setSlowedMode(false);
        setVstSlots((prev) =>
          prev.map((s) =>
            s.type === 'convolution_reverb' ? {...s, bypass: true} : s
          )
        );
      }
      setMaster((m) => ({...m, playbackRate: 1.24, preservePitch: false}));
    } else {
      setNightcoreMode(false);
      setMaster((m) => ({...m, playbackRate: 1.0, preservePitch: true}));
    }
  };

  // Close effects dropdown on outside click
  useEffect(() => {
    if (!effectsMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (effectsMenuRef.current && !effectsMenuRef.current.contains(e.target as Node)) {
        setEffectsMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [effectsMenuOpen]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        handleSeek(currentTimeRef.current - (e.shiftKey ? 5 : 1));
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        handleSeek(currentTimeRef.current + (e.shiftKey ? 5 : 1));
      } else if (e.code === 'Escape') {
        setEffectsMenuOpen(false);
      } else if (e.key.toLowerCase() === 'b') {
        setMaster((m) => ({...m, globalBypass: !m.globalBypass}));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleTogglePlay, handleSeek]);

  const activeTrack = tracks.find((t) => t.id === activeTrackId);
  const activeTrackBpm = useMemo(
    () => (activeTrack ? estimateTrackBpm(activeTrack.buffer) : 0),
    [activeTrack]
  );

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setGlobalDragOver(true);
      }}
      onDragLeave={() => setGlobalDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setGlobalDragOver(false);
        if (e.dataTransfer.files?.length) {
          handleAddFiles(e.dataTransfer.files);
        }
      }}
      className="flex flex-col h-[100dvh] w-screen overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)] select-none"
    >
      {/* Top Bar Contract: 1 Row, 3 Zones */}
      <header className="flex items-center justify-between gap-3 sm:gap-8 px-3 sm:px-4 py-2 sm:py-2.5 bg-[var(--bg-panel)] border-b border-[var(--border-hairline)] shrink-0">
        {/* Zone 1: Single-line Wordmark */}
        <div className="text-sm sm:text-base font-bold tracking-tight text-[var(--text-primary)] whitespace-nowrap shrink-0">
          Sonora Lab
        </div>

        {/* Zone 2: Desktop Navigation Tabs (Mobile uses bottom thumb bar) */}
        <nav className="hidden md:flex items-center gap-6 overflow-x-auto">
          {(
            [
              {id: 'analyze', label: 'Анализ'},
              {id: 'eq', label: 'Эквалайзер'},
              {id: 'vst', label: 'VST Стойка'},
              {id: 'queue', label: 'Очередь'},
            ] as Array<{id: WorkspaceTab; label: string}>
          ).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`py-1 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-[var(--accent)] text-[var(--text-primary)] font-semibold'
                    : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single Primary Action */}
        <div className="shrink-0">
          <button
            type="button"
            onClick={() => setShowExportModal(true)}
            className="flex items-center gap-1.5 px-3 sm:px-3.5 py-1.5 text-xs font-semibold rounded bg-[var(--accent)] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Экспорт WAV</span>
            <span className="sm:hidden">Экспорт</span>
          </button>
        </div>
      </header>

      {/* Secondary Workspace Calibration Strip (Presets + Effects + Quick Upload) */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4 py-1.5 bg-[var(--bg-surface)] border-b border-[var(--border-hairline)] shrink-0 text-xs">
        <div className="flex items-center gap-1.5 sm:gap-2.5 flex-1 sm:flex-initial min-w-0">
          <span className="text-[11px] text-[var(--text-muted)] whitespace-nowrap hidden sm:inline">
            Пресет цепи:
          </span>
          <select
            aria-label="Выбор пресета"
            value={activePresetId}
            onChange={(e) => handleApplyPreset(e.target.value)}
            className="flex-1 sm:flex-initial min-w-0 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded px-2 py-1 text-[11px] text-[var(--text-primary)] sm:max-w-[260px]"
          >
            <option value="custom">Пользовательская цепь</option>
            {userPresets.length > 0 && (
              <optgroup label="Мои сохранённые пресеты">
                {userPresets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </optgroup>
            )}
            {Array.from(new Set(FACTORY_PRESETS.map((p) => p.category))).map((cat) => (
              <optgroup key={cat} label={cat}>
                {FACTORY_PRESETS.filter((p) => p.category === cat).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>

          {savingPreset ? (
            <div className="flex items-center gap-1">
              <input
                type="text"
                autoFocus
                placeholder="Название пресета..."
                value={newPresetName}
                onChange={(e) => setNewPresetName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSaveUserPreset();
                  if (e.key === 'Escape') setSavingPreset(false);
                }}
                className="px-2 py-1 text-[11px] bg-[var(--bg-panel)] border border-[var(--accent)] rounded text-[var(--text-primary)] w-36 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleSaveUserPreset}
                className="px-2 py-1 text-[11px] font-medium rounded bg-[var(--accent)] text-[var(--accent-contrast)]"
              >
                OK
              </button>
              <button
                type="button"
                onClick={() => setSavingPreset(false)}
                className="px-1.5 py-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                Отмена
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setSavingPreset(true)}
              className="flex items-center gap-1 px-2 py-1 text-[11px] rounded border border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] whitespace-nowrap shrink-0"
              title="Сохранить текущие настройки EQ и VST в пресет"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Сохранить пресет</span>
            </button>
          )}

          {activePresetId.startsWith('user_') && (
            <button
              type="button"
              onClick={() => handleDeleteUserPreset(activePresetId)}
              className="p-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[var(--text-muted)] hover:text-[var(--danger)] shrink-0"
              title="Удалить выбранный пользовательский пресет"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}

          {(() => {
            const cur = [...userPresets, ...FACTORY_PRESETS].find(
              (p) => p.id === activePresetId
            );
            return cur ? (
              <span className="text-[11px] text-[var(--text-muted)] hidden xl:inline truncate max-w-[380px]">
                {cur.description}
              </span>
            ) : null;
          })()}
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {activeTrackBpm > 0 && (
            <span
              className="hidden md:inline font-mono tabular-nums text-[11px] text-[var(--accent)] px-1.5 py-0.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-panel)]"
              title="Автоматически определённый темп трека (с учётом скорости)"
            >
              ~{Math.round(activeTrackBpm * master.playbackRate)} BPM
            </span>
          )}
          {(() => {
            const activeFxCount =
              (master.effect8D ? 1 : 0) +
              (slowedMode ? 1 : 0) +
              (nightcoreMode ? 1 : 0) +
              (master.vocalCancel ? 1 : 0) +
              (master.lofiRain ? 1 : 0);
            return (
              <div ref={effectsMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setEffectsMenuOpen((o) => !o)}
                  className={`flex items-center gap-1 px-2 sm:px-2.5 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap ${
                    activeFxCount > 0 || effectsMenuOpen
                      ? 'border-[var(--accent)] bg-[var(--accent-muted)] text-[var(--text-primary)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <Wand2 className="w-3.5 h-3.5 text-[var(--accent)]" />
                  <span className="hidden sm:inline">
                    Улучшение и эффекты{activeFxCount > 0 ? ` (${activeFxCount})` : ''}
                  </span>
                  <span className="sm:hidden">
                    Эффекты{activeFxCount > 0 ? ` (${activeFxCount})` : ''}
                  </span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform ${
                      effectsMenuOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {effectsMenuOpen && (
                  <div className="fixed sm:absolute left-2 right-2 sm:left-auto sm:right-0 mt-1.5 sm:w-72 z-50 rounded-md border border-[var(--border-strong)] bg-[var(--bg-panel)] shadow-2xl p-1.5 space-y-1">
                    <button
                      type="button"
                      onClick={() => {
                        handleRunAutoMaster();
                        setEffectsMenuOpen(false);
                      }}
                      className="w-full flex items-start gap-2.5 px-2.5 py-2 rounded text-left hover:bg-[var(--bg-surface)] transition-colors border border-transparent hover:border-[var(--accent)]"
                    >
                      <Sparkles className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-[var(--text-primary)]">
                          Авто-Мастеринг трека
                        </div>
                        <div className="text-[10px] text-[var(--text-muted)] leading-snug">
                          Изучит текущий трек и сам настроит эквалайзер, громкость и динамику
                        </div>
                      </div>
                    </button>

                    <div className="h-px bg-[var(--border-hairline)] my-1" />

                    <button
                      type="button"
                      onClick={() =>
                        setMaster((m) => ({...m, effect8D: !m.effect8D}))
                      }
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded text-left transition-colors ${
                        master.effect8D
                          ? 'bg-[var(--accent-muted)] text-[var(--text-primary)]'
                          : 'hover:bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <Orbit className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-[var(--text-primary)]">
                            8D Аудио (Звук вокруг)
                          </div>
                          <div className="text-[10px] text-[var(--text-muted)]">
                            Плавное вращение звука (для наушников)
                          </div>
                        </div>
                      </div>
                      <span
                        className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                          master.effect8D
                            ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--accent-contrast)]'
                            : 'border-[var(--border-strong)]'
                        }`}
                      >
                        {master.effect8D && <Check className="w-3 h-3" />}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={handleToggleSlowedReverb}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded text-left transition-colors ${
                        slowedMode
                          ? 'bg-[var(--accent-muted)] text-[var(--text-primary)]'
                          : 'hover:bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <Waves className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-[var(--text-primary)]">
                            Slowed + Reverb
                          </div>
                          <div className="text-[10px] text-[var(--text-muted)]">
                            Замедление 0.84x и глубокое эхо
                          </div>
                        </div>
                      </div>
                      <span
                        className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                          slowedMode
                            ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--accent-contrast)]'
                            : 'border-[var(--border-strong)]'
                        }`}
                      >
                        {slowedMode && <Check className="w-3 h-3" />}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={handleToggleNightcore}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded text-left transition-colors ${
                        nightcoreMode
                          ? 'bg-[var(--accent-muted)] text-[var(--text-primary)]'
                          : 'hover:bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <Zap className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-[var(--text-primary)]">
                            Nightcore (1.24x)
                          </div>
                          <div className="text-[10px] text-[var(--text-muted)]">
                            Ускорение темпа и поднятие тональности
                          </div>
                        </div>
                      </div>
                      <span
                        className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                          nightcoreMode
                            ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--accent-contrast)]'
                            : 'border-[var(--border-strong)]'
                        }`}
                      >
                        {nightcoreMode && <Check className="w-3 h-3" />}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setMaster((m) => ({...m, lofiRain: !m.lofiRain}))
                      }
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded text-left transition-colors ${
                        master.lofiRain
                          ? 'bg-[var(--accent-muted)] text-[var(--text-primary)]'
                          : 'hover:bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <CloudRain className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-[var(--text-primary)]">
                            Дождь и Винил (Lo-Fi фон)
                          </div>
                          <div className="text-[10px] text-[var(--text-muted)]">
                            Мягкий шум дождя и тёплое потрескивание пластинки
                          </div>
                        </div>
                      </div>
                      <span
                        className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                          master.lofiRain
                            ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--accent-contrast)]'
                            : 'border-[var(--border-strong)]'
                        }`}
                      >
                        {master.lofiRain && <Check className="w-3 h-3" />}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setMaster((m) => ({...m, vocalCancel: !m.vocalCancel}))
                      }
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded text-left transition-colors ${
                        master.vocalCancel
                          ? 'bg-[var(--accent-muted)] text-[var(--text-primary)]'
                          : 'hover:bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <MicOff className="w-4 h-4 text-[var(--warn)] shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-[var(--text-primary)]">
                            Минусовка (Убрать голос)
                          </div>
                          <div className="text-[10px] text-[var(--text-muted)]">
                            Вырезает вокал по центру, оставляя бас
                          </div>
                        </div>
                      </div>
                      <span
                        className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                          master.vocalCancel
                            ? 'bg-[var(--warn)] border-[var(--warn)] text-black'
                            : 'border-[var(--border-strong)]'
                        }`}
                      >
                        {master.vocalCancel && <Check className="w-3 h-3" />}
                      </span>
                    </button>
                  </div>
                )}
              </div>
            );
          })()}

          <input
            ref={fileDropInputRef}
            type="file"
            multiple
            accept="audio/*,.wav,.flac,.mp3,.ogg,.m4a,.aiff"
            onChange={(e) => {
              if (e.target.files?.length) handleAddFiles(e.target.files);
              e.target.value = '';
            }}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileDropInputRef.current?.click()}
            className="flex items-center gap-1.5 px-2 sm:px-2.5 py-1 text-[11px] rounded border border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] whitespace-nowrap"
            title="Добавить аудиофайлы с устройства"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Добавить файлы</span>
          </button>
        </div>
      </div>

      {autoMasterBanner && (
        <div className="flex items-center justify-between px-3 sm:px-4 py-1 bg-[var(--accent-muted)] border-b border-[var(--border-hairline)] text-[11px] font-mono text-[var(--text-primary)] shrink-0">
          <span className="truncate">{autoMasterBanner}</span>
          <button
            type="button"
            onClick={() => setAutoMasterBanner(null)}
            className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] ml-3 shrink-0"
          >
            Скрыть
          </button>
        </div>
      )}

      {/* Main Split Console: Left Rack/Queue Rail + Main Stage */}
      <div className="flex-1 flex min-h-0 overflow-hidden p-1.5 sm:p-2.5 gap-2.5">
        {/* Left Studio Rail (Visible on lg+ screens) */}
        <aside className="hidden lg:flex flex-col w-72 shrink-0 gap-2.5 min-h-0">
          {/* Quick DSP & VST Signal Chain */}
          <div className="flex flex-col bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-md overflow-hidden min-h-0 max-h-[52%]">
            <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                <Layers className="w-3.5 h-3.5 text-[var(--accent)]" />
                <span>Цепь обработки</span>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('vst')}
                className="text-[11px] text-[var(--accent)] hover:underline"
              >
                Открыть стойку
              </button>
            </div>

            <div className="overflow-y-auto p-2 space-y-1.5 text-xs">
              <button
                type="button"
                onClick={() => setActiveTab('eq')}
                className="w-full flex items-center justify-between px-2.5 py-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[var(--accent)] text-left transition-colors"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Sliders className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                  <span className="truncate font-medium">12-Band M/S EQ</span>
                </div>
                <span className="font-mono text-[10px] text-[var(--text-muted)] shrink-0">
                  {eqBands.filter((b) => b.enabled).length} актив.
                </span>
              </button>

              {vstSlots.map((slot) => (
                <div
                  key={slot.id}
                  className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] ${
                    slot.bypass ? 'opacity-50' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setActiveTab('vst')}
                    className="truncate text-left flex-1 text-[var(--text-primary)] hover:text-[var(--accent)]"
                  >
                    {slot.name}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setVstSlots((prev) =>
                        prev.map((s) =>
                          s.id === slot.id ? {...s, bypass: !s.bypass} : s
                        )
                      )
                    }
                    className={`p-1 rounded border transition-colors shrink-0 ${
                      !slot.bypass
                        ? 'bg-[var(--accent)] text-[var(--accent-contrast)] border-[var(--accent)]'
                        : 'bg-[var(--bg-panel)] text-[var(--text-muted)] border-[var(--border-hairline)]'
                    }`}
                    title={slot.bypass ? 'Включить слот' : 'Bypass слота'}
                  >
                    <Power className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Quick Queue Rail */}
          <div className="flex-1 flex flex-col bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-md overflow-hidden min-h-0">
            <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]">
              <span className="text-xs font-semibold text-[var(--text-primary)]">
                Очередь ({tracks.length})
              </span>
              <button
                type="button"
                onClick={() => setActiveTab('queue')}
                className="text-[11px] text-[var(--accent)] hover:underline"
              >
                Управление
              </button>
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-hairline)]">
              {tracks.map((trk) => {
                const active = trk.id === activeTrackId;
                return (
                  <button
                    key={trk.id}
                    type="button"
                    onClick={() => handleSelectTrack(trk.id, true)}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-left transition-colors ${
                      active
                        ? 'bg-[var(--accent-muted)] text-[var(--accent)]'
                        : 'hover:bg-[var(--bg-surface)] text-[var(--text-primary)]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        {active && isPlaying && (
                          <Play className="w-2.5 h-2.5 fill-current shrink-0" />
                        )}
                        <span className="text-xs font-medium truncate">
                          {trk.name}
                        </span>
                      </div>
                      <span className="text-[10px] font-mono text-[var(--text-muted)]">
                        {trk.bitDepthLabel} · {(trk.sampleRate / 1000).toFixed(1)}k
                      </span>
                    </div>
                    <span className="text-[11px] font-mono tabular-nums text-[var(--text-secondary)] shrink-0">
                      {formatTime(trk.duration).slice(0, 5)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </aside>

        {/* Primary Workspace Viewport */}
        <main className="flex-1 min-w-0 min-h-0 flex flex-col overflow-y-auto lg:overflow-hidden">
          {activeTab === 'analyze' && (
            <VisualizersStage
              engine={engineRef.current}
              layout={visLayout}
              onLayoutChange={setVisLayout}
              slots={visSlots}
              onUpdateSlot={(id, patch) =>
                setVisSlots((prev) =>
                  prev.map((s) => (s.id === id ? {...s, ...patch} : s))
                )
              }
              eqBands={eqBands}
              isPlaying={isPlaying}
              theme={theme}
            />
          )}

          {activeTab === 'eq' && (
            <ParametricEQPanel
              engine={engineRef.current}
              bands={eqBands}
              onChangeBands={(next) => {
                setActivePresetId('custom');
                setEqBands(next);
              }}
              autoGainEq={master.autoGainEq}
              onToggleAutoGain={() =>
                setMaster((m) => ({...m, autoGainEq: !m.autoGainEq}))
              }
            />
          )}

          {activeTab === 'vst' && (
            <VSTRackPanel
              ctx={engineRef.current?.ctx || null}
              eqBands={eqBands}
              vstSlots={vstSlots}
              onChangeSlots={(next) => {
                setActivePresetId('custom');
                setVstSlots(next);
              }}
              onImportPreset={(nextEq, nextVst) => {
                setActivePresetId('custom');
                if (nextEq) setEqBands(nextEq);
                if (nextVst) setVstSlots(nextVst);
              }}
              compileStatuses={compileStatuses}
            />
          )}

          {activeTab === 'queue' && (
            <QueuePanel
              tracks={tracks}
              activeTrackId={activeTrackId}
              isPlaying={isPlaying}
              master={master}
              currentTime={currentTime}
              onSelectTrack={handleSelectTrack}
              onAddFiles={handleAddFiles}
              onAddOnlineTrack={handleAddOnlineTrack}
              onRemoveTrack={handleRemoveTrack}
              onMoveTrack={handleMoveTrack}
              onUpdateMaster={(patch) => setMaster((m) => ({...m, ...patch}))}
            />
          )}
        </main>
      </div>

      {/* Bottom Docked Master Transport & Waveform Scrubber */}
      <TransportScrubberBar
        engine={engineRef.current}
        track={activeTrack}
        isPlaying={isPlaying}
        currentTime={currentTime}
        master={master}
        onTogglePlay={handleTogglePlay}
        onStop={handleStop}
        onPrevTrack={() => handlePrevNextTrack(-1)}
        onNextTrack={() => handlePrevNextTrack(1)}
        onSeek={handleSeek}
        onUpdateMaster={(patch) => setMaster((m) => ({...m, ...patch}))}
      />

      {/* Mobile Bottom Thumb Navigation Bar */}
      <nav className="md:hidden grid grid-cols-4 bg-[var(--bg-panel)] border-t border-[var(--border-hairline)] shrink-0">
        {(
          [
            {id: 'analyze', label: 'Анализ', icon: Activity},
            {id: 'eq', label: 'Эквалайзер', icon: Sliders},
            {id: 'vst', label: 'VST Стойка', icon: Layers},
            {id: 'queue', label: 'Очередь', icon: ListMusic},
          ] as Array<{id: WorkspaceTab; label: string; icon: React.ComponentType<{className?: string}>}>
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`flex flex-col items-center justify-center gap-0.5 py-2 text-[10px] font-medium transition-colors ${
                active
                  ? 'text-[var(--accent)] bg-[var(--accent-muted)] font-semibold'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Export Modal */}
      {showExportModal && (
        <ExportModal
          tracks={tracks}
          activeTrackId={activeTrackId}
          eqBands={eqBands}
          vstSlots={vstSlots}
          master={master}
          onClose={() => setShowExportModal(false)}
        />
      )}

      {/* Global Drag-Drop Overlay */}
      {globalDragOver && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-black/60 border-2 border-dashed border-[var(--accent)]">
          <div className="px-6 py-4 rounded-md bg-[var(--bg-panel)] border border-[var(--accent)] text-sm font-semibold text-[var(--text-primary)]">
            Отпустите аудиофайлы (WAV, FLAC, MP3, OGG), чтобы добавить в очередь
          </div>
        </div>
      )}
    </div>
  );
}
