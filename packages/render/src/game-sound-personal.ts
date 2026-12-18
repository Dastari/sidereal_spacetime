import { air, latch, pitch, tap, type Layer } from "./game-sound-layers";

// The impulse, expanding gas and action are baked into one sample. The short
// SMG and heavy gun tails leave a trough before the next 80/60 ms discharge.
function report(
  hz: number,
  duration: number,
  snap: number,
  body: number,
  start = 0,
) {
  return [
    air(1640, 10600, 0.018, snap, start, 0.00017),
    air(540, 6100, duration * 0.41, snap * 0.88, start + 0.0007, 0.00035),
    pitch(hz * 3.6, hz, duration * 0.47, body * 0.64, start + 0.001, 0.00045),
    air(hz, 1460, duration * 0.71, body, start + 0.002, 0.001),
    air(39, hz * 2.4, duration, body * 0.66, start + 0.004, 0.002),
  ];
}

function action(hz: number, start: number, level: number) {
  return [
    air(810, 9400, 0.018, level, start, 0.0003),
    tap(hz, 0.035, level * 0.41, start),
    air(350, 4170, 0.027, level * 0.82, start + 0.009),
    tap(hz * 0.42, 0.042, level * 0.32, start + 0.01),
  ];
}

function arc(start: number, level: number) {
  return [
    air(700, 9400, 0.023, 0.24 * level, start, 0.00025),
    pitch(2460, 650, 0.041, 0.083 * level, start, 0.0004),
    pitch(310, 122, 0.046, 0.105 * level, start, 0.00035),
  ];
}

// Use inventory definition ids. Several weapons deliberately share art but
// differ in calibre, cadence, or action.
export const personalEffects = {
  "compact-pistol": [
    ...report(171, 0.168, 0.32, 0.162),
    ...action(2430, 0.023, 0.119),
    air(410, 3800, 0.105, 0.061, 0.048),
  ],
  pistol: [
    ...report(129, 0.247, 0.281, 0.222),
    ...action(1610, 0.046, 0.124),
    tap(3010, 0.108, 0.021, 0.079),
    air(340, 2480, 0.18, 0.056, 0.071),
  ],
  "heavy-handgun": [
    ...report(82, 0.42, 0.37, 0.298),
    pitch(126, 51, 0.324, 0.106, 0.008),
    air(380, 4100, 0.21, 0.114, 0.032),
    ...action(1020, 0.088, 0.165),
    tap(1860, 0.171, 0.021, 0.132),
  ],
  smg: [
    ...report(192, 0.096, 0.258, 0.154),
    ...action(2020, 0.025, 0.092),
    air(810, 4700, 0.091, 0.041, 0.041),
  ],
  "compact-carbine": [
    ...report(138, 0.132, 0.33, 0.21),
    air(1210, 9830, 0.057, 0.121, 0.008),
    ...action(1290, 0.034, 0.106),
    air(310, 2180, 0.102, 0.064, 0.052),
  ],
  carbine: [
    ...report(103, 0.182, 0.307, 0.24),
    air(210, 3160, 0.108, 0.134, 0.012),
    ...action(860, 0.05, 0.142),
  ],
  rifle: [
    ...report(94, 0.323, 0.362, 0.261),
    air(1960, 9600, 0.062, 0.22, 0.011, 0.00024),
    air(230, 3040, 0.276, 0.094, 0.052),
    ...action(1480, 0.069, 0.109),
    tap(2370, 0.146, 0.024, 0.125),
  ],
  "long-rifle": [
    air(1790, 10800, 0.061, 0.378, 0, 0.00018),
    ...report(71, 0.491, 0.326, 0.306, 0.005),
    air(640, 9150, 0.234, 0.143, 0.051),
    pitch(1830, 740, 0.247, 0.039, 0.033),
    air(98, 1080, 0.631, 0.126, 0.086),
    ...action(960, 0.286, 0.108),
    ...action(1630, 0.439, 0.091),
  ],
  shotgun: [
    ...report(68, 0.532, 0.321, 0.32),
    air(340, 6800, 0.236, 0.194, 0.007),
    air(160, 3100, 0.268, 0.184, 0.021),
    air(87, 540, 0.629, 0.125, 0.052),
    ...latch(0.271, 0.97),
    air(320, 3500, 0.194, 0.127, 0.276, 0.047),
    ...action(1180, 0.431, 0.19),
    pitch(293, 87, 0.103, 0.119, 0.433),
  ],
  "heavy-gun": [
    ...report(67, 0.146, 0.335, 0.284),
    air(175, 2800, 0.06, 0.146, 0.007),
    ...action(790, 0.021, 0.125),
    tap(388, 0.099, 0.038, 0.024),
  ],
  "beam-rifle": [
    air(1350, 9300, 0.061, 0.218, 0, 0.00039),
    pitch(620, 147, 0.233, 0.173, 0, 0.00061),
    pitch(1790, 340, 0.142, 0.112, 0.001, 0.00044),
    pitch(2260, 525, 0.211, 0.063, 0.004),
    air(190, 2600, 0.318, 0.119, 0.005),
    pitch(427, 1420, 0.211, 0.037, 0.081, 0.032),
  ],
  "rail-rifle": [
    pitch(491, 2450, 0.051, 0.107, 0, 0.00036),
    air(1260, 10300, 0.07, 0.245, 0, 0.0003),
    ...report(52, 0.675, 0.389, 0.327, 0.012),
    pitch(3220, 933, 0.239, 0.092, 0.014),
    tap(733, 0.482, 0.044, 0.032),
    tap(744, 0.58, 0.029, 0.035),
    air(74, 1630, 0.917, 0.143, 0.061),
    pitch(320, 1410, 0.578, 0.042, 0.254, 0.053),
  ],
  "stun-gun": [
    ...arc(0, 1),
    ...arc(0.021, 0.75),
    ...arc(0.043, 0.88),
    ...arc(0.093, 0.69),
    ...arc(0.122, 0.57),
    ...arc(0.167, 0.41),
    pitch(860, 185, 0.312, 0.092, 0, 0.00065),
    air(570, 8200, 0.259, 0.092, 0.012),
  ],
  baton: [
    air(150, 2300, 0.173, 0.175, 0, 0.034),
    pitch(310, 110, 0.114, 0.083, 0.021),
    ...arc(0.042, 0.55),
    ...arc(0.074, 0.49),
  ],
  // Spoon release and throwing gesture. The detonation is a separate event.
  grenade: [
    ...action(2100, 0, 0.14),
    tap(2860, 0.152, 0.039, 0.012),
    air(120, 1890, 0.232, 0.135, 0.014, 0.061),
    pitch(240, 81, 0.173, 0.059, 0.07),
  ],
} satisfies Record<string, Layer[]>;

export function isPersonalWeapon(
  id: string,
): id is keyof typeof personalEffects {
  return Object.hasOwn(personalEffects, id);
}
