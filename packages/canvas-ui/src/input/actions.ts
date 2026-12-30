/** Everything a player can do with a key, a button or a finger, in one table.
 * Keyboard, mouse, gamepad, touch buttons, hints, the key guide and the settings
 * page all read it. There is no second list of keys. */
import type { KitIcon } from "../kit/display/icon";

/** Where the player is. The same key may mean something else in each. */
export type Situation = "foot" | "helm" | "eva";
export type ActionGroup = "On foot" | "Helm" | "EVA" | "Windows and view";

interface ActionRow {
  readonly group: ActionGroup;
  readonly when: readonly Situation[];
  readonly label: string;
  /** Key codes and mouse buttons ("MouseLeft"). The first one is shown. */
  readonly keys: readonly string[];
  /** Controller buttons. "Pad4+Pad2": hold LB, press X. Some buttons are free
   * only in one situation. */
  readonly pad?: string | Partial<Record<Situation, string>>;
  /** What the hint in the interface calls the key. Hints are written with it. */
  readonly hint?: string;
  /** A held action has an end as well as a start. */
  readonly hold?: true;
  /** Its key stays as it is. */
  readonly fixed?: true;
  /** A button on the touch screen, where the thumb finds it. Lower comes first. */
  readonly touch?: {
    readonly icon: KitIcon;
    readonly order: number;
    readonly when?: readonly Situation[];
  };
}
const all: readonly Situation[] = ["foot", "helm", "eva"];
const foot: readonly Situation[] = ["foot"];
const helm: readonly Situation[] = ["helm"];
const eva: readonly Situation[] = ["eva"];
const body: readonly Situation[] = ["foot", "eva"];
const outside: readonly Situation[] = ["helm", "eva"];

export const PLAYER_ACTIONS = {
  // Sticks move by themselves and need no button.
  forward: {
    group: "On foot",
    when: all,
    label: "Forward",
    keys: ["KeyW"],
    hint: "W",
    hold: true,
  },
  left: {
    group: "On foot",
    when: all,
    label: "Left",
    keys: ["KeyA"],
    hint: "A",
    hold: true,
  },
  back: {
    group: "On foot",
    when: all,
    label: "Back",
    keys: ["KeyS"],
    hint: "S",
    hold: true,
  },
  right: {
    group: "On foot",
    when: all,
    label: "Right",
    keys: ["KeyD"],
    hint: "D",
    hold: true,
  },
  sprint: {
    group: "On foot",
    when: foot,
    label: "Sprint",
    keys: ["ShiftLeft", "ShiftRight"],
    pad: "Pad10",
    hint: "Shift",
    hold: true,
  },
  interact: {
    group: "On foot",
    when: all,
    label: "Use",
    keys: ["KeyE"],
    pad: "Pad0",
    hint: "E",
    touch: { icon: "hand", order: 1 },
  },
  fire: {
    group: "On foot",
    when: all,
    label: "Fire",
    keys: ["MouseLeft"],
    pad: "Pad7",
    hold: true,
    fixed: true,
    touch: { icon: "crosshair", order: 0 },
  },
  "fire-key": {
    group: "Helm",
    when: helm,
    label: "Fire with a key",
    keys: ["Digit0"],
    hint: "0",
    hold: true,
  },
  combat: {
    group: "On foot",
    when: all,
    label: "Weapon up or down",
    keys: ["KeyV"],
    pad: { foot: "Pad6", eva: "Pad6" },
    hint: "V",
    touch: { icon: "guns", order: 2, when: body },
  },
  // Personal weapons reload on foot or in EVA. Ship weapons reload automatically.
  reload: {
    group: "On foot",
    when: body,
    label: "Reload",
    keys: ["KeyR"],
    pad: "Pad2",
    hint: "R",
    touch: { icon: "refresh", order: 3 },
  },
  climb: {
    group: "On foot",
    when: foot,
    label: "Climb over",
    keys: ["Space"],
    pad: "Pad3",
    hint: "Space",
    touch: { icon: "arrow-up", order: 4 },
  },
  crouch: {
    group: "On foot",
    when: foot,
    label: "Crouch or stand up",
    keys: ["KeyC"],
    pad: "Pad1",
    hint: "C",
    touch: { icon: "arrow-down", order: 6 },
  },
  sit: {
    group: "On foot",
    when: foot,
    label: "Sit or lie down",
    keys: ["KeyX"],
    pad: "Pad13",
    hint: "X",
  },
  visor: {
    group: "On foot",
    when: all,
    label: "Helmet visor",
    keys: ["KeyH"],
    pad: { foot: "Pad4+Pad12", eva: "Pad4+Pad12" },
    hint: "H",
  },
  "night-vision": {
    group: "On foot",
    when: all,
    label: "Night vision",
    keys: ["Backquote"],
    pad: "Pad4+Pad9",
    hint: "`",
    touch: { icon: "eye", order: 7 },
  },
  lamp: {
    group: "On foot",
    when: body,
    label: "Lamp on helmet and gun",
    keys: ["KeyL"],
    pad: { foot: "Pad4+Pad10", eva: "Pad1" },
    hint: "L",
    touch: { icon: "spotlight", order: 8 },
  },
  "slot-1": slot(1, "Pad4+Pad2"),
  "slot-2": slot(2, "Pad4+Pad3"),
  "slot-3": slot(3, "Pad4+Pad1"),
  "slot-4": slot(4, "Pad4+Pad0"),
  "slot-5": slot(5, "Pad4+Pad5"),
  "skill-1": skill(1, "Pad4+Pad6"),
  "skill-2": skill(2, "Pad4+Pad7"),
  "skill-3": skill(3, "Pad4+Pad11"),
  // Someone else's skill, for the player to take: a map, a line, a jump together.
  accept: {
    group: "On foot",
    when: all,
    label: "Accept an offer",
    keys: ["Enter"],
    pad: { foot: "Pad4+Pad8", eva: "Pad4+Pad8", helm: "Pad4+Pad13" },
    hint: "Enter",
  },
  "quick-1": {
    group: "On foot",
    when: body,
    label: "Quick slot 1",
    keys: ["Digit9"],
    pad: "Pad4+Pad14",
    hint: "9",
  },
  "quick-2": {
    group: "On foot",
    when: body,
    label: "Quick slot 2",
    keys: ["Digit0"],
    pad: "Pad4+Pad15",
    hint: "0",
  },

  afterburner: {
    group: "Helm",
    when: helm,
    label: "Afterburner",
    keys: ["ShiftLeft", "ShiftRight"],
    pad: "Pad6",
    hint: "Shift",
    hold: true,
    touch: { icon: "flame", order: 2 },
  },
  brake: {
    group: "Helm",
    when: helm,
    label: "Space brake",
    keys: ["Space"],
    pad: "Pad2",
    hint: "Space",
    hold: true,
    touch: { icon: "stop", order: 3 },
  },
  cruise: {
    group: "Helm",
    when: helm,
    label: "Cruise",
    keys: ["KeyX"],
    pad: "Pad10",
    hint: "X",
    touch: { icon: "gauge", order: 4 },
  },
  supercruise: {
    group: "Helm",
    when: helm,
    label: "Supercruise",
    keys: ["KeyQ"],
    pad: "Pad3",
    hint: "Q",
    touch: { icon: "seek-forward", order: 5 },
  },
  autopilot: {
    group: "Helm",
    when: helm,
    label: "Autopilot to the waypoint",
    keys: ["KeyP"],
    pad: "Pad15",
    hint: "P",
  },
  "group-1": fireGroup(1, "Pad4+Pad2"),
  "group-2": fireGroup(2, "Pad4+Pad3"),
  "group-3": fireGroup(3, "Pad4+Pad1"),
  "group-4": fireGroup(4, "Pad4+Pad0"),
  "group-5": fireGroup(5, "Pad4+Pad5"),
  "group-6": fireGroup(6, "Pad4+Pad7"),
  "helm-skill-1": helmSkill(1, "C", "Pad4+Pad14"),
  "helm-skill-2": helmSkill(2, "B", "Pad4+Pad15"),
  "helm-skill-3": helmSkill(3, "7", "Pad4+Pad6"),
  lock: {
    group: "Helm",
    when: helm,
    label: "Missile lock",
    keys: ["KeyL"],
    pad: "Pad5",
    hint: "L",
    touch: { icon: "scan", order: 6 },
  },
  "pay-passage": {
    group: "Helm",
    when: helm,
    label: "Pay pirate demand",
    keys: ["KeyR"],
    hint: "R",
  },
  "tractor-pickup": {
    group: "Helm",
    when: helm,
    label: "Tractor beam · target or selection",
    keys: ["BracketLeft"],
    hint: "[",
  },
  "drone-pickup": {
    group: "Helm",
    when: helm,
    label: "Salvage drones · target or selection",
    keys: ["BracketRight"],
    hint: "]",
  },
  "return-fire": {
    group: "Helm",
    when: helm,
    label: "Return fire",
    keys: ["KeyT"],
    pad: "Pad1",
    hint: "T",
  },
  "sensor-ping": {
    group: "Helm",
    when: helm,
    label: "Sensor ping",
    keys: ["Digit9"],
    hint: "9",
  },
  dark: {
    group: "Helm",
    when: helm,
    label: "Run dark",
    keys: ["KeyG"],
    pad: "Pad13",
    hint: "G",
  },
  "front-lights": {
    group: "Helm",
    when: helm,
    label: "Front lights",
    keys: ["KeyO"],
    hint: "O",
  },
  "spot-light": {
    group: "Helm",
    when: helm,
    label: "Spot light",
    keys: ["Digit8"],
    hint: "8",
  },
  comms: {
    group: "Helm",
    when: helm,
    label: "Comms",
    keys: ["Slash"],
    pad: "Pad4+Pad8",
    hint: "/",
  },
  "target-next": {
    group: "Helm",
    when: outside,
    label: "Next target",
    keys: ["Period"],
    pad: { helm: "Pad4+Pad11", eva: "Pad10" },
    hint: ".",
  },
  "target-previous": {
    group: "Helm",
    when: outside,
    label: "Previous target",
    keys: ["Comma"],
    pad: "Pad4+Pad10",
    hint: ",",
  },

  spin: {
    group: "EVA",
    when: eva,
    label: "Turn on the spot, held",
    keys: ["ShiftLeft", "ShiftRight"],
    pad: "Pad5",
    hint: "Shift",
    hold: true,
  },
  stabilise: {
    group: "EVA",
    when: eva,
    label: "Stabiliser",
    keys: ["KeyX"],
    pad: "Pad3",
    hint: "X",
    touch: { icon: "shield", order: 4 },
  },
  beacon: {
    group: "EVA",
    when: eva,
    label: "Rescue beacon",
    keys: ["KeyB"],
    pad: "Pad13",
    hint: "B",
    touch: { icon: "siren", order: 5 },
  },

  look: {
    group: "Windows and view",
    when: body,
    label: "Turn the view, held",
    keys: ["MouseRight"],
    pad: { foot: "Pad5" },
    hold: true,
    fixed: true,
  },
  straighten: {
    group: "Windows and view",
    when: body,
    label: "Turn the view back",
    keys: ["KeyO"],
    pad: "Pad11",
    hint: "O",
  },
  view: {
    group: "Windows and view",
    when: all,
    label: "Deck or outside view",
    keys: ["Tab"],
    pad: { helm: "Pad11" },
    hint: "Tab",
  },
  character: {
    group: "Windows and view",
    when: all,
    label: "Character",
    keys: ["KeyU"],
    pad: { foot: "Pad15", eva: "Pad15" },
    hint: "U",
  },
  inventory: {
    group: "Windows and view",
    when: all,
    label: "Inventory",
    keys: ["KeyI"],
    pad: { foot: "Pad14", eva: "Pad14" },
    hint: "I",
  },
  map: {
    group: "Windows and view",
    when: all,
    label: "Tactical map",
    keys: ["KeyM"],
    pad: "Pad8",
    hint: "M",
  },
  navigation: {
    group: "Windows and view",
    when: all,
    label: "Navigation",
    keys: ["KeyN"],
    pad: { helm: "Pad4+Pad12" },
    hint: "N",
  },
  systems: {
    group: "Windows and view",
    when: all,
    label: "Ship systems",
    keys: ["KeyY"],
    pad: { helm: "Pad14" },
    hint: "Y",
  },
  factions: {
    group: "Windows and view",
    when: all,
    label: "Factions and war",
    keys: ["KeyF"],
    hint: "F",
  },
  skills: {
    group: "Windows and view",
    when: all,
    label: "Skills",
    keys: ["KeyK"],
    hint: "K",
  },
  quests: {
    group: "Windows and view",
    when: all,
    label: "Quests",
    keys: ["KeyJ"],
    pad: "Pad12",
    hint: "J",
  },
  labels: {
    group: "Windows and view",
    when: all,
    label: "Loot labels",
    keys: ["KeyZ"],
    pad: { foot: "Pad4+Pad13", eva: "Pad4+Pad13" },
    hint: "Z",
  },
  menu: {
    group: "Windows and view",
    when: all,
    label: "Settings, or close a window",
    keys: ["Escape"],
    pad: "Pad9",
    hint: "Esc",
    fixed: true,
  },
} as const satisfies Record<string, ActionRow>;

function slot(n: number, pad: string) {
  return {
    group: "On foot",
    when: body,
    label: `Action bar ${n}`,
    keys: [`Digit${n}`],
    pad,
    hint: String(n),
  } as const;
}
function skill(n: number, pad: string) {
  return {
    group: "On foot",
    when: body,
    label: `Learned skill ${n}`,
    keys: [`Digit${n + 5}`],
    pad,
    hint: String(n + 5),
  } as const;
}
function helmSkill(n: number, key: "C" | "B" | "7", pad: string) {
  return {
    group: "Helm",
    when: helm,
    label: `Learned helm skill ${n}`,
    keys: [key === "7" ? `Digit${key}` : `Key${key}`],
    pad,
    hint: key,
  } as const;
}
function fireGroup(n: number, pad: string) {
  return {
    group: "Helm",
    when: helm,
    label: `Fire group ${n}`,
    keys: [`Digit${n}`, `Numpad${n}`],
    pad,
    hint: String(n),
  } as const;
}

export type ActionId = keyof typeof PLAYER_ACTIONS;
export const ACTION_IDS = Object.keys(PLAYER_ACTIONS) as ActionId[];
export const actionRow = (id: ActionId): ActionRow => PLAYER_ACTIONS[id];

/** The action whose key reads like this in a situation, for a hint that follows
 * the player's own bindings and device. Other text stays as it is. */
export function actionHint(key: string, situation: Situation) {
  const id = ACTION_IDS.find(
    (id) =>
      actionRow(id).hint === key && actionRow(id).when.includes(situation),
  );
  return id ? { action: id } : key;
}
