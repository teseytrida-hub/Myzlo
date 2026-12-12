import type {EQBand, MasteringPreset, VSTModuleType, VSTSlot} from '../types/audio';

export const EQ_BAND_COLORS = [
  '#ef4444',
  '#f97316',
  '#f59e0b',
  '#eab308',
  '#84cc16',
  '#10b981',
  '#06b6d4',
  '#0ea5e9',
  '#3b82f6',
  '#6366f1',
  '#8b5cf6',
  '#ec4899',
];

export function createDefaultEQBands(): EQBand[] {
  const freqs = [32, 64, 125, 250, 500, 1000, 2000, 4000, 6500, 10000, 14000, 18000];
  return freqs.map((freq, idx) => ({
    id: `eq_band_${idx + 1}`,
    enabled: idx < 8,
    solo: false,
    freq,
    gain: 0,
    q: idx === 0 || idx === 11 ? 0.71 : 1.2,
    type: idx === 0 ? 'highpass' : idx === 11 ? 'lowpass' : 'peaking',
    slope: 12,
    routing: 'stereo',
    dynamicEnabled: false,
    dynamicThreshold: -18,
    dynamicRatio: 2.0,
    color: EQ_BAND_COLORS[idx % EQ_BAND_COLORS.length],
  }));
}

export const DEFAULT_CUSTOM_VST_CODE = `// Пользовательский DSP-процессор (AudioWorklet Kernel)
// Входные переменные: l (Left), r (Right), sr (SampleRate),
// p1 (Drive 0..1), p2 (Tilt 0..1), p3 (Width 0..1), p4 (Level 0..1)
// Верните массив [outL, outR]
const drive = 1 + p1 * 5.0;
const satL = Math.tanh(l * drive) / Math.tanh(drive);
const satR = Math.tanh(r * drive) / Math.tanh(drive);
const mid = (satL + satR) * 0.5;
const side = (satL - satR) * 0.5 * (0.5 + p3 * 1.5);
const gain = 0.5 + p4 * 1.0;
return [(mid + side) * gain, (mid - side) * gain];`;

export const VST_MODULE_CATALOG: Array<{
  type: VSTModuleType;
  name: string;
  vendor: string;
  description: string;
  defaultParams: Record<string, number>;
}> = [
  {
    type: 'multiband_comp',
    name: 'Multiband Master Comp',
    vendor: 'Sonora Dynamics',
    description: '3-полосный кроссовер (Low / Mid / High) с независимым порогом и сжатием',
    defaultParams: {
      lowCross: 140,
      highCross: 3200,
      lowThresh: -18,
      midThresh: -16,
      highThresh: -16,
      ratio: 2.5,
      attack: 12,
      release: 120,
      makeup: 1.5,
    },
  },
  {
    type: 'bus_comp',
    name: 'VCA Glue Bus Compressor',
    vendor: 'Sonora Analog',
    description: 'Склеивающий шинный компрессор с sidechain-фильтром высоких частот',
    defaultParams: {
      threshold: -14,
      ratio: 3.0,
      attack: 10,
      release: 100,
      knee: 6,
      scHpf: 90,
      makeup: 1.0,
    },
  },
  {
    type: 'tape_saturator',
    name: 'Studer Tape & Tube Saturator',
    vendor: 'Sonora Harmonic',
    description: 'Чётные и нечётные гармоники магнитной ленты и триодного каскада',
    defaultParams: {
      drive: 2.4,
      bias: 0.15,
      warmthHz: 15500,
      evenOdd: 0.45,
      outputDb: -0.5,
    },
  },
  {
    type: 'stereo_imager',
    name: 'M/S Multiband Stereo Imager',
    vendor: 'Sonora Spatial',
    description: 'Управление шириной стереополя, моно-фокус низких частот и баланс',
    defaultParams: {
      lowMonoHz: 110,
      lowWidth: 65,
      midWidth: 110,
      highWidth: 130,
      haasMs: 0.0,
    },
  },
  {
    type: 'deesser',
    name: 'Precision Split De-Esser',
    vendor: 'Sonora Dynamics',
    description: 'Подавление сибилянтов и резких резонансов в выбранном диапазоне',
    defaultParams: {
      freq: 6800,
      q: 2.8,
      threshold: -22,
      reductionDb: 6,
    },
  },
  {
    type: 'transient_shaper',
    name: 'Dual Transient Designer',
    vendor: 'Sonora Dynamics',
    description: 'Независимое формирование атаки (щелчка) и сустейна (тела) сигнала',
    defaultParams: {
      attackGain: 2.5,
      sustainGain: -1.0,
      sensitivity: 0.6,
    },
  },
  {
    type: 'convolution_reverb',
    name: 'True-Stereo IR Convolution',
    vendor: 'Sonora Space',
    description: 'Сверточный ревербератор студийных пространств с загрузкой .WAV импульсов',
    defaultParams: {
      decaySec: 1.4,
      preDelayMs: 18,
      dampingHz: 8500,
      lowCutHz: 140,
    },
  },
  {
    type: 'stereo_delay',
    name: 'Ping-Pong Mastering Delay',
    vendor: 'Sonora Space',
    description: 'Точная стерео-задержка с кросс-фидбэком и фильтрацией хвоста',
    defaultParams: {
      timeLeftMs: 250,
      timeRightMs: 375,
      feedback: 28,
      highCutHz: 5200,
      lowCutHz: 180,
    },
  },
  {
    type: 'limiter',
    name: 'True-Peak Brickwall Limiter',
    vendor: 'Sonora Master',
    description: 'Финальный мастеринг-лимитер с защитой от межсэмпловых пиков (dBTP)',
    defaultParams: {
      ceiling: -1.0,
      driveDb: 2.0,
      releaseMs: 65,
      lookahead: 1,
    },
  },
  {
    type: 'custom_worklet',
    name: 'Custom VST / WAM Script Node',
    vendor: 'User DSP SDK',
    description: 'Программируемый JS AudioWorklet модуль с 4 макро-регуляторами',
    defaultParams: {
      p1: 0.35,
      p2: 0.5,
      p3: 0.55,
      p4: 0.5,
    },
  },
];

export function createVSTSlot(type: VSTModuleType): VSTSlot {
  const meta = VST_MODULE_CATALOG.find((m) => m.type === type) || VST_MODULE_CATALOG[0];
  return {
    id: `vst_${type}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    type: meta.type,
    name: meta.name,
    vendor: meta.vendor,
    enabled: true,
    bypass: false,
    mix: type === 'convolution_reverb' ? 18 : type === 'stereo_delay' ? 16 : 100,
    params: {...meta.defaultParams},
    customCode: type === 'custom_worklet' ? DEFAULT_CUSTOM_VST_CODE : undefined,
  };
}

export function createDefaultVSTRack(): VSTSlot[] {
  return [
    createVSTSlot('bus_comp'),
    createVSTSlot('tape_saturator'),
    createVSTSlot('stereo_imager'),
    createVSTSlot('limiter'),
  ];
}

export const FACTORY_PRESETS: MasteringPreset[] = [
  // ==================== БАС И БАЗОВЫЕ ====================
  {
    id: 'neutral_master',
    name: 'Ровный студийный баланс',
    category: 'Бас и базовые',
    description: 'Убирает лишний инфразвук и делает трек чистым и сбалансированным',
    eqBands: (() => {
      const b = createDefaultEQBands();
      b[0] = {...b[0], enabled: true, freq: 28, type: 'highpass', slope: 24, gain: 0};
      b[1] = {...b[1], enabled: true, freq: 65, gain: 0.6, q: 0.9};
      b[4] = {...b[4], enabled: true, freq: 340, gain: -0.8, q: 1.4};
      b[8] = {...b[8], enabled: true, freq: 11500, type: 'highshelf', gain: 0.9, q: 0.7};
      return b;
    })(),
    vstSlots: [
      {...createVSTSlot('bus_comp'), mix: 100, params: {threshold: -14, ratio: 2.0, attack: 15, release: 110, knee: 6, scHpf: 100, makeup: 0.8}},
      {...createVSTSlot('limiter'), mix: 100, params: {ceiling: -1.0, driveDb: 1.5, releaseMs: 70, lookahead: 1}},
    ],
  },
  {
    id: 'extreme_bass',
    name: 'Экстрим Бас (+9 dB)',
    category: 'Бас и базовые',
    description: 'Очень мощный и жирный бас как в машине с сабвуфером',
    eqBands: (() => {
      const b = createDefaultEQBands();
      b[0] = {...b[0], enabled: true, freq: 30, type: 'highpass', slope: 36};
      b[1] = {...b[1], enabled: true, freq: 58, type: 'lowshelf', gain: 9.0, q: 0.85};
      b[2] = {...b[2], enabled: true, freq: 110, gain: 3.5, q: 1.1};
      b[4] = {...b[4], enabled: true, freq: 360, gain: -2.4, q: 1.6};
      b[8] = {...b[8], enabled: true, freq: 9000, type: 'highshelf', gain: 2.0, q: 0.7};
      return b;
    })(),
    vstSlots: [
      {...createVSTSlot('tape_saturator'), mix: 80, params: {drive: 3.6, bias: 0.15, warmthHz: 15500, evenOdd: 0.4, outputDb: -2.0}},
      {...createVSTSlot('multiband_comp'), mix: 100, params: {lowCross: 145, highCross: 3500, lowThresh: -14, midThresh: -16, highThresh: -15, ratio: 3.5, attack: 8, release: 75, makeup: 1.5}},
      {...createVSTSlot('limiter'), mix: 100, params: {ceiling: -0.4, driveDb: 3.2, releaseMs: 42, lookahead: 1}},
    ],
  },
  {
    id: 'ultra_sub_808',
    name: 'Ультра-саб 808',
    category: 'Бас и базовые',
    description: 'Максимальная вибрация самых низких частот 40–75 Hz',
    eqBands: (() => {
      const b = createDefaultEQBands();
      b[0] = {...b[0], enabled: true, freq: 26, type: 'highpass', slope: 36};
      b[1] = {...b[1], enabled: true, freq: 48, gain: 10.5, q: 1.2, routing: 'mid'};
      b[2] = {...b[2], enabled: true, freq: 130, type: 'highpass', slope: 24, routing: 'side'};
      b[4] = {...b[4], enabled: true, freq: 280, gain: -2.8, q: 1.5};
      return b;
    })(),
    vstSlots: [
      {...createVSTSlot('stereo_imager'), mix: 100, params: {lowMonoHz: 130, lowWidth: 10, midWidth: 115, highWidth: 130, haasMs: 0}},
      {...createVSTSlot('tape_saturator'), mix: 75, params: {drive: 4.2, bias: 0.08, warmthHz: 15000, evenOdd: 0.35, outputDb: -2.5}},
      {...createVSTSlot('limiter'), mix: 100, params: {ceiling: -0.3, driveDb: 3.5, releaseMs: 38, lookahead: 1}},
    ],
  },
  {
    id: 'clear_loud',
    name: 'Чистый и громкий звук',
    category: 'Бас и базовые',
    description: 'Убирает глухоту, поднимает громкость и делает звук объёмнее',
    eqBands: (() => {
      const b = createDefaultEQBands();
      b[0] = {...b[0], enabled: true, freq: 32, type: 'highpass', slope: 24};
      b[1] = {...b[1], enabled: true, freq: 70, gain: 2.2, q: 0.9};
      b[4] = {...b[4], enabled: true, freq: 350, gain: -2.2, q: 1.5};
      b[7] = {...b[7], enabled: true, freq: 3400, gain: 2.0, q: 0.9};
      b[9] = {...b[9], enabled: true, freq: 11500, type: 'highshelf', gain: 2.8, q: 0.7};
      return b;
    })(),
    vstSlots: [
      {...createVSTSlot('stereo_imager'), mix: 100, params: {lowMonoHz: 110, lowWidth: 70, midWidth: 118, highWidth: 138, haasMs: 0}},
      {...createVSTSlot('bus_comp'), mix: 100, params: {threshold: -15, ratio: 2.6, attack: 10, release: 90, knee: 6, scHpf: 95, makeup: 2.0}},
      {...createVSTSlot('limiter'), mix: 100, params: {ceiling: -0.6, driveDb: 4.2, releaseMs: 55, lookahead: 1}},
    ],
  },
  {
    id: 'small_speakers',
    name: 'Для телефона и ноутбука',
    category: 'Бас и базовые',
    description: 'Плотное звучание на маленьких динамиках, чтобы был слышен бас',
    eqBands: (() => {
      const b = createDefaultEQBands();
      b[0] = {...b[0], enabled: true, freq: 95, type: 'highpass', slope: 24};
      b[2] = {...b[2], enabled: true, freq: 165, gain: 4.2, q: 1.2};
      b[6] = {...b[6], enabled: true, freq: 2600, gain: 2.5, q: 1.0};
      b[9] = {...b[9], enabled: true, freq: 9500, type: 'highshelf', gain: 1.8, q: 0.7};
      return b;
    })(),
    vstSlots: [
      {...createVSTSlot('tape_saturator'), mix: 70, params: {drive: 3.2, bias: 0.2, warmthHz: 14000, evenOdd: 0.6, outputDb: -0.8}},
      {...createVSTSlot('limiter'), mix: 100, params: {ceiling: -0.6, driveDb: 3.0, releaseMs: 55, lookahead: 1}},
    ],
  },

  // ==================== ХИП-ХОП, РЭП И ФОНК ====================
  {
    id: 'genre_trap_hiphop',
    name: 'Рэп / Трэп (Trap & Hip-Hop)',
    category: 'Хип-хоп, Рэп и Фонк',
    description: 'Мощный 808 суб-бас в моно, разборчивый речитатив и хрустящие хэты',
    eqBands: (() => {
      const b = createDefaultEQBands();
      b[0] = {...b[0], enabled: true, freq: 28, type: 'highpass', slope: 24};
      b[1] = {...b[1], enabled: true, freq: 52, gain: 4.6, q: 1.1, routing: 'mid'};
      b[2] = {...b[2], enabled: true, freq: 130, type: 'highpass', slope: 24, routing: 'side'};
      b[4] = {...b[4], enabled: true, freq: 320, gain: -2.0, q: 1.6};
      b[6] = {...b[6], enabled: true, freq: 2700, gain: 1.8, q: 1.1, routing: 'mid'};
      b[9] = {...b[9], enabled: true, freq: 10500, type: 'highshelf', gain: 2.6, q: 0.7};
      return b;
    })(),
    vstSlots: [
      {...createVSTSlot('stereo_imager'), mix: 100, params: {lowMonoHz: 125, lowWidth: 20, midWidth: 112, highWidth: 135, haasMs: 0}},
      {...createVSTSlot('multiband_comp'), mix: 100, params: {lowCross: 130, highCross: 3500, lowThresh: -14, midThresh: -16, highThresh: -15, ratio: 3.2, attack: 8, release: 80, makeup: 1.8}},
      {...createVSTSlot('limiter'), mix: 100, params: {ceiling: -0.5, driveDb: 3.4, releaseMs: 45, lookahead: 1}},
    ],
  },
  {
    id: 'genre_phonk',
    name: 'Фонк / Дрифт (Phonk)',
    category: 'Хип-хоп, Рэп и Фонк',
    description: 'Жёсткий насыщенный бас, плотная бочка и агрессивный тэйп-драйв',
    eqBands: (() => {
      const b = createDefaultEQBands();
      b[0] = {...b[0], enabled: true, freq: 30, type: 'highpass', slope: 36};
      b[1] = {...b[1], enabled: true, freq: 56, type: 'lowshelf', gain: 6.5, q: 0.9};
      b[3] = {...b[3], enabled: true, freq: 250, gain: -2.6, q: 1.6};
      b[6] = {...b[6], enabled: true, freq: 1900, gain: 2.2, q: 1.2};
      b[9] = {...b[9], enabled: true, freq: 8500, type: 'highshelf', gain: 1.8, q: 0.7};
      return b;
    })(),
    vstSlots: [
      {...createVSTSlot('tape_saturator'), mix: 90, params: {drive: 5.2, bias: 0.14, warmthHz: 14500, evenOdd: 0.35, outputDb: -1.8}},
      {...createVSTSlot('transient_shaper'), mix: 90, params: {attackGain: 4.2, sustainGain: -1.5, sensitivity: 0.72}},
      {...createVSTSlot('limiter'), mix: 100, params: {ceiling: -0.3, driveDb: 4.4, releaseMs: 36, lookahead: 1}},
    ],
  },
  {
    id: 'genre_boombap',
    name: 'Олдскул Бум-Бэп (Boom Bap)',
    category: 'Хип-хоп, Рэп и Фонк',
    description: 'Тёплая плёночная плотность на 90 Hz и чёткий удар малого барабана',
    eqBands: (() => {
      const b = createDefaultEQBands();
      b[0] = {...b[0], enabled: true, freq: 34, type: 'highpass', slope: 24};
      b[1] = {...b[1], enabled: true, freq: 92, gain: 2.8, q: 1.1};
      b[4] = {...b[4], enabled: true, freq: 410, gain: -1.6, q: 1.5};
      b[6] = {...b[6], enabled: true, freq: 2200, gain: 2.0, q: 1.0};
      b[10] = {...b[10], enabled: true, freq: 13500, type: 'highshelf', gain: -1.0, q: 0.8};
      return b;
    })(),
    vstSlots: [
      {...createVSTSlot('tape_saturator'), mix: 75, params: {drive: 3.4, bias: 0.22, warmthHz: 13800, evenOdd: 0.62, outputDb: -0.8}},
      {...createVSTSlot('bus_comp'), mix: 100, params: {threshold: -16, ratio: 3.8, attack: 10, release: 85, knee: 5, scHpf: 95, makeup: 2.2}},
      {...createVSTSlot('limiter'), mix: 100, params: {ceiling: -0.8, driveDb: 2.2, releaseMs: 60, lookahead: 1}},
    ],
  },

  // ==================== ЭЛЕКТРОНИКА И ТАНЦЕВАЛЬНАЯ ====================
  {
    id: 'genre_house',
    name: 'Хаус / Дип-Хаус (House & Deep)',
    category: 'Электроника и Танцевальная',
    description: 'Глубокий качающий бас, чистая середина и широкая клубная сцена',
    eqBands: (() => {
      const b = createDefaultEQBands();
      b[0] = {...b[0], enabled: true, freq: 30, type: 'highpass', slope: 24};
      b[1] = {...b[1], enabled: true, freq: 58, gain: 3.0, q: 1.2, routing: 'mid'};
      b[2] = {...b[2], enabled: true, freq: 135, type: 'highpass', slope: 12, routing: 'side'};
      b[4] = {...b[4], enabled: true, freq: 350, gain: -1.8, q: 1.7};
      b[8] = {...b[8], enabled: true, freq: 9200, type: 'highshelf', gain: 2.0, q: 0.7, routing: 'side'};
      return b;
    })(),
    vstSlots: [
      {...createVSTSlot('stereo_imager'), mix: 100, params: {lowMonoHz: 125, lowWidth: 35, midWidth: 118, highWidth: 145, haasMs: 0}},
      {...createVSTSlot('bus_comp'), mix: 100, params: {threshold: -15, ratio: 3.0, attack: 10, release: 90, knee: 6, scHpf: 100, makeup: 1.8}},
      {...createVSTSlot('limiter'), mix: 100, params: {ceiling: -0.6, driveDb: 3.2, releaseMs: 50, lookahead: 1}},
    ],
  },
  {
    id: 'genre_techno',
    name: 'Техно / Рейв (Techno)',
    category: 'Электроника и Танцевальная',
    description: 'Тяжёлая бочка, острая атака ударных и тёмный плотный драйв',
    eqBands: (() => {
      const b = createDefaultEQBands();
      b[0] = {...b[0], enabled: true, freq: 26, type: 'highpass', slope: 36};
      b[1] = {...b[1], enabled: true, freq: 48, gain: 3.4, q: 1.4, routing: 'mid'};
      b[3] = {...b[3], enabled: true, freq: 240, gain: -2.4, q: 1.7};
      b[6] = {...b[6], enabled: true, freq: 2400, gain: 1.8, q: 1.2};
      return b;
    })(),
    vstSlots: [
      {...createVSTSlot('tape_saturator'), mix: 75, params: {drive: 4.5, bias: 0.1, warmthHz: 16800, evenOdd: 0.3, outputDb: -1.2}},
      {...createVSTSlot('transient_shaper'), mix: 100, params: {attackGain: 4.8, sustainGain: -2.0, sensitivity: 0.75}},
      {...createVSTSlot('limiter'), mix: 100, params: {ceiling: -0.4, driveDb: 4.5, releaseMs: 38, lookahead: 1}},
    ],
  },
  {
    id: 'genre_dnb',
    name: 'Драм-н-Бейс (Drum & Bass)',
    category: 'Электроника и Танцевальная',
    description: 'Скоростной панч барабанов, плотный суб-бас и яркий широкий верх',
    eqBands: (() => {
      const b = createDefaultEQBands();
      b[0] = {...b[0], enabled: true, freq: 34, type: 'highpass', slope: 36};
      b[1] = {...b[1], enabled: true, freq: 52, gain: 2.5, q: 1.5, routing: 'mid'};
      b[4] = {...b[4], enabled: true, freq: 330, gain: -2.8, q: 2.1};
      b[7] = {...b[7], enabled: true, freq: 4200, gain: 2.0, q: 1.0};
      b[9] = {...b[9], enabled: true, freq: 11000, type: 'highshelf', gain: 2.4, q: 0.7, routing: 'side'};
      return b;
    })(),
    vstSlots: [
      {...createVSTSlot('multiband_comp'), mix: 100, params: {lowCross: 145, highCross: 3800, lowThresh: -14, midThresh: -13, highThresh: -12, ratio: 4.0, attack: 5, release: 65, makeup: 2.5}},
      {...createVSTSlot('stereo_imager'), mix: 100, params: {lowMonoHz: 140, lowWidth: 20, midWidth: 125, highWidth: 165, haasMs: 0}},
      {...createVSTSlot('limiter'), mix: 100, params: {ceiling: -0.3, driveDb: 5.0, releaseMs: 35, lookahead: 1}},
    ],
  },
  {
    id: 'genre_dubstep',
    name: 'Дабстеп / Бэйс (Dubstep & EDM)',
    category: 'Электроника и Танцевальная',
    description: 'Максимальная громкость, агрессивные синты и тяжёлый низкий удар',
    eqBands: (() => {
      const b = createDefaultEQBands();
      b[0] = {...b[0], enabled: true, freq: 28, type: 'highpass', slope: 36};
      b[1] = {...b[1], enabled: true, freq: 55, gain: 4.0, q: 1.2, routing: 'mid'};
      b[4] = {...b[4], enabled: true, freq: 380, gain: -2.5, q: 1.8};
      b[7] = {...b[7], enabled: true, freq: 3600, gain: 2.8, q: 1.0};
      b[9] = {...b[9], enabled: true, freq: 10000, type: 'highshelf', gain: 2.6, q: 0.7};
      return b;
    })(),
    vstSlots: [
      {...createVSTSlot('multiband_comp'), mix: 100, params: {lowCross: 135, highCross: 3200, lowThresh: -12, midThresh: -12, highThresh: -13, ratio: 4.5, attack: 5, release: 60, makeup: 2.8}},
      {...createVSTSlot('transient_shaper'), mix: 95, params: {attackGain: 4.0, sustainGain: 1.0, sensitivity: 0.7}},
      {...createVSTSlot('limiter'), mix: 100, params: {ceiling: -0.2, driveDb: 5.2, releaseMs: 35, lookahead: 1}},
    ],
  },
  {
    id: 'genre_trance_synthwave',
    name: 'Транс / Синтвейв (Trance)',
    category: 'Электроника и Танцевальная',
    description: 'Широкие летящие синтезаторы, воздушное эхо и упругий бас',
    eqBands: (() => {
      const b = createDefaultEQBands();
      b[0] = {...b[0], enabled: true, freq: 32, type: 'highpass', slope: 24};
      b[1] = {...b[1], enabled: true, freq: 68, gain: 2.2, q: 1.0};
      b[5] = {...b[5], enabled: true, freq: 720, gain: -1.4, q: 1.3};
      b[8] = {...b[8], enabled: true, freq: 8500, type: 'highshelf', gain: 2.4, q: 0.7, routing: 'side'};
      return b;
    })(),
    vstSlots: [
      {...createVSTSlot('stereo_imager'), mix: 100, params: {lowMonoHz: 110, lowWidth: 50, midWidth: 130, highWidth: 165, haasMs: 1.5}},
      {...createVSTSlot('convolution_reverb'), mix: 18, params: {decaySec: 2.3, preDelayMs: 24, dampingHz: 7800, lowCutHz: 180}},
      {...createVSTSlot('limiter'), mix: 100, params: {ceiling: -0.6, driveDb: 3.0, releaseMs: 55, lookahead: 1}},
    ],
  },

  // ==================== ПОП, R&B И ВОКАЛ ====================
  {
    id: 'genre_pop',
    name: 'Поп (Modern Pop)',
    category: 'Поп, R&B и Вокал',
    description: 'Коммерческий радио-баланс: упругий низ, яркий вокал и глянцевый верх',
    eqBands: (() => {
      const b = createDefaultEQBands();
      b[0] = {...b[0], enabled: true, freq: 30, type: 'highpass', slope: 24};
      b[1] = {...b[1], enabled: true, freq: 72, gain: 1.8, q: 1.0};
      b[4] = {...b[4], enabled: true, freq: 310, gain: -1.6, q: 1.5};
      b[6] = {...b[6], enabled: true, freq: 2900, gain: 1.8, q: 1.0};
      b[9] = {...b[9], enabled: true, freq: 11500, type: 'highshelf', gain: 2.2, q: 0.7};
      return b;
    })(),
    vstSlots: [
      {...createVSTSlot('deesser'), mix: 100, params: {freq: 6800, q: 2.8, threshold: -22, reductionDb: 5.5}},
      {...createVSTSlot('multiband_comp'), mix: 100, params: {lowCross: 120, highCross: 3600, lowThresh: -16, midThresh: -15, highThresh: -15, ratio: 2.8, attack: 10, release: 95, makeup: 1.6}},
      {...createVSTSlot('stereo_imager'), mix: 100, params: {lowMonoHz: 105, lowWidth: 65, midWidth: 115, highWidth: 135, haasMs: 0}},
      {...createVSTSlot('limiter'), mix: 100, params: {ceiling: -0.7, driveDb: 3.0, releaseMs: 55, lookahead: 1}},
    ],
  },
  {
    id: 'genre_rnb_soul',
    name: 'R&B и Соул (R&B & Soul)',
    category: 'Поп, R&B и Вокал',
    description: 'Бархатный глубокий бас, мягкий тёплый вокал без резких шипящих',
    eqBands: (() => {
      const b = createDefaultEQBands();
      b[0] = {...b[0], enabled: true, freq: 28, type: 'highpass', slope: 24};
      b[1] = {...b[1], enabled: true, freq: 62, type: 'lowshelf', gain: 3.2, q: 0.75};
      b[4] = {...b[4], enabled: true, freq: 340, gain: -1.4, q: 1.4};
      b[7] = {...b[7], enabled: true, freq: 3600, gain: 1.2, q: 1.0};
      b[9] = {...b[9], enabled: true, freq: 12000, type: 'highshelf', gain: 1.0, q: 0.7};
      return b;
    })(),
    vstSlots: [
      {...createVSTSlot('deesser'), mix: 100, params: {freq: 6400, q: 3.0, threshold: -24, reductionDb: 6.5}},
      {...createVSTSlot('tape_saturator'), mix: 65, params: {drive: 2.6, bias: 0.18, warmthHz: 14800, evenOdd: 0.6, outputDb: -0.6}},
      {...createVSTSlot('convolution_reverb'), mix: 12, params: {decaySec: 1.3, preDelayMs: 22, dampingHz: 7200, lowCutHz: 220}},
      {...createVSTSlot('limiter'), mix: 100, params: {ceiling: -0.9, driveDb: 2.2, releaseMs: 70, lookahead: 1}},
    ],
  },
  {
    id: 'genre_kpop',
    name: 'K-Pop / Данс-Поп',
    category: 'Поп, R&B и Вокал',
    description: 'Ультра-чистая детализация, мощный кик и широкая панорама',
    eqBands: (() => {
      const b = createDefaultEQBands();
      b[0] = {...b[0], enabled: true, freq: 32, type: 'highpass', slope: 24};
      b[1] = {...b[1], enabled: true, freq: 64, gain: 2.6, q: 1.1, routing: 'mid'};
      b[4] = {...b[4], enabled: true, freq: 350, gain: -2.2, q: 1.7};
      b[7] = {...b[7], enabled: true, freq: 3800, gain: 2.4, q: 0.9};
      b[9] = {...b[9], enabled: true, freq: 11500, type: 'highshelf', gain: 3.2, q: 0.7};
      return b;
    })(),
    vstSlots: [
      {...createVSTSlot('multiband_comp'), mix: 100, params: {lowCross: 130, highCross: 3600, lowThresh: -14, midThresh: -14, highThresh: -14, ratio: 3.4, attack: 6, release: 75, makeup: 2.2}},
      {...createVSTSlot('stereo_imager'), mix: 100, params: {lowMonoHz: 115, lowWidth: 40, midWidth: 122, highWidth: 150, haasMs: 0}},
      {...createVSTSlot('limiter'), mix: 100, params: {ceiling: -0.4, driveDb: 4.0, releaseMs: 42, lookahead: 1}},
    ],
  },

  // ==================== РОК, МЕТАЛ И ИНДИ ====================
  {
    id: 'genre_rock',
    name: 'Рок / Альтернатива (Rock)',
    category: 'Рок, Метал и Инди',
    description: 'Плотная бас-гитара, энергичные гитары и живой пробивной барабан',
    eqBands: (() => {
      const b = createDefaultEQBands();
      b[0] = {...b[0], enabled: true, freq: 36, type: 'highpass', slope: 24};
      b[1] = {...b[1], enabled: true, freq: 88, gain: 2.0, q: 1.1};
      b[4] = {...b[4], enabled: true, freq: 330, gain: -2.2, q: 1.6};
      b[6] = {...b[6], enabled: true, freq: 2400, gain: 2.0, q: 1.1};
      b[9] = {...b[9], enabled: true, freq: 9800, type: 'highshelf', gain: 1.6, q: 0.75};
      return b;
    })(),
    vstSlots: [
      {...createVSTSlot('bus_comp'), mix: 100, params: {threshold: -15, ratio: 3.4, attack: 12, release: 85, knee: 5, scHpf: 95, makeup: 1.8}},
      {...createVSTSlot('transient_shaper'), mix: 80, params: {attackGain: 2.8, sustainGain: 0.0, sensitivity: 0.62}},
      {...createVSTSlot('limiter'), mix: 100, params: {ceiling: -0.6, driveDb: 2.8, releaseMs: 50, lookahead: 1}},
    ],
  },
  {
    id: 'genre_metal',
    name: 'Метал / Хард-Рок (Metal)',
    category: 'Рок, Метал и Инди',
    description: 'Жёсткий напор перегруженных гитар и чёткая атака двойной бочки',
    eqBands: (() => {
      const b = createDefaultEQBands();
      b[0] = {...b[0], enabled: true, freq: 42, type: 'highpass', slope: 24};
      b[1] = {...b[1], enabled: true, freq: 76, gain: 2.2, q: 1.3};
      b[4] = {...b[4], enabled: true, freq: 300, gain: -3.2, q: 1.8};
      b[6] = {...b[6], enabled: true, freq: 2800, gain: 2.4, q: 1.1};
      b[8] = {...b[8], enabled: true, freq: 6200, gain: -1.4, q: 1.8};
      return b;
    })(),
    vstSlots: [
      {...createVSTSlot('multiband_comp'), mix: 100, params: {lowCross: 165, highCross: 3000, lowThresh: -14, midThresh: -13, highThresh: -15, ratio: 3.8, attack: 8, release: 70, makeup: 2.0}},
      {...createVSTSlot('transient_shaper'), mix: 90, params: {attackGain: 3.6, sustainGain: -1.0, sensitivity: 0.7}},
      {...createVSTSlot('limiter'), mix: 100, params: {ceiling: -0.4, driveDb: 3.8, releaseMs: 40, lookahead: 1}},
    ],
  },
  {
    id: 'genre_indie_lofi',
    name: 'Инди / Лоу-Фай (Indie & Lo-Fi)',
    category: 'Рок, Метал и Инди',
    description: 'Тёплая винтажная плёнка, смягчённые верха и уютная атмосфера',
    eqBands: (() => {
      const b = createDefaultEQBands();
      b[0] = {...b[0], enabled: true, freq: 48, type: 'highpass', slope: 12};
      b[2] = {...b[2], enabled: true, freq: 170, gain: 1.8, q: 0.9};
      b[7] = {...b[7], enabled: true, freq: 3800, gain: -1.2, q: 1.2};
      b[11] = {...b[11], enabled: true, freq: 11800, type: 'lowpass', slope: 12};
      return b;
    })(),
    vstSlots: [
      {...createVSTSlot('tape_saturator'), mix: 85, params: {drive: 3.8, bias: 0.28, warmthHz: 11200, evenOdd: 0.7, outputDb: -1.0}},
      {...createVSTSlot('convolution_reverb'), mix: 16, params: {decaySec: 1.5, preDelayMs: 18, dampingHz: 5200, lowCutHz: 180}},
      {...createVSTSlot('limiter'), mix: 100, params: {ceiling: -1.0, driveDb: 1.6, releaseMs: 90, lookahead: 1}},
    ],
  },

  // ==================== ДЖАЗ, КЛАССИКА, РЕГГИ И ЭМБИЕНТ ====================
  {
    id: 'genre_jazz_blues',
    name: 'Джаз и Блюз (Jazz & Blues)',
    category: 'Джаз, Классика и Акустика',
    description: 'Живая естественная динамика, тёплый контрабас и мягкие духовые',
    eqBands: (() => {
      const b = createDefaultEQBands();
      b[0] = {...b[0], enabled: true, freq: 30, type: 'highpass', slope: 12};
      b[2] = {...b[2], enabled: true, freq: 125, gain: 1.6, q: 0.9};
      b[5] = {...b[5], enabled: true, freq: 880, gain: 0.8, q: 0.9};
      b[9] = {...b[9], enabled: true, freq: 10500, type: 'highshelf', gain: 1.2, q: 0.65};
      return b;
    })(),
    vstSlots: [
      {...createVSTSlot('tape_saturator'), mix: 55, params: {drive: 2.0, bias: 0.16, warmthHz: 15500, evenOdd: 0.6, outputDb: -0.3}},
      {...createVSTSlot('convolution_reverb'), mix: 14, params: {decaySec: 1.4, preDelayMs: 20, dampingHz: 7500, lowCutHz: 160}},
      {...createVSTSlot('limiter'), mix: 100, params: {ceiling: -1.2, driveDb: 0.8, releaseMs: 95, lookahead: 1}},
    ],
  },
  {
    id: 'genre_classical_ost',
    name: 'Классика и Саундтреки (OST)',
    category: 'Джаз, Классика и Акустика',
    description: 'Широкий концертный зал, глубокий фундамент и сохранённая динамика',
    eqBands: (() => {
      const b = createDefaultEQBands();
      b[0] = {...b[0], enabled: true, freq: 22, type: 'highpass', slope: 12};
      b[1] = {...b[1], enabled: true, freq: 45, type: 'lowshelf', gain: 1.8, q: 0.7};
      b[4] = {...b[4], enabled: true, freq: 360, gain: -0.9, q: 1.3};
      b[9] = {...b[9], enabled: true, freq: 12000, type: 'highshelf', gain: 1.5, q: 0.65};
      return b;
    })(),
    vstSlots: [
      {...createVSTSlot('stereo_imager'), mix: 100, params: {lowMonoHz: 75, lowWidth: 85, midWidth: 122, highWidth: 142, haasMs: 1.5}},
      {...createVSTSlot('convolution_reverb'), mix: 20, params: {decaySec: 2.6, preDelayMs: 30, dampingHz: 7400, lowCutHz: 130}},
      {...createVSTSlot('limiter'), mix: 100, params: {ceiling: -1.2, driveDb: 0.6, releaseMs: 110, lookahead: 1}},
    ],
  },
  {
    id: 'genre_reggae_dub',
    name: 'Регги и Даб (Reggae & Dub)',
    category: 'Джаз, Классика и Акустика',
    description: 'Густой глубокий бас, мягкая середина и ритмичное стерео-эхо',
    eqBands: (() => {
      const b = createDefaultEQBands();
      b[0] = {...b[0], enabled: true, freq: 30, type: 'highpass', slope: 24};
      b[1] = {...b[1], enabled: true, freq: 72, type: 'lowshelf', gain: 3.4, q: 0.75};
      b[7] = {...b[7], enabled: true, freq: 5200, gain: -1.2, q: 1.1};
      return b;
    })(),
    vstSlots: [
      {...createVSTSlot('tape_saturator'), mix: 65, params: {drive: 3.0, bias: 0.2, warmthHz: 12000, evenOdd: 0.6, outputDb: -0.6}},
      {...createVSTSlot('stereo_delay'), mix: 22, params: {timeLeftMs: 250, timeRightMs: 375, feedback: 38, highCutHz: 3600, lowCutHz: 220}},
      {...createVSTSlot('limiter'), mix: 100, params: {ceiling: -1.0, driveDb: 1.8, releaseMs: 80, lookahead: 1}},
    ],
  },
  {
    id: 'genre_ambient_chill',
    name: 'Эмбиент и Чилл (Ambient)',
    category: 'Джаз, Классика и Акустика',
    description: 'Бескрайнее объёмное пространство, плавное эхо и лёгкий воздух',
    eqBands: (() => {
      const b = createDefaultEQBands();
      b[0] = {...b[0], enabled: true, freq: 36, type: 'highpass', slope: 12};
      b[5] = {...b[5], enabled: true, freq: 850, gain: -1.0, q: 0.8};
      b[10] = {...b[10], enabled: true, freq: 12500, type: 'highshelf', gain: 2.0, q: 0.7, routing: 'side'};
      return b;
    })(),
    vstSlots: [
      {...createVSTSlot('stereo_imager'), mix: 100, params: {lowMonoHz: 90, lowWidth: 75, midWidth: 135, highWidth: 165, haasMs: 3.5}},
      {...createVSTSlot('convolution_reverb'), mix: 36, params: {decaySec: 3.8, preDelayMs: 38, dampingHz: 6800, lowCutHz: 150}},
      {...createVSTSlot('limiter'), mix: 100, params: {ceiling: -1.0, driveDb: 1.0, releaseMs: 115, lookahead: 1}},
    ],
  },
  {
    id: 'genre_acoustic_chanson',
    name: 'Акустика, Барды и Шансон',
    category: 'Джаз, Классика и Акустика',
    description: 'Живой разборчивый голос и натуральный тембр гитары и пианино',
    eqBands: (() => {
      const b = createDefaultEQBands();
      b[0] = {...b[0], enabled: true, freq: 65, type: 'highpass', slope: 12};
      b[2] = {...b[2], enabled: true, freq: 185, gain: 1.4, q: 1.1};
      b[4] = {...b[4], enabled: true, freq: 450, gain: -1.8, q: 1.6};
      b[6] = {...b[6], enabled: true, freq: 2800, gain: 2.2, q: 1.1};
      b[8] = {...b[8], enabled: true, freq: 9200, type: 'highshelf', gain: 2.0, q: 0.7};
      return b;
    })(),
    vstSlots: [
      {...createVSTSlot('deesser'), mix: 100, params: {freq: 6600, q: 3.0, threshold: -23, reductionDb: 6}},
      {...createVSTSlot('bus_comp'), mix: 100, params: {threshold: -17, ratio: 2.8, attack: 10, release: 90, knee: 5, scHpf: 110, makeup: 1.8}},
      {...createVSTSlot('convolution_reverb'), mix: 14, params: {decaySec: 1.4, preDelayMs: 20, dampingHz: 7800, lowCutHz: 200}},
      {...createVSTSlot('limiter'), mix: 100, params: {ceiling: -1.0, driveDb: 1.4, releaseMs: 75, lookahead: 1}},
    ],
  },
];

export function exportPresetToVstXml(name: string, eqBands: EQBand[], vstSlots: VSTSlot[]): string {
  const payload = JSON.stringify({name, eqBands, vstSlots: vstSlots.map(({customIrBuffer: _b, ...rest}) => rest)});
  const base64 = btoa(unescape(encodeURIComponent(payload)));
  return `<?xml version="1.0" encoding="UTF-8"?>
<VST3Preset id="SonoraLab-MasterChain-1.0" name="${name.replace(/"/g, '&quot;')}">
  <ProcessorState format="SonoraJSONBase64">${base64}</ProcessorState>
</VST3Preset>`;
}

export function parsePresetFile(content: string): {eqBands?: EQBand[]; vstSlots?: VSTSlot[]; name?: string} | null {
  const trimmed = content.trim();
  if (trimmed.startsWith('<')) {
    const match = trimmed.match(/<ProcessorState[^>]*>([^<]+)<\/ProcessorState>/);
    if (match && match[1]) {
      try {
        const decoded = decodeURIComponent(escape(atob(match[1].trim())));
        return JSON.parse(decoded);
      } catch {
        return null;
      }
    }
    return null;
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}
