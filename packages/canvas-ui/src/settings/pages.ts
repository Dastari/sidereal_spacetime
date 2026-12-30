/** The pages of the settings, the same in the game and before it (#3039). */
import {
  GRAPHICS_DEFAULTS,
  GRAPHICS_RANGES,
  type GraphicsSettings,
} from "@sidereal/render/graphics-settings-data";
import type { LocalLightLimit } from "@sidereal/render/local-light-budget";
import {
  CHOICES,
  LIGHTS,
  PRESETS,
  QUALITY,
  SMOOTHING,
  type Preset,
  type QualityControls,
} from "@sidereal/render/quality-presets";
import { drawSettingList, type SettingItem } from "../kit/forms/setting-list";
import { drawButton, drawText } from "../kit/display";
import type { KitIcon } from "../kit/display/icon";
import type { Rect } from "../layout";
import { palette, type CanvasUI } from "../toolkit";
import {
  applyQuality,
  detailOf,
  edgeOf,
  EDGES,
  edgeValues,
  MERGED,
  type Merged,
  type Smoothing,
  ownMix,
  resolutions,
  stepOf,
  stepValues,
} from "./options";

export const SETTINGS_PAGES = [
  "Display",
  "Graphics",
  "Sound",
  "Controls",
  "Gameplay",
  "Comfort",
  "Account",
] as const;
export type SettingsPage = (typeof SETTINGS_PAGES)[number];
export const PAGE_ICONS: Readonly<Record<SettingsPage, KitIcon>> = {
  Display: "eye",
  Graphics: "sliders",
  Sound: "volume",
  Controls: "keyboard",
  Gameplay: "route",
  Comfort: "user",
  Account: "key",
};

export type AudioMix = Record<
  "master" | "music" | "ambience" | "effects" | "ui",
  number
> & {
  muted: boolean;
  ringing?: boolean;
};
/** A switch, a value or a step, with what changes it. Without `set` it is not there. */
export interface Choice<T> {
  readonly value: T;
  readonly set: (value: T) => void;
  /** What it goes back to, where that depends on the device. */
  readonly usual?: T;
}
export interface SettingsProps {
  readonly display: {
    readonly picture?: {
      readonly value?: GraphicsSettings;
      readonly set?: (patch: Partial<GraphicsSettings>) => void;
    };
    readonly scale: Choice<number>;
    /** Windows in the colours of their ship or station, and without frames. */
    readonly looks?: Choice<boolean>;
    readonly labels?: Choice<boolean>;
    readonly chatter?: Choice<boolean>;
    readonly ideas?: Choice<boolean>;
  };
  readonly graphics: {
    /** Measured only while the page is open. */
    readonly quality?: () => QualityControls | undefined;
    readonly lights?: LocalLightLimit;
    readonly setLights?: (limit: LocalLightLimit) => void;
    readonly smoothing?: Smoothing;
  };
  readonly sound: {
    readonly mix?: AudioMix;
    /** What the sliders go back to. */
    readonly usual?: AudioMix;
    readonly set?: (patch: Partial<AudioMix>) => void;
  };
  readonly floorDirections?: Choice<boolean>;
  readonly comfort: {
    readonly motion: Choice<boolean>;
    readonly flash: Choice<boolean>;
    readonly effects?: Choice<number>;
  };
  readonly account: {
    readonly name?: string;
    readonly kind?: string;
    readonly note?: string;
    /** Back to the list of characters. */
    readonly changeCharacter?: () => void;
    readonly transferShown?: boolean;
    readonly transfer?: () => void;
    /** For administrators. */
    readonly developer?: () => void;
    readonly signOut?: () => void;
  };
}

const OWN = "Own mix";
type On = Extract<SettingItem, { kind: "switch" }>;
const onOff = (
  id: string,
  label: string,
  choice: Choice<boolean> | undefined,
  usual: boolean,
  note?: string,
): On[] =>
  choice
    ? [
        {
          ...{ kind: "switch", id, label, note, on: choice.value },
          change: choice.set,
          reset:
            choice.value === (choice.usual ?? usual)
              ? undefined
              : () => choice.set(choice.usual ?? usual),
        },
      ]
    : [];

const PICTURE = [
  ["brightness", "Brightness"],
  ["contrast", "Contrast"],
  ["saturation", "Colour strength"],
] as const;
const LIMITS = [0, 30, 45, 60, 90, 120, 144] as const;
export function displayItems(
  { display: d, graphics }: SettingsProps,
  phone: boolean,
): SettingItem[] {
  const value = d.picture?.value ?? GRAPHICS_DEFAULTS,
    set = d.picture?.set,
    quality = graphics.quality?.(),
    limit = quality?.value.frameLimit ?? 0,
    sizes = phone ? [1, 1.25, 1.5] : [0.75, 1, 1.25, 1.5];
  return [
    { kind: "head", label: "Picture" },
    ...PICTURE.map(([key, label]): SettingItem => {
      const [min, max] = GRAPHICS_RANGES[key];
      return {
        ...{ kind: "slider", id: "graphics-" + key, label },
        ...{ value: value[key] * 100, min: min * 100, max: max * 100 },
        blocked: set ? undefined : "Not available on this device.",
        reset: value[key] !== 1 ? () => set?.({ [key]: 1 }) : undefined,
        change: (v: number) => set?.({ [key]: Math.round(v) / 100 }),
      };
    }),
    ...(quality
      ? [
          {
            ...{ kind: "choice", id: "graphics-frameLimit" },
            ...{ label: "Frame limit", note: "Lower keeps the device cool." },
            value: String(limit),
            // The older steps stay for whoever chose one.
            options: LIMITS.filter(
              (v) => v === limit || [0, 60, 90, 120].includes(v),
            ).map((v) => ({
              value: String(v),
              label: v ? String(v) : "No limit",
            })),
            reset: limit ? () => quality.change({ frameLimit: 0 }) : undefined,
            change: (v: string) =>
              quality.change({
                frameLimit: CHOICES.frameLimit.find((x) => String(x) === v),
              }),
          } satisfies SettingItem,
        ]
      : []),
    { kind: "head", label: "Interface" },
    {
      ...{ kind: "choice", id: "scale", label: "Interface size" },
      value: String(d.scale.value),
      options: sizes.map((v) => ({ value: String(v), label: v * 100 + "%" })),
      reset: d.scale.value === 1 ? undefined : () => d.scale.set(1),
      change: (v: string) => d.scale.set(Number(v)),
    },
    ...onOff(
      ...(["window-looks", "Window colours", d.looks, true] as const),
      "From the ship or station.",
    ),
  ];
}

const word = (p: Preset) => p[0]!.toUpperCase() + p.slice(1);
export function graphicsItems({
  quality,
  lights = "all",
  setLights,
  smoothing,
}: Omit<SettingsProps["graphics"], "quality"> & {
  readonly quality: QualityControls;
}): SettingItem[] {
  const { value, change, fps, recommended, queued } = quality,
    { preset } = value,
    base = QUALITY[preset],
    now = detailOf(value, lights),
    edges = smoothing?.state.requested,
    mixed = ownMix(value, lights, edges),
    apply = (p: Preset) => applyQuality(p, change, setLights, smoothing);
  const merged = (option: Merged): SettingItem => {
    const step = stepOf(option, now, preset),
      usual = option.own[preset],
      choose = (next: string) => {
        const { lights: beams, ...rest } = stepValues(option, next, preset);
        if (beams !== undefined) setLights?.(beams);
        if (Object.keys(rest).length) change(rest);
      },
      shared = {
        ...{ id: "graphics-" + option.id, label: option.label },
        note: step ? option.note : OWN + ".",
        reset: step === usual ? undefined : () => choose(usual),
      };
    if (option.steps.length === 2 && step)
      return {
        ...{ ...shared, kind: "switch", on: step === "on" },
        change: (on: boolean) => choose(on ? "on" : "off"),
      };
    return {
      ...{ ...shared, kind: "choice", value: step ?? OWN, change: choose },
      options: option.steps.map(([value, label]) => ({ value, label })),
    };
  };
  const edge = edges && edgeOf(edges),
    usualEdge = SMOOTHING[preset].mode,
    near = quality.scale < value.renderScale;
  return [
    {
      ...{ kind: "choice", id: "graphics-preset", label: "Quality" },
      note: [
        fps ? `Now ${Math.round(fps)} frames a second.` : "",
        mixed ? `${OWN}, from ${word(preset)}.` : "",
        quality.pending ? "Some of it changes at the next start." : "",
      ]
        .filter(Boolean)
        .join(" "),
      value: preset,
      options: PRESETS.map((p) => ({ value: p, label: word(p) })),
      reset: mixed ? () => apply(preset) : undefined,
      change: (p: string) => apply(p as Preset),
    },
    {
      ...{ kind: "press", id: "graphics-find", label: "Not sure?" },
      note: queued
        ? "The test runs when you choose a character."
        : recommended
          ? `${word(recommended)} suits this device. Test again at any time.`
          : "A short test picks one.",
      ...{ text: queued ? "Test is waiting" : "Find the best" },
      button: { disabled: queued },
      run: quality.find,
    },
    { kind: "head", label: "Sharpness" },
    {
      ...{ kind: "choice", id: "graphics-renderScale", label: "Resolution" },
      note: near
        ? `This device draws ${Math.round(quality.scale * 100)}% of it.`
        : "The world, not the words.",
      value: String(value.renderScale),
      options: resolutions(value.renderScale, preset).map((v) => ({
        value: String(v),
        label: Math.round(v * 100) + "%",
      })),
      reset:
        value.renderScale === base.renderScale
          ? undefined
          : () => change({ renderScale: base.renderScale }),
      change: (v: string) => change({ renderScale: Number(v) }),
    },
    ...(smoothing
      ? [
          {
            ...{ kind: "choice", id: "graphics-aa", label: "Smooth edges" },
            note:
              smoothing.state.error ??
              (edge === "off" ? undefined : smoothing.state.effective.reason) ??
              (smoothing.state.pending
                ? "Preparing…"
                : edge
                  ? undefined
                  : OWN + "."),
            ...{
              value: edge ?? OWN,
              options: EDGES.map(([v, l]) => ({ value: v, label: l })),
            },
            reset:
              edge === usualEdge
                ? undefined
                : () => smoothing.set(SMOOTHING[preset]),
            change: (v: string) =>
              smoothing.set(edgeValues(v as (typeof EDGES)[number][0], preset)),
          } satisfies SettingItem,
        ]
      : []),
    { kind: "head", label: "Light" },
    {
      ...{ kind: "choice", id: "graphics-shadows", label: "Shadows" },
      value: String(value.shadows),
      options: ["Off", "Low", "Medium", "Full"].map((label, i) => ({
        ...{ value: String(CHOICES.shadows[i]), label },
      })),
      reset:
        value.shadows === base.shadows
          ? undefined
          : () => change({ shadows: base.shadows }),
      change: (v: string) =>
        change({ shadows: CHOICES.shadows.find((x) => String(x) === v) }),
    },
    merged(MERGED.lamps),
    ...onOff(
      ...(["graphics-glow", "Glow"] as const),
      { value: value.glow, set: (glow) => change({ glow }) },
      base.glow,
    ),
    { kind: "head", label: "Detail" },
    merged(MERGED.fog),
    merged(MERGED.models),
    {
      ...{ kind: "choice", id: "graphics-crowds" },
      ...{ label: "People in full detail", value: String(value.crowds) },
      options: CHOICES.crowds.map((v) => ({
        ...{ value: String(v), label: String(v) },
      })),
      reset:
        value.crowds === base.crowds
          ? undefined
          : () => change({ crowds: base.crowds }),
      change: (v: string) =>
        change({ crowds: CHOICES.crowds.find((x) => String(x) === v) }),
    },
    merged(MERGED.screens),
    merged(MERGED.sparks),
  ];
}

const CHANNELS = [
  ["music", "Music"],
  ["ambience", "Engines and places"],
  ["effects", "Effects", "Steps, doors, tools and weapons."],
  ["ui", "Buttons and notices"],
] as const;
export function soundItems({
  mix,
  usual,
  set,
}: SettingsProps["sound"]): SettingItem[] {
  if (!mix || !set) return [];
  const level = (
    key: "master" | (typeof CHANNELS)[number][0],
    label: string,
    note?: string,
  ): SettingItem => ({
    ...{ kind: "slider", id: "audio-" + key, label, note },
    ...{ value: mix[key] * 100, min: 0, max: 100 },
    reset:
      usual && Math.abs(usual[key] - mix[key]) > 0.004
        ? () => set({ [key]: usual[key] })
        : undefined,
    change: (v: number) => set({ [key]: Math.round(v) / 100 }),
  });
  return [
    ...onOff(
      ...(["audio-on", "Sound"] as const),
      { value: !mix.muted, set: (on) => set({ muted: !on }) },
      true,
    ),
    // Levels stay adjustable without sound, so they can be set in silence.
    level("master", "Everything"),
    { kind: "head", label: "Mix" },
    ...CHANNELS.map(([key, label, note]) => level(key, label, note)),
  ];
}
export function gameplayItems({
  display: d,
  floorDirections,
}: SettingsProps): SettingItem[] {
  return [
    { kind: "head", label: "Navigation" },
    ...onOff(
      "floor-directions",
      "Floor directions",
      floorDirections,
      false,
      "Show yellow arrows on the station floor.",
    ),
    ...(d.labels || d.chatter || d.ideas
      ? [{ kind: "head", label: "In the world" } as const]
      : []),
    ...onOff(
      ...(["loot-labels", "Loot labels", d.labels, true] as const),
      "Names over things on the floor.",
    ),
    ...onOff(
      ...(["chatter", "Station chatter", d.chatter, true] as const),
      "Remarks from people around you.",
    ),
    ...onOff(
      ...(["ideas", "Ideas and goals", d.ideas, true] as const),
      "What to do next when you follow no quest.",
    ),
  ];
}

export function comfortItems({
  comfort: c,
  sound,
}: SettingsProps): SettingItem[] {
  const { mix, set } = sound;
  return [
    { kind: "head", label: "Movement and light" },
    ...onOff(
      ...(["motion", "Reduced motion", c.motion, false] as const),
      "The interface stands still.",
    ),
    ...onOff(
      ...(["flash", "Fewer flashes and shaking", c.flash] as const),
      false,
      "Lights stay on instead of flashing. The picture does not sway.",
    ),
    ...(c.effects
      ? [
          {
            ...{
              kind: "slider",
              id: "screen-effects",
              label: "Screen effects",
            },
            note: "Frost, haze and interference over the picture.",
            ...{ value: c.effects.value * 100, min: 0, max: 100, step: 5 },
            format: (v: number) => (v ? Math.round(v) + "%" : "Off"),
            reset: c.effects.value === 1 ? undefined : () => c.effects!.set(1),
            change: (v: number) => c.effects!.set(v / 100),
          } satisfies SettingItem,
        ]
      : []),
    ...(mix && set
      ? [
          { kind: "head", label: "Hearing" } as const,
          ...onOff(
            ...(["audio-ringing", "Ringing after blasts"] as const),
            {
              value: mix.ringing ?? true,
              set: (ringing) => set({ ringing }),
            },
            true,
          ),
        ]
      : []),
  ];
}
export function accountItems({ account: a }: SettingsProps): SettingItem[] {
  return [
    ...(a.changeCharacter
      ? [
          {
            ...{ kind: "press", id: "change-character", label: "Character" },
            ...{ note: "Back to your characters.", text: "Change character" },
            run: a.changeCharacter,
          } satisfies SettingItem,
        ]
      : []),
    ...(a.transferShown
      ? [
          {
            ...{ kind: "press", id: "account-transfer" },
            ...{ label: "Move a character", note: "To another account." },
            text: "Transfer",
            button: { disabled: !a.transfer },
            run: () => a.transfer?.(),
          } satisfies SettingItem,
        ]
      : []),
    ...(a.developer
      ? [
          {
            ...{ kind: "press", id: "open-developer", label: "Developer mode" },
            ...{ note: "Rooms and test tools for administrators." },
            ...{ text: "Open", run: a.developer },
          } satisfies SettingItem,
        ]
      : []),
    ...(a.signOut
      ? [
          {
            ...{ kind: "press", id: "sign-out", label: "Leave" },
            ...{ text: "Sign out", run: a.signOut },
          } satisfies SettingItem,
        ]
      : []),
  ];
}

/** Everything on a page back to the usual. Nothing to put back: undefined. */
export function pageReset(page: SettingsPage, p: SettingsProps) {
  // The quality has a way back of its own: it stands for the whole page.
  const quality = page === "Graphics" && p.graphics.quality?.();
  if (quality) {
    const usual = quality.usual ?? "high",
      { lights = "all", setLights, smoothing } = p.graphics;
    return quality.value.preset !== usual ||
      ownMix(quality.value, lights, smoothing?.state.requested)
      ? () => applyQuality(usual, quality.change, setLights, smoothing)
      : undefined;
  }
  const items =
    page === "Display"
      ? displayItems(p, false)
      : page === "Sound"
        ? soundItems(p.sound)
        : page === "Gameplay"
          ? gameplayItems(p)
          : page === "Comfort"
            ? comfortItems(p)
            : [];
  const ways = items.flatMap((item) =>
    item.kind !== "head" && item.reset ? [item.reset] : [],
  );
  return ways.length ? () => ways.forEach((reset) => reset()) : undefined;
}

type Area = Pick<Rect, "x" | "y" | "w">;
/** Every page but the controls, which keep a state of their own. Returns the height. */
export function drawSettingsPage(
  ui: CanvasUI,
  r: Area,
  page: Exclude<SettingsPage, "Controls">,
  p: SettingsProps,
) {
  const phone = !!ui.phone,
    list = (items: readonly SettingItem[], y = r.y) =>
      drawSettingList(ui, { ...r, y }, items, {
        controlWidth: phone ? 250 : 290,
      }) +
      y -
      r.y;
  const words = (text: string, y: number) => {
    const lines = ui.wrap(text, r.w, 14, "body");
    ui.paragraph(text, { ...r, y, h: lines.length * 20 }, 14);
    return lines.length * 20;
  };
  if (page === "Display") return list(displayItems(p, phone));
  if (page === "Graphics") {
    const quality = p.graphics.quality?.();
    return quality
      ? list(graphicsItems({ ...p.graphics, quality }))
      : words("The picture is not ready yet.", r.y);
  }
  if (page === "Sound") {
    const items = soundItems(p.sound);
    return items.length
      ? list(items)
      : words("Sound is not available in this browser.", r.y);
  }
  if (page === "Gameplay") return list(gameplayItems(p));
  if (page === "Comfort") return list(comfortItems(p));
  const { name, kind, note } = p.account;
  let y = r.y;
  if (name) {
    drawText(ui, name, r.x, y, { size: 22, width: r.w });
    y += 30;
  }
  if (kind) {
    drawText(ui, kind, r.x, y, {
      ...{ size: 14, color: palette.muted, width: r.w },
    });
    y += 26;
  }
  if (note) y += words(note, y) + 6;
  const items = accountItems(p);
  return items.length
    ? list(items, y)
    : name || kind || note
      ? y - r.y
      : words("Sign in to see your account here.", y);
}

export function drawPageReset(
  ui: CanvasUI,
  r: Rect,
  page: SettingsPage,
  reset?: () => void,
) {
  if (page === "Account") return;
  drawButton(
    ui,
    "settings-reset",
    "Reset " + page.toLowerCase(),
    { ...r, w: Math.min(r.w, 190) },
    () => {
      reset?.();
      ui.invalidate();
    },
    {
      icon: "rotate-ccw",
      fontSize: 15,
      disabled: !reset,
      reason: reset ? undefined : "Everything is as usual",
    },
  );
}
