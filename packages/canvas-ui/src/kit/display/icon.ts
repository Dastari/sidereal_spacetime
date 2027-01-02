import { drawAppearanceIcon } from "../../appearance-icons";
import { drawHudIcon, type HudIcon } from "../../hud-icons";
import { fixedShape } from "../../ink";
import type { Rect } from "../../layout";
import { halo, palette, type CanvasUI } from "../../toolkit";
import { commonIcons, type IconPath } from "./icon-paths";
import { spaceIcons } from "./space-icons";

/** Existing HUD glyphs keep their painter, so the HUD and kit stay identical. */
const hudIcons = [
  "guns",
  "missile",
  "ship",
  "flag",
  "heading",
  "oxygen",
  "heart",
  "shield",
  "bolt",
  "stamina",
  "scan",
  "search",
  "grid",
  "repair",
  "dash",
  "crosshair",
  "medkit",
  "cargo",
  "flame",
  "radiation",
  "emp",
  "corrosion",
  "kinetic",
  "gear",
] as const satisfies readonly HudIcon[];
/** Full-colour equipment silhouettes. Best at 36 px and larger. */
const equipmentIcons = [
  "helmet",
  "visor",
  "neck",
  "shoulders",
  "back",
  "chest",
  "gloves",
  "belt",
  "legs",
  "boots",
] as const;

export type KitIcon =
  | HudIcon
  | keyof typeof commonIcons
  | keyof typeof spaceIcons
  | `equipment-${(typeof equipmentIcons)[number]}`;

const paths: ReadonlyMap<string, IconPath> = new Map(
  Object.entries({ ...commonIcons, ...spaceIcons }),
);
const hud: ReadonlySet<string> = new Set(hudIcons);

/** Names by subject, for pickers and the gallery. */
export const iconGroups: readonly {
  readonly title: string;
  readonly icons: readonly KitIcon[];
}[] = [
  {
    title: "Navigation and space",
    icons: `heading compass globe planet asteroid orbit galaxy star-map route waypoint map-pin locate radar antenna station jump-gate rocket moon sun star flag home`,
  },
  {
    title: "Ships and systems",
    icons: `ship fighter freighter shuttle capital thruster helm joystick autopilot warp dock undock landing-pad hull airlock reactor power-cell power plug battery battery-charging solar-panel fuel radiator life-support gravity computer server network signal wifi gauge temperature pump`,
  },
  {
    title: "Cargo and industry",
    icons: `cargo crate container package canister gas-cylinder ore ingot mining smelter fabricator recycle drone crane wallet coins credits cart store bowl cup glass receipt contract barcode qr-code grid`,
  },
  {
    title: "Combat",
    icons: `crosshair target-lock guns turret pistol rifle ammo missile torpedo explosion shield shield-broken scan kinetic flame radiation emp corrosion skull siren`,
  },
  {
    title: "Crew",
    icons: `user users user-plus user-x user-check helmet suit jetpack backpack oxygen heart medkit stamina food bed seat rank handshake fingerprint face-scan hair shirt headphones equipment-helmet equipment-visor equipment-neck equipment-shoulders equipment-back equipment-chest equipment-gloves equipment-belt equipment-legs equipment-boots`,
  },
  {
    title: "Status and alerts",
    icons: `success error warning info help pending offline sync-off bell bell-off lock unlock key eye eye-off clock timer history calendar activity trend-up trend-down bolt droplet snowflake lightbulb headlights spotlight crown gift bug`,
  },
  {
    title: "Tools and settings",
    icons: `gear settings toolbox repair hammer wrench screwdriver weld flask code terminal keyboard remote-control command ladder door door-open room puzzle dice patch`,
  },
  {
    title: "Media",
    icons: `play pause stop record skip-back skip-forward seek-back seek-forward repeat shuffle volume volume-low volume-off mic mic-off camera image video music megaphone`,
  },
  {
    title: "Editing and files",
    icons: `add remove close check check-check edit copy cut trash save undo redo sign-out download upload share search filter sliders sort list-ordered task-list columns layers link pin bookmark tag eraser brush palette eyedropper crop zoom-in zoom-out rotate-cw rotate-ccw refresh mail mail-open chat book file-text folder clipboard`,
  },
  {
    title: "Arrows and layout",
    icons: `arrow-up arrow-down arrow-left arrow-right arrow-left-right arrow-up-down chevron-up chevron-down chevron-left chevron-right chevrons-left chevrons-right chevrons-up-down dash external-link expand maximise minimise fullscreen fullscreen-exit move menu more more-vertical grip`,
  },
].map((group) => ({ ...group, icons: group.icons.split(" ") as KitIcon[] }));

export const iconNames: readonly KitIcon[] = iconGroups.flatMap((g) => g.icons);

export function isKitIcon(name: string): name is KitIcon {
  return (
    paths.has(name) ||
    hud.has(name) ||
    (name.startsWith("equipment-") &&
      equipmentIcons.some((e) => name === "equipment-" + e))
  );
}

/** On a grid of 24, with room for a curve that leaves it a little. */
const shape = (path: string) =>
  fixedShape(new Path2D(path), { x: -2, y: -2, w: 28, h: 28 });
type Compiled = { stroke: Path2D; tint?: Path2D; solid?: Path2D };
const compiled = new Map<string, Compiled>();
function compile(name: string, [stroke, tint, solid]: IconPath) {
  let icon = compiled.get(name);
  if (!icon) {
    icon = {
      stroke: shape(stroke),
      tint: tint ? shape(tint) : undefined,
      solid: solid ? shape(solid) : undefined,
    };
    compiled.set(name, icon);
  }
  return icon;
}

export interface KitIconOptions {
  readonly color?: string;
  /** Strength of the tinted region, 0 to 1. */
  readonly tint?: number;
  /** Reserve for the active element. */
  readonly glow?: boolean;
  /** Stroke multiplier. The main actions of a screen use heavier marks. */
  readonly weight?: number;
}
/** Draw a named icon in the largest centred square of `r`. */
export function drawIcon(
  ui: CanvasUI,
  r: Rect,
  name: KitIcon,
  options: KitIconOptions = {},
) {
  const size = Math.min(r.w, r.h);
  if (!(size > 0)) return;
  const color = options.color ?? palette.blue;
  const path = paths.get(name);
  if (!path) {
    if (name.startsWith("equipment-"))
      drawAppearanceIcon(ui, r, name.slice("equipment-".length));
    else if (hud.has(name)) {
      if (ui.bare)
        drawHudIcon(ui, r, name as HudIcon, {
          ...{ color: halo().color, wider: (halo().width * 24) / size },
        });
      drawHudIcon(ui, r, name as HudIcon, { color, glow: options.glow });
    }
    return;
  }
  if (typeof Path2D === "undefined") return;
  const { stroke, tint, solid } = compile(name, path);
  const c = ui.ctx;
  c.save();
  // Whole-pixel origins keep vertical and horizontal strokes sharp.
  c.translate(
    Math.round(r.x + (r.w - size) / 2),
    Math.round(r.y + (r.h - size) / 2),
  );
  c.scale(size / 24, size / 24);
  c.strokeStyle = c.fillStyle = color;
  // About 1.4 px at 14 px, thinning to the grid weight as the icon grows.
  c.lineWidth =
    Math.min(2.4, Math.max(1.6, 1 + 20 / size)) * (options.weight ?? 1);
  c.lineCap = c.lineJoin = "round";
  if (ui.bare) {
    const { lineWidth } = c;
    c.strokeStyle = halo().color;
    c.lineWidth += (halo().width * 24) / size;
    c.stroke(stroke);
    c.lineWidth = lineWidth;
    c.strokeStyle = color;
  }
  if (tint) {
    const alpha = c.globalAlpha;
    c.globalAlpha = alpha * (options.tint ?? 0.24);
    c.fill(tint);
    c.globalAlpha = alpha;
  }
  if (options.glow) {
    c.shadowColor = color;
    c.shadowBlur = Math.min(6, size * 0.2);
  }
  c.stroke(stroke);
  if (solid) c.fill(solid);
  c.restore();
}

/** An icon as a painter, for menus and windows that take one. */
export const iconPainter =
  (name: KitIcon) => (ui: CanvasUI, r: Rect, color: string) =>
    drawIcon(ui, r, name, { color });
