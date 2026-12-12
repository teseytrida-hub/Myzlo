export type ThemeId = 'console';

export type WorkspaceTab = 'analyze' | 'eq' | 'vst' | 'queue';

export type EQFilterType =
  | 'peaking'
  | 'lowshelf'
  | 'highshelf'
  | 'lowpass'
  | 'highpass'
  | 'notch'
  | 'bandpass'
  | 'tilt'
  | 'allpass';

export type EQSlope = 12 | 24 | 36 | 48;

export type EQRouting = 'stereo' | 'mid' | 'side' | 'left' | 'right';

export interface EQBand {
  id: string;
  enabled: boolean;
  solo: boolean;
  freq: number; // 20 - 20000 Hz
  gain: number; // -24 to +24 dB
  q: number; // 0.1 to 24
  type: EQFilterType;
  slope: EQSlope;
  routing: EQRouting;
  dynamicEnabled: boolean;
  dynamicThreshold: number; // -60 to 0 dBFS
  dynamicRatio: number; // 1 to 10
  color: string;
}

export type VSTModuleType =
  | 'multiband_comp'
  | 'bus_comp'
  | 'tape_saturator'
  | 'stereo_imager'
  | 'deesser'
  | 'transient_shaper'
  | 'convolution_reverb'
  | 'stereo_delay'
  | 'limiter'
  | 'custom_worklet';

export interface VSTSlot {
  id: string;
  type: VSTModuleType;
  name: string;
  vendor: string;
  enabled: boolean;
  bypass: boolean;
  solo?: boolean;
  mix: number; // 0 - 100 %
  params: Record<string, number>;
  customCode?: string;
  customIrName?: string;
  customIrBuffer?: AudioBuffer | null;
}

export interface TrackItem {
  id: string;
  name: string;
  artist?: string;
  duration: number;
  sampleRate: number;
  channels: number;
  bitDepthLabel: string;
  source: 'demo' | 'file' | 'online';
  fileSize?: number;
  buffer: AudioBuffer;
  peaks: Float32Array; // 1024-bucket normalized min/max peaks
}

export type OnlineTrackSource = 'soundcloud' | 'hearthis' | 'audius' | 'openverse' | 'archive' | 'url';

export interface OnlineTrackResult {
  id: string;
  source: OnlineTrackSource;
  title: string;
  artist: string;
  durationSec: number;
  isPreview: boolean;
  streamParam: string;
  artworkUrl?: string;
  formatLabel: string;
}

export type RepeatMode = 'off' | 'track' | 'queue';

export interface MasterChannelState {
  preGainDb: number; // -24 to +24
  masterVolumeDb: number; // -60 to +12
  pan: number; // -1 to +1
  stereoWidth: number; // 0 to 200 %
  playbackRate: number; // 0.25 to 2.0
  preservePitch: boolean;
  mono: boolean;
  phaseInvertL: boolean;
  phaseInvertR: boolean;
  swapLR: boolean;
  globalBypass: boolean;
  autoGainEq: boolean;
  crossfadeSec: number; // 0 to 8
  repeatMode: RepeatMode;
  loopRegionEnabled: boolean;
  loopStart: number; // seconds
  loopEnd: number; // seconds
  effect8D: boolean;
  vocalCancel: boolean;
  lofiRain: boolean;
}

export type VisualizerType =
  | 'spectrum'
  | 'spectrogram'
  | 'oscilloscope'
  | 'vectorscope'
  | 'vu_lufs'
  | 'eq_phase'
  | 'rta_octave'
  | 'radial_spectrum'
  | 'waveform_3d'
  | 'harmonic_orb';

export type VisualizerPalette =
  | 'cyan'
  | 'inferno'
  | 'viridis'
  | 'amber'
  | 'plasma'
  | 'monochrome';

export type SpectrumDisplayMode = 'curve' | 'bars' | 'filled' | 'pre_post';

export type FrequencyScale = 'log' | 'linear';

export interface VisualizerSettings {
  fftSize: 1024 | 2048 | 4096 | 8192 | 16384;
  smoothing: number; // 0 to 0.96
  slopeDbOct: 0 | 3 | 4.5 | 6;
  minDb: number; // -120 to -60
  maxDb: number; // -12 to +6
  freqScale: FrequencyScale;
  minFreq: number; // 20 - 100
  maxFreq: number; // 16000 - 22000
  palette: VisualizerPalette;
  spectrumMode: SpectrumDisplayMode;
  peakHold: boolean;
  peakDecay: number; // 0.05 to 2.0
  showPreSpectrum: boolean;
  showGrid: boolean;
  gridDensity: 'low' | 'medium' | 'high';
  lineWidth: number; // 1 to 3.5
  phosphorPersistence: number; // 0 to 0.94
  oscTrigger: boolean;
  oscZoomX: number; // 1 to 8
  oscZoomY: number; // 0.5 to 4
  oscChannels: 'stereo' | 'mid_side' | 'left' | 'right';
  vectorMode: 'lissajous' | 'polar';
  vectorRotation45: boolean;
  waterfallSpeed: 1 | 2 | 3 | 4;
  vuBallistics: 'vintage' | 'ppm' | 'fast';
  vuTargetLufs: number; // -24 to -6
  showPhaseResponse: boolean;
  radialMirror: boolean;
  radialSpinSpeed: number; // 0 to 2
  terrainTilt: number; // 0.2 to 0.9
  terrainRows: number; // 12 to 40
  orbComplexity: number; // 1 to 8
}

export interface VisualizerSlotConfig {
  id: string;
  title: string;
  type: VisualizerType;
  settings: VisualizerSettings;
}

export type VisualizerLayout = '1x1' | '2x1' | '2x2' | '1+2';

export interface MeteringTelemetry {
  peakL: number; // dBFS
  peakR: number; // dBFS
  rmsL: number; // dBFS
  rmsR: number; // dBFS
  truePeakMax: number; // dBTP
  momentaryLufs: number;
  shortTermLufs: number;
  integratedLufs: number;
  lra: number;
  crestFactorDb: number;
  correlation: number; // -1 to +1
  stereoBalance: number; // -1 to +1
  gainReductionDb: number;
}

export interface MasteringPreset {
  id: string;
  name: string;
  category: string;
  description: string;
  eqBands: EQBand[];
  vstSlots: Omit<VSTSlot, 'customIrBuffer'>[];
}

export type ExportBitDepth = '16' | '24' | '32f';
export type ExportSampleRate = 44100 | 48000 | 88200 | 96000;
export type ExportDither = 'none' | 'tpdf' | 'noise_shaping';
export type ExportNormalize = 'none' | 'lufs_14' | 'lufs_9' | 'tp_1';
export type ExportScope = 'track' | 'loop' | 'queue';

export interface ExportSettings {
  bitDepth: ExportBitDepth;
  sampleRate: ExportSampleRate;
  dither: ExportDither;
  normalize: ExportNormalize;
  scope: ExportScope;
  fileName: string;
}
