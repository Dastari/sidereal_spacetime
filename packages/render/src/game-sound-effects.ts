// The first trigger renders a short mono sample. Subsequent triggers only
// start one buffer player, even for a layered salvo or a sliding hatch.
type Layer = {
  duration: number;
  level: number;
  start: number;
  attack: number;
} & ({ from: number; to: number } | { low: number; high: number });

const pitch = (
  from: number,
  to: number,
  duration: number,
  level: number,
  start = 0,
  attack = 0.003,
): Layer => ({ from, to, duration, level, start, attack });
const air = (
  low: number,
  high: number,
  duration: number,
  level: number,
  start = 0,
  attack = 0.002,
): Layer => ({ low, high, duration, level, start, attack });
const tap = (
  frequency: number,
  duration: number,
  level: number,
  start = 0,
): Layer => pitch(frequency, frequency * 0.997, duration, level, start);
const latch = (start: number, volume = 1) => [
  air(1100, 6800, 0.06, 0.12 * volume, start),
  pitch(720, 290, 0.072, 0.052 * volume, start),
  tap(1620, 0.09, 0.019 * volume, start + 0.008),
];
const blast = (base: number, weight: number, start = 0) => [
  air(710, 8600, 0.113, 0.22 * weight, start, 0.0006),
  pitch(base * 3.1, base, 0.19, 0.165 * weight, start, 0.001),
  air(90, 1490, 0.31, 0.15 * weight, start + 0.004),
  air(35, 310, 0.46, 0.066 * weight, start + 0.016),
];
const bloom = (start: number, level: number) => [
  pitch(114, 36, 0.84, level * 0.19, start, 0.013),
  air(35, 285, 1.3, level * 0.21, start, 0.007),
  air(115, 2300, 0.66, level * 0.145, start + 0.019),
  air(420, 7800, 0.24, level * 0.115, start + 0.003),
];

export const effects = {
  click: [air(1200, 5200, 0.028, 0.038), pitch(905, 554, 0.047, 0.039)],
  open: [
    tap(440, 0.095, 0.043),
    tap(659, 0.16, 0.038, 0.052),
    air(800, 3400, 0.072, 0.02),
  ],
  close: [tap(587, 0.08, 0.036), tap(392, 0.12, 0.038, 0.041)],
  confirm: [
    tap(587, 0.14, 0.047),
    tap(880, 0.23, 0.036, 0.079),
    tap(1175, 0.28, 0.018, 0.083),
  ],
  error: [
    pitch(263, 205, 0.158, 0.068),
    pitch(230, 182, 0.2, 0.056, 0.13),
    tap(463, 0.19, 0.019, 0.13),
  ],
  notify: [
    tap(880, 0.4, 0.04),
    tap(1320, 0.42, 0.02, 0.009),
    tap(1108, 0.31, 0.036, 0.13),
  ],
  equip: [
    air(120, 1850, 0.26, 0.058, 0, 0.04),
    ...latch(0.072),
    ...latch(0.17, 0.72),
  ],
  pickup: [...latch(0, 0.6), pitch(490, 756, 0.14, 0.046, 0.04)],
  reload: [
    ...latch(0, 0.67),
    air(460, 4200, 0.25, 0.079, 0.12, 0.047),
    pitch(185, 97, 0.13, 0.078, 0.24),
    ...latch(0.242),
    ...latch(0.389, 0.8),
  ],
  empty: [...latch(0, 0.77), pitch(265, 184, 0.095, 0.044, 0.015)],
  step: [
    air(320, 2400, 0.108, 0.033),
    pitch(158, 76, 0.14, 0.056, 0.006, 0.008),
    air(46, 305, 0.155, 0.055, 0.01),
    air(860, 3800, 0.095, 0.021, 0.064, 0.011),
  ],
  land: [
    air(80, 580, 0.34, 0.129),
    pitch(161, 45, 0.31, 0.122),
    air(240, 3200, 0.184, 0.085, 0.026),
    ...latch(0.082, 0.55),
  ],
  "door-open": [
    ...latch(0),
    air(510, 4400, 0.49, 0.059, 0.016, 0.041),
    pitch(149, 282, 0.51, 0.049, 0.024, 0.083),
    air(75, 412, 0.48, 0.073, 0.045, 0.056),
    pitch(187, 74, 0.18, 0.07, 0.42),
  ],
  "door-close": [
    air(250, 2580, 0.43, 0.057, 0, 0.087),
    pitch(270, 120, 0.46, 0.043, 0, 0.08),
    air(91, 560, 0.26, 0.101, 0.36),
    pitch(151, 69, 0.26, 0.077, 0.36),
    ...latch(0.385, 0.75),
  ],
  airlock: [
    pitch(152, 69, 0.38, 0.112),
    air(136, 3100, 1.59, 0.106, 0.07, 0.14),
    air(1000, 8200, 1.28, 0.034, 0.13, 0.16),
    pitch(298, 156, 1.24, 0.045, 0.08, 0.14),
    ...latch(1.06),
    pitch(106, 52, 0.44, 0.088, 1.04),
  ],
  seat: [
    air(81, 590, 0.26, 0.075, 0, 0.03),
    pitch(168, 88, 0.24, 0.049),
    ...latch(0.17, 0.77),
  ],
  "power-up": [
    pitch(48, 108, 1.37, 0.09, 0, 0.21),
    pitch(103, 217, 1.53, 0.043, 0.035, 0.2),
    air(60, 820, 1.25, 0.055, 0, 0.16),
    tap(554, 0.38, 0.029, 0.73),
  ],
  "power-down": [
    pitch(128, 38, 1.49, 0.09, 0, 0.12),
    pitch(310, 61, 1.15, 0.031, 0.019, 0.063),
    air(70, 1300, 1.01, 0.044, 0, 0.1),
    ...latch(0.05, 0.47),
  ],
  "cruise-on": [
    air(130, 2400, 1.4, 0.097, 0, 0.22),
    pitch(110, 323, 1.46, 0.06, 0, 0.32),
    pitch(74, 173, 1.65, 0.084, 0.02, 0.36),
    air(33, 340, 1.8, 0.14, 0.35, 0.1),
  ],
  "cruise-off": [
    pitch(261, 82, 1.2, 0.07, 0, 0.15),
    air(45, 580, 1.3, 0.097, 0, 0.079),
    pitch(140, 45, 1.2, 0.073, 0.21, 0.07),
  ],
  scan: [
    pitch(590, 1260, 0.67, 0.027, 0, 0.062),
    tap(1175, 0.54, 0.032, 0.15),
    tap(1175, 0.46, 0.011, 0.45),
  ],
  lock: [
    tap(740, 0.16, 0.053),
    tap(988, 0.21, 0.054, 0.09),
    tap(1480, 0.21, 0.018, 0.09),
  ],
  warning: [
    tap(441, 0.22, 0.068),
    tap(452, 0.22, 0.045),
    tap(441, 0.22, 0.069, 0.31),
    tap(452, 0.22, 0.045, 0.31),
  ],
  pistol: [...blast(121, 0.87), ...latch(0.06, 0.5)],
  rifle: [
    ...blast(93, 0.94),
    air(2000, 7900, 0.15, 0.072, 0.037),
    ...latch(0.086, 0.45),
  ],
  shotgun: [
    ...blast(72, 1.06),
    air(720, 6250, 0.26, 0.112, 0.025),
    air(140, 550, 0.68, 0.116, 0.02),
    ...latch(0.37, 0.85),
    ...latch(0.47, 0.73),
  ],
  sniper: [
    air(1960, 9600, 0.186, 0.19, 0, 0.0007),
    ...blast(74, 1, 0.01),
    air(88, 740, 0.95, 0.126, 0.071),
    pitch(1250, 341, 0.43, 0.043, 0.045),
  ],
  laser: [
    pitch(1620, 318, 0.25, 0.11),
    pitch(1830, 486, 0.18, 0.048),
    pitch(420, 76, 0.24, 0.087),
    air(1400, 7900, 0.19, 0.077),
  ],
  plasma: [
    pitch(562, 84, 0.41, 0.127),
    pitch(713, 127, 0.49, 0.076),
    air(160, 1550, 0.62, 0.112),
    air(1700, 6300, 0.19, 0.051),
  ],
  stun: [
    pitch(1920, 410, 0.175, 0.067),
    pitch(1310, 358, 0.19, 0.075, 0.028),
    air(1220, 8100, 0.23, 0.085),
    air(490, 7200, 0.155, 0.082, 0.142),
  ],
  melee: [
    air(90, 810, 0.22, 0.107, 0, 0.062),
    pitch(215, 95, 0.157, 0.094, 0.089),
    air(78, 1410, 0.14, 0.084, 0.091),
  ],
  grenade: [
    ...bloom(0, 0.96),
    air(460, 8000, 0.57, 0.091, 0.11),
    air(420, 2300, 0.86, 0.064, 0.21),
  ],
  // One rotary discharge. Leave a dip before the next 35 ms pressure
  // front, with the action and the low barrel resonance bridging that gap.
  pdc: [
    air(1250, 9800, 0.024, 0.27, 0, 0.00025),
    pitch(370, 84, 0.072, 0.19, 0, 0.0006),
    air(180, 3400, 0.067, 0.18, 0.001, 0.0007),
    air(44, 280, 0.113, 0.086, 0.003),
    air(1900, 6200, 0.023, 0.094, 0.016, 0.0004),
    tap(1710, 0.039, 0.025, 0.017),
  ],
  flyby: [
    air(550, 4200, 0.28, 0.087, 0, 0.012),
    air(2200, 8100, 0.2, 0.046, 0, 0.009),
    pitch(1450, 490, 0.23, 0.028, 0, 0.015),
  ],
  cannon: [
    ...blast(64, 1.13),
    pitch(112, 46, 0.59, 0.119, 0.037),
    air(95, 850, 0.79, 0.11, 0.06),
    ...latch(0.216, 0.61),
  ],
  railgun: [
    pitch(220, 1800, 0.28, 0.048, 0, 0.041),
    ...blast(79, 0.93, 0.09),
    pitch(2150, 435, 0.39, 0.087, 0.095),
    air(60, 721, 0.76, 0.129, 0.13),
  ],
  "ship-laser": [
    pitch(1140, 417, 0.47, 0.086),
    pitch(943, 328, 0.5, 0.085),
    pitch(246, 83, 0.49, 0.129),
    air(290, 4620, 0.45, 0.087),
  ],
  missile: [
    pitch(216, 66, 0.31, 0.105),
    air(43, 580, 0.52, 0.142),
    air(195, 4100, 1.11, 0.138, 0.035, 0.099),
    pitch(245, 580, 0.96, 0.045, 0.049, 0.152),
  ],
  impact: [
    air(350, 6300, 0.13, 0.163),
    pitch(315, 86, 0.193, 0.091),
    tap(962, 0.34, 0.037),
    tap(1401, 0.27, 0.031),
  ],
  shield: [
    pitch(1340, 470, 0.55, 0.067),
    pitch(810, 226, 0.64, 0.082),
    pitch(211, 66, 0.27, 0.11),
    air(650, 7390, 0.43, 0.064),
    tap(972, 0.74, 0.022, 0.072),
  ],
  explosion: [
    ...bloom(0, 1),
    ...bloom(0.138, 0.57),
    air(32, 199, 2.1, 0.137, 0.17, 0.07),
    air(146, 920, 1.23, 0.084, 0.41),
  ],
  hurt: [
    air(57, 525, 0.29, 0.113),
    pitch(156, 56, 0.28, 0.1),
    air(170, 730, 0.19, 0.063, 0.057),
  ],
  death: [
    pitch(197, 54, 1.82, 0.094, 0, 0.081),
    air(51, 640, 1.59, 0.093, 0.058, 0.173),
    pitch(622, 154, 1.3, 0.041, 0.072, 0.22),
  ],
} satisfies Record<string, Layer[]>;
export type SoundCue = keyof typeof effects;

export function renderEffect(ctx: BaseAudioContext, cue: SoundCue) {
  const layers = effects[cue];
  const sampleRate = 24000;
  const frames = Math.ceil(
    Math.max(...layers.map((l) => l.start + l.duration)) * sampleRate,
  );
  const buffer = ctx.createBuffer(1, frames, sampleRate);
  const samples = buffer.getChannelData(0);
  let seed = cue.length * 17291 + cue.charCodeAt(0);
  for (const layer of layers) {
    const offset = Math.round(layer.start * sampleRate);
    const count = Math.min(
      frames - offset,
      Math.round(layer.duration * sampleRate),
    );
    const attack = Math.max(1, Math.round(layer.attack * sampleRate));
    const decay = Math.exp(-5.4 / (count - attack));
    let level = layer.level;
    const step = (2 * Math.PI) / sampleRate;
    const low = "low" in layer ? 1 - Math.exp(-step * layer.low) : 0;
    const high = "high" in layer ? 1 - Math.exp(-step * layer.high) : 0;
    const normalizeNoise = 0.85 / Math.sqrt(Math.max(0.006, high - low));
    let phase = 0,
      base = 0,
      delta = 0;
    if ("from" in layer) {
      base = layer.to * step;
      delta = (layer.from - layer.to) * step;
    }
    let lp = 0,
      hp = 0;
    for (let i = 0; i < count; i++) {
      let sample;
      if (high) {
        // Two one-poles form a soft bandpass for the noise layer.
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const white = seed / 2147483648 - 1;
        lp += high * (white - lp);
        hp += low * (white - hp);
        sample = (lp - hp) * normalizeNoise;
      } else {
        phase += base + delta;
        delta *= decay;
        sample = Math.sin(phase);
      }
      if (i >= attack) level *= decay;
      samples[offset + i] +=
        sample * level * Math.min(1, i / attack, (count - 1 - i) / 64);
    }
  }
  return buffer;
}
