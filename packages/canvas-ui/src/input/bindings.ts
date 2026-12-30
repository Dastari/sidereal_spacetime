/** The keys and buttons a player has chosen, on top of the action table. */
import {
  ACTION_IDS,
  actionRow,
  type ActionId,
  type Situation,
} from "./actions";
import type { InputHint, PadButton } from "../kit/display/input-hint";

export type InputDevice = "keyboard" | "gamepad" | "touch";
export interface ControlSettings {
  /** Part of the stick's way that counts as let go, 0 to 0.5. */
  readonly moveDeadZone: number;
  readonly aimDeadZone: number;
  /** How fast the right stick or a finger turns the view, 0.25 to 2. */
  readonly turnSpeed: number;
  /** Walk and fly with the right stick, aim with the left. */
  readonly swapSticks: boolean;
  /** Touch: buttons on the left, stick on the right. */
  readonly leftHanded: boolean;
  /** Touch: size of the stick and the buttons, 0.8 to 1.4. */
  readonly touchSize: number;
  /** Touch buttons: when a finger is used, always, or never. */
  readonly touchButtons: "auto" | "on" | "off";
}
export const DEFAULT_CONTROL_SETTINGS: ControlSettings = {
  moveDeadZone: 0.18,
  aimDeadZone: 0.22,
  turnSpeed: 1,
  swapSticks: false,
  leftHanded: false,
  touchSize: 1,
  touchButtons: "auto",
};
const RANGES = {
  moveDeadZone: [0.05, 0.5],
  aimDeadZone: [0.05, 0.5],
  turnSpeed: [0.25, 2],
  touchSize: [0.8, 1.4],
} as const;

type Kind = "keys" | "pad";
type Chosen = Partial<Record<ActionId, string>>;
interface Saved {
  readonly keys: Chosen;
  readonly pad: Chosen;
  readonly settings: ControlSettings;
}
export const CONTROLS_STORE = "sidereal.controls.v1";
export type ControlStore = Pick<Storage, "getItem" | "setItem">;

const KEY =
  /^(Key[A-Z]|Digit\d|Numpad\w+|F([1-9]|1[0-2])|Arrow(Up|Down|Left|Right)|Shift(Left|Right)|Control(Left|Right)|Alt(Left|Right)|Space|Tab|Enter|Backspace|CapsLock|Home|End|Insert|Delete|PageUp|PageDown|Minus|Equal|BracketLeft|BracketRight|Semicolon|Quote|Backquote|Backslash|IntlBackslash|Comma|Period|Slash)$/;
const PAD = /^(Pad4\+)?Pad(\d|1[0-5])$/;
/** Function keys, Escape and F6 belong to the browser and the interface. */
export const allowedBinding = (kind: Kind, value: string) =>
  kind === "pad"
    ? PAD.test(value) && value !== "Pad9" && value !== "Pad4"
    : KEY.test(value) && !/^F\d/.test(value);

function readSaved(store?: ControlStore): Saved {
  const empty = { keys: {}, pad: {}, settings: DEFAULT_CONTROL_SETTINGS };
  try {
    const raw = JSON.parse(store?.getItem(CONTROLS_STORE) ?? "null") as {
      keys?: Record<string, unknown>;
      pad?: Record<string, unknown>;
      settings?: Record<string, unknown>;
    } | null;
    if (!raw || typeof raw !== "object") return empty;
    const chosen = (kind: Kind): Chosen =>
      Object.fromEntries(
        ACTION_IDS.flatMap((id) => {
          const value = raw[kind]?.[id];
          return typeof value === "string" &&
            !actionRow(id).fixed &&
            (value === "" || allowedBinding(kind, value))
            ? [[id, value]]
            : [];
        }),
      );
    const keys = chosen("keys");
    const pad = chosen("pad");
    // Older profiles may already use a new default key or button at the helm.
    // Preserve the player's own binding and avoid double use until rebound.
    const avoidConflict = (kind: "keys" | "pad", target: ActionId) => {
      const map = kind === "keys" ? keys : pad;
      if (map[target] !== undefined) return;
      const row = actionRow(target);
      const def =
        kind === "keys"
          ? row.keys[0]
          : typeof row.pad === "string"
            ? row.pad
            : row.pad?.helm;
      if (!def) return;
      if (
        ACTION_IDS.some(
          (id) =>
            id !== target &&
            actionRow(id).when.includes("helm") &&
            map[id] === def,
        )
      )
        map[target] = "";
    };
    avoidConflict("keys", "pay-passage");
    avoidConflict("keys", "fire-key");
    avoidConflict("keys", "brake");
    avoidConflict("keys", "tractor-pickup");
    avoidConflict("keys", "drone-pickup");
    avoidConflict("pad", "brake");
    const s = raw.settings ?? {};
    const number = (name: keyof typeof RANGES) => {
      const [low, high] = RANGES[name];
      const v = s[name];
      return typeof v === "number" && Number.isFinite(v)
        ? Math.min(high, Math.max(low, v))
        : DEFAULT_CONTROL_SETTINGS[name];
    };
    return {
      keys,
      pad,
      settings: {
        moveDeadZone: number("moveDeadZone"),
        aimDeadZone: number("aimDeadZone"),
        turnSpeed: number("turnSpeed"),
        touchSize: number("touchSize"),
        swapSticks: s.swapSticks === true,
        leftHanded: s.leftHanded === true,
        touchButtons:
          s.touchButtons === "on" || s.touchButtons === "off"
            ? s.touchButtons
            : "auto",
      },
    };
  } catch {
    return empty;
  }
}

const padGlyphs: readonly PadButton[] = [
  "a",
  "b",
  "x",
  "y",
  "lb",
  "rb",
  "lt",
  "rt",
  "view",
  "menu",
  "ls",
  "rs",
  "up",
  "down",
  "left",
  "right",
];
/** "Pad4+Pad2" as the glyphs a player reads. */
export const padHints = (binding: string): readonly InputHint[] =>
  binding
    .split("+")
    .filter(Boolean)
    .map((part) => ({ pad: padGlyphs[Number(part.slice(3))] }));
const keyHint = (code: string): InputHint =>
  code.startsWith("Mouse")
    ? {
        mouse:
          code === "MouseRight"
            ? "right"
            : code === "MouseMiddle"
              ? "middle"
              : "left",
      }
    : code.replace(/^Shift(Left|Right)$/, "Shift");

export function createBindings(store?: ControlStore) {
  let saved = readSaved(store);
  const listeners = new Set<() => void>();
  const save = (next: Saved) => {
    saved = next;
    try {
      store?.setItem(CONTROLS_STORE, JSON.stringify(saved));
    } catch {
      // Private browsing keeps the choice for this visit only.
    }
    for (const run of listeners) run();
  };
  const keys = (id: ActionId): readonly string[] => {
    const own = saved.keys[id];
    return own === undefined ? actionRow(id).keys : own ? [own] : [];
  };
  const defaultPad = (id: ActionId, situation: Situation) => {
    const { pad } = actionRow(id);
    return typeof pad === "string" ? pad : pad?.[situation];
  };
  const pad = (id: ActionId, situation: Situation) => {
    if (!actionRow(id).when.includes(situation)) return undefined;
    return (saved.pad[id] ?? defaultPad(id, situation)) || undefined;
  };
  const shared = (a: ActionId, b: ActionId) =>
    actionRow(a).when.some((s) => actionRow(b).when.includes(s));
  const current = (kind: Kind, id: ActionId) =>
    kind === "keys"
      ? (keys(id)[0] ?? "")
      : (actionRow(id)
          .when.map((s) => pad(id, s))
          .find(Boolean) ?? "");
  const standard = (kind: Kind, id: ActionId) =>
    kind === "keys"
      ? (actionRow(id).keys[0] ?? "")
      : (actionRow(id)
          .when.map((s) => defaultPad(id, s))
          .find(Boolean) ?? "");
  const uses = (kind: Kind, id: ActionId, value: string) =>
    kind === "keys"
      ? keys(id).includes(value)
      : actionRow(id).when.some((s) => pad(id, s) === value);
  return {
    keys,
    pad,
    current,
    get settings() {
      return saved.settings;
    },
    /** What a key does here. Two held actions may share a key. */
    forKey: (code: string, situation: Situation) =>
      ACTION_IDS.filter(
        (id) =>
          actionRow(id).when.includes(situation) && keys(id).includes(code),
      ),
    /** What a button does here. With LB down only its own layer answers. */
    forPad: (button: number, layer: boolean, situation: Situation) =>
      ACTION_IDS.filter(
        (id) =>
          pad(id, situation) === (layer ? "Pad4+Pad" : "Pad") + String(button),
      ),
    /** Another action that would lose this binding in the same situation. */
    conflict: (kind: Kind, id: ActionId, value: string) =>
      ACTION_IDS.find(
        (other) =>
          other !== id && shared(id, other) && uses(kind, other, value),
      ),
    /** Give an action a binding. The action that had it takes the old one, so
     * nothing is lost. Returns false when the binding cannot be used. */
    set(kind: Kind, id: ActionId, value: string) {
      if (actionRow(id).fixed || (value && !allowedBinding(kind, value)))
        return false;
      const before = current(kind, id);
      const next: Chosen = { ...saved[kind] };
      // A choice that equals the default is no choice.
      const give = (to: ActionId, binding: string) => {
        if (binding === standard(kind, to)) delete next[to];
        else next[to] = binding;
      };
      if (value)
        for (const other of ACTION_IDS)
          if (other !== id && shared(id, other) && uses(kind, other, value)) {
            if (actionRow(other).fixed) return false;
            give(other, before);
          }
      give(id, value);
      save({ ...saved, [kind]: next });
      return true;
    },
    configure(patch: Partial<ControlSettings>) {
      save({ ...saved, settings: { ...saved.settings, ...patch } });
    },
    /** Everything back to the standard, or one action, which may swap again. */
    reset(kind?: Kind, id?: ActionId) {
      if (kind && id) this.set(kind, id, standard(kind, id));
      else save({ keys: {}, pad: {}, settings: DEFAULT_CONTROL_SETTINGS });
    },
    changed: (kind: Kind, id: ActionId) => saved[kind][id] !== undefined,
    /** Whether any key, button or setting differs from the standard. */
    anyChanged: () =>
      Object.keys(saved.keys).length + Object.keys(saved.pad).length > 0 ||
      Object.entries(DEFAULT_CONTROL_SETTINGS).some(
        ([name, value]) =>
          saved.settings[name as keyof ControlSettings] !== value,
      ),
    /** What to press for an action, for the device in the player's hands. */
    hints(
      id: ActionId,
      device: InputDevice,
      situation: Situation,
    ): readonly InputHint[] {
      if (device === "touch") return [];
      if (device === "gamepad") return padHints(pad(id, situation) ?? "");
      const [code] = keys(id);
      return code ? [keyHint(code)] : [];
    },
    subscribe(run: () => void) {
      listeners.add(run);
      return () => void listeners.delete(run);
    },
  };
}
export type Bindings = ReturnType<typeof createBindings>;
