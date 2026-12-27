/**
 * What can be set about the space in an area or in a whole system (#1715): a ready look, and every value
 * of it that shall be another one. The changed value is marked and can be put back to that of the look.
 */
import type { PropertyField, PropertyGroup } from "@sidereal/canvas-ui/kit";
import {
  AMBIENCE_LOOKS,
  ambienceLook,
  CLEAR_AMBIENCE,
  HAZARD_KINDS,
  type AmbienceFog,
  type AmbienceLight,
  type AmbienceMusic,
  type AmbienceRgb,
  type AmbienceStorm,
  type AreaAmbience,
  type AreaHarm,
  type HazardKind,
} from "@sidereal/content/ambience";
import {
  AREA_SCREEN_EFFECTS,
  SCREEN_EFFECTS,
} from "@sidereal/content/screen-effects";
import { fullAreaAmbience } from "@sidereal/sim/ambience";

/** An area on the map, or the map itself. */
export interface HasAmbience {
  ambience?: AreaAmbience;
  backgroundId?: string;
}
export interface AmbienceEdit {
  /** One step. */
  now(run: (area: HasAmbience) => void): void;
  /** While a slider moves: seen at once, one step when it rests. */
  soon(key: string, run: (area: HasAmbience) => void): void;
}
type Part = "fog" | "light" | "storm" | "effects" | "rules" | "hazards";
const PARTS: readonly Part[] = [
  ...(["fog", "light", "storm", "effects", "rules", "hazards"] as const),
];
type Open = { -readonly [K in keyof AreaAmbience]: AreaAmbience[K] };

/** Changes one value and leaves nothing empty behind. */
function put(area: HasAmbience, run: (a: Open) => void) {
  const next: Open = { ...area.ambience };
  run(next);
  for (const part of PARTS)
    if (next[part] && !Object.keys(next[part]).length) delete next[part];
  if (Object.keys(next).length) area.ambience = next;
  else delete area.ambience;
}
function putPart(area: HasAmbience, part: Part, values: object) {
  put(area, (a) => {
    const all = Object.entries({ ...a[part], ...values }).filter(
      ([, v]) => v !== undefined,
    );
    a[part] = Object.fromEntries(all);
  });
}

/** Hue in degrees, colourfulness and brightness 0 to 1. */
export function hueOf([r, g, b]: AmbienceRgb): [number, number, number] {
  const most = Math.max(r, g, b),
    span = most - Math.min(r, g, b);
  if (!span) return [0, 0, most];
  const h =
    most === r
      ? ((g - b) / span + 6) % 6
      : most === g
        ? (b - r) / span + 2
        : (r - g) / span + 4;
  return [Math.round(h * 60) % 360, span / most, most];
}
export function rgbOf(h: number, s: number, v: number): AmbienceRgb {
  const at = (n: number) => {
    const k = (n + h / 60) % 6;
    return Number(
      (v * (1 - s * Math.max(0, Math.min(1, k, 4 - k)))).toFixed(3),
    );
  };
  return [at(5), at(3), at(1)];
}
/** The body of the fog is the same colour with little light in it. */
const BODY = 0.16;
const percent = (v: number) => `${Math.round(v * 100)}%`;
const HARMS: Readonly<Record<HazardKind, string>> = {
  plasma: "Plasma",
  radiation: "Radiation",
  thermal: "Heat",
};
const MUSIC: Readonly<Record<AmbienceMusic, string>> = {
  flight: "The usual one of the system",
  field: "Asteroid field",
  dark: "Dark",
};

/** What the area does to ships with a pilot. They are told twenty seconds before. */
function hazardGroup(
  own: AreaAmbience,
  all: AreaAmbience,
  edit: AmbienceEdit | undefined,
): PropertyGroup {
  const disabled = !edit,
    harm: AreaHarm = all.hazards?.harm ?? {
      ...{ kind: "plasma", perM2S: 0, edge: 0.3 },
    },
    strikes = all.hazards?.strikes ?? { perMinute: 0, damage: 90 },
    setHarm = (next: Partial<AreaHarm>) => (a: HasAmbience) =>
      putPart(a, "hazards", { harm: { ...harm, ...next } }),
    setStrikes = (next: Partial<typeof strikes>) => (a: HasAmbience) =>
      putPart(a, "hazards", { strikes: { ...strikes, ...next } }),
    changed = !!own.hazards && !!edit,
    back = changed
      ? {
          onReset: () =>
            edit.now((area) => put(area, (a) => void delete a.hazards)),
        }
      : {};
  return {
    id: "ambience-hazards",
    title: "What it does to ships",
    fields: [
      {
        ...{ id: "ambience-harm-kind", label: "Harm", disabled },
        ...{ kind: "choice", value: harm.kind, ...back },
        options: HAZARD_KINDS.map((value) => ({ value, label: HARMS[value] })),
        onChange: (kind: string) =>
          edit?.now(setHarm({ kind: kind as HazardKind })),
      },
      {
        ...{ id: "ambience-harm", label: "Harm in its heart", disabled },
        ...{ kind: "slider", value: harm.perM2S, min: 0, max: 0.5, step: 0.01 },
        format: (v: number) => (v ? `${v.toFixed(2)} a second and m²` : "None"),
        description:
          "0.12 empties the shield of a Wayfarer in half a minute, 0.04 never",
        onChange: (perM2S: number) => edit?.soon("harm", setHarm({ perM2S })),
      },
      {
        ...{ id: "ambience-harm-edge", label: "Of that at the edge", disabled },
        ...{ kind: "slider", value: harm.edge, min: 0, max: 1, step: 0.01 },
        format: percent,
        onChange: (edge: number) => edit?.soon("harm-edge", setHarm({ edge })),
      },
      {
        ...{ id: "ambience-strikes", label: "Lightning hits ships", disabled },
        ...{ kind: "slider", value: strikes.perMinute },
        ...{ min: 0, max: 3, step: 0.05 },
        format: (v: number) =>
          v ? `${v.toFixed(2)} a minute for a loud ship` : "Never",
        onChange: (perMinute: number) =>
          edit?.soon("strikes", setStrikes({ perMinute })),
      },
      {
        ...{ id: "ambience-strike", label: "Damage of a strike", disabled },
        ...{ kind: "slider", value: strikes.damage },
        ...{ min: 0, max: 400, step: 10, format: String },
        onChange: (damage: number) =>
          edit?.soon("strike", setStrikes({ damage })),
      },
    ],
  } as PropertyGroup;
}
export function ambienceGroups(
  area: HasAmbience,
  edit: AmbienceEdit | undefined,
  whole = false,
): PropertyGroup[] {
  const own = area.ambience ?? {},
    all = fullAreaAmbience(own),
    fog: AmbienceFog = { ...CLEAR_AMBIENCE.fog, ...all.fog },
    light: AmbienceLight = { ...CLEAR_AMBIENCE.light, ...all.light },
    storm: AmbienceStorm = { ...CLEAR_AMBIENCE.storm, ...all.storm },
    disabled = !edit;
  /** A slider for one value of a part. */
  const slider = (
    part: Part,
    key: string,
    label: string,
    value: number,
    range: { min: number; max: number; step: number },
    format: (v: number) => string,
    more?: Partial<PropertyField>,
    to: (v: number) => object = (v) => ({ [key]: v }),
  ): PropertyField => {
    const keys = Object.keys(to(value)),
      changed = keys.some(
        (k) =>
          (own[part] as Record<string, unknown> | undefined)?.[k] !== undefined,
      );
    return {
      ...{ id: `ambience-${part}-${key}`, label, disabled, ...range },
      ...{ kind: "slider", value, format },
      onChange: (v: number) =>
        edit?.soon(`${part}-${key}`, (a) => putPart(a, part, to(v))),
      ...(changed && edit
        ? {
            onReset: () =>
              edit.now((a) =>
                putPart(
                  a,
                  part,
                  Object.fromEntries(keys.map((k) => [k, undefined])),
                ),
              ),
          }
        : {}),
      ...more,
    } as PropertyField;
  };
  const share = { min: 0, max: 1, step: 0.01 },
    metres = (v: number) => `${Math.round(v)} m`;
  /** Three sliders for one colour. */
  const colour = (
    part: "fog" | "storm",
    key: "glow" | "color",
    label: string,
    rgb: AmbienceRgb,
  ): PropertyField[] => {
    const [h, s, v] = hueOf(rgb),
      to = (next: AmbienceRgb) =>
        part === "fog"
          ? {
              glow: next,
              fleck: next.map((c) => Number(Math.min(1, c * 1.3).toFixed(3))),
              color: next.map((c) => Number((c * BODY).toFixed(4))),
            }
          : { [key]: next };
    return [
      slider(
        ...([part, `${key}-hue`, `${label}: colour`, h] as const),
        ...([{ min: 0, max: 359, step: 1 }, (d: number) => `${d}°`] as const),
        { description: "0 red, 60 yellow, 120 green, 180 cyan, 240 blue" },
        (d) => to(rgbOf(d, Math.max(s, 0.05), v)),
      ),
      slider(
        ...([part, `${key}-full`, `${label}: colourfulness`, s] as const),
        ...([
          share,
          percent,
          undefined,
          (d: number) => to(rgbOf(h, d, v)),
        ] as const),
      ),
      slider(
        ...([part, `${key}-light`, `${label}: brightness`, v] as const),
        ...([
          share,
          percent,
          undefined,
          (d: number) => to(rgbOf(h, s, d)),
        ] as const),
      ),
    ];
  };
  const look = ambienceLook(own.look);
  return [
    {
      id: "ambience",
      title: whole ? "What space is like" : "What space is like in it",
      fields: [
        ...(whole
          ? []
          : [
              {
                ...{
                  id: "area-intensity",
                  label: "Intensity",
                  kind: "number" as const,
                  disabled,
                },
                ...{
                  min: 0,
                  max: 300,
                  step: 5,
                  unit: "%",
                  value: own.intensityPct ?? 100,
                },
                description:
                  "Scales damage, lightning, fog, light and sound. 100% keeps the original values.",
                onChange: (n: number) =>
                  edit?.now((area) =>
                    put(area, (a) => {
                      if (n === 100) delete a.intensityPct;
                      else a.intensityPct = n;
                    }),
                  ),
              },
            ]),
        {
          ...{ id: "ambience-look", label: "Ready look", disabled },
          ...{ kind: "choice", value: own.look ?? "" },
          options: [
            { value: "", label: whole ? "Open space" : "As around it" },
            ...AMBIENCE_LOOKS.map(({ id, name }) => ({
              value: id,
              label: name,
            })),
          ],
          description: look?.description,
          // A new look comes as it is, with its sky. Rules for ships stay.
          onChange: (id: string) =>
            edit?.now((a) => {
              const { rules, hazards, intensityPct } = a.ambience ?? {},
                sky = ambienceLook(id)?.backgroundId;
              if (id || rules || hazards || intensityPct !== undefined)
                a.ambience = {
                  ...(id ? { look: id } : {}),
                  ...(intensityPct !== undefined ? { intensityPct } : {}),
                  ...(rules ? { rules } : {}),
                  ...(hazards ? { hazards } : {}),
                };
              else delete a.ambience;
              if (sky) a.backgroundId = sky;
              else if (!whole && !id) delete a.backgroundId;
            }),
        },
        {
          ...{ id: "ambience-music", label: "Music", disabled },
          ...{ kind: "choice", value: all.music ?? "" },
          options: [
            { value: "", label: whole ? "As usual" : "As around it" },
            ...Object.entries(MUSIC).map(([value, label]) => ({
              value,
              label,
            })),
          ],
          onChange: (id: string) =>
            edit?.now((area) =>
              put(area, (a) => {
                if (id) a.music = id as AmbienceMusic;
                else delete a.music;
              }),
            ),
        },
        {
          ...{ id: "ambience-dust", label: "Flecks of dust", disabled },
          ...{ kind: "slider", value: all.dust ?? 0.5, ...share },
          format: percent,
          onChange: (v: number) =>
            edit?.soon("dust", (area) => put(area, (a) => void (a.dust = v))),
          ...(own.dust !== undefined && edit
            ? {
                onReset: () =>
                  edit.now((area) => put(area, (a) => void delete a.dust)),
              }
            : {}),
        },
      ],
    },
    {
      id: "ambience-fog",
      title: "Fog",
      fields: [
        slider("fog", "density", "Thickness", fog.density, share, percent),
        {
          ...{ id: "ambience-fog-motion", label: "Moving fog", disabled },
          kind: "choice",
          value: (fog.smoke ?? 0) >= 0.5 ? "smoke" : "streaks",
          options: [
            { value: "streaks", label: "Streaks" },
            { value: "smoke", label: "Smoke" },
          ],
          onChange: (value: string) =>
            edit?.now((a) =>
              putPart(a, "fog", { smoke: value === "smoke" ? 1 : 0 }),
            ),
          ...(own.fog?.smoke !== undefined && edit
            ? {
                onReset: () =>
                  edit.now((a) => putPart(a, "fog", { smoke: undefined })),
              }
            : {}),
        },
        slider(
          ...(["fog", "clearM", "Clear round the ship", fog.clearM] as const),
          ...([{ min: 5, max: 300, step: 1 }, metres] as const),
        ),
        slider(
          ...(["fog", "reachM", "Nothing seen after", fog.reachM] as const),
          ...([{ min: 60, max: 2000, step: 10 }, metres] as const),
        ),
        slider(
          "fog",
          "lanes",
          "Banks and clear lanes",
          fog.lanes,
          share,
          percent,
        ),
        slider(
          ...(["fog", "scaleM", "Size of the banks", fog.scaleM] as const),
          ...([{ min: 40, max: 1000, step: 10 }, metres] as const),
        ),
        slider(
          ...(["fog", "driftMs", "Drift", fog.driftMs] as const),
          ...([
            { min: 0, max: 20, step: 0.5 },
            (v: number) => `${v} m/s`,
          ] as const),
        ),
        ...colour("fog", "glow", "Fog", fog.glow),
        slider(
          ...(["fog", "threads", "Hot threads", fog.threads ?? 0] as const),
          ...([share, percent] as const),
        ),
        slider(
          ...(["fog", "weight", "Heavy", fog.weight ?? 0.5] as const),
          ...([share, percent] as const),
          { description: "Light fog gives way at once, heavy fog slowly" },
        ),
        slider(
          ...(["fog", "healS", "A hole closes in", fog.healS ?? 8] as const),
          ...([
            { min: 1, max: 60, step: 1 },
            (v: number) => `${Math.round(v)} s`,
          ] as const),
        ),
        slider(
          ...(["fog", "rocks", "Rocks deep below", fog.rocks ?? 0] as const),
          ...([share, percent] as const),
        ),
        slider(
          ...(["fog", "glitter", "Glitter", fog.glitter ?? 0] as const),
          ...([share, percent] as const),
          { description: "Grains of ice that flash up in the light" },
        ),
      ],
    },
    {
      id: "ambience-light",
      title: "Light",
      fields: [
        slider("light", "key", "Light of the star", light.key, share, percent),
        slider(
          "light",
          "ambient",
          "Light from all sides",
          light.ambient,
          share,
          percent,
        ),
      ],
    },
    {
      id: "ambience-storm",
      title: "Lightning",
      fields: [
        slider(
          ...([
            "storm",
            "perMinute",
            "Strikes close by a minute",
            storm.perMinute,
          ] as const),
          ...([
            { min: 0, max: 6, step: 0.1 },
            (n: number) => n.toFixed(1),
          ] as const),
        ),
        slider(
          "storm",
          "brightness",
          "Brightness",
          storm.brightness,
          share,
          percent,
        ),
        ...colour("storm", "color", "Lightning", storm.color),
      ],
    },
    {
      id: "ambience-effects",
      title: "Effects over the picture",
      fields: AREA_SCREEN_EFFECTS.map((name) =>
        slider(
          ...(["effects", name, SCREEN_EFFECTS[name].label] as const),
          ...([all.effects?.[name] ?? 0, share, percent] as const),
        ),
      ),
    },
    // What is said of a whole system harms nobody: a hazard needs an edge where it is told.
    ...(whole ? [] : [hazardGroup(own, all, edit)]),
    {
      id: "ambience-rules",
      title: "Rules for ships",
      fields: [
        {
          ...{ id: "ambience-speed", label: "Highest speed", disabled },
          ...{ kind: "number", unit: "m/s", min: 0, max: 100_000, step: 5 },
          value: all.rules?.speedLimitMs ?? 0,
          description: "0: no limit",
          onChange: (v: number) =>
            edit?.now((a) =>
              putPart(a, "rules", {
                speedLimitMs: v > 0 ? Math.max(5, v) : undefined,
              }),
            ),
        },
        slider(
          ...(["rules", "sensorShare", "Reach of scanners"] as const),
          ...([
            all.rules?.sensorShare ?? 1,
            { min: 0.05, max: 1, step: 0.05 },
          ] as const),
          ...([
            percent,
            undefined,
            (v: number) => ({ sensorShare: v }),
          ] as const),
        ),
      ],
    },
  ];
}
