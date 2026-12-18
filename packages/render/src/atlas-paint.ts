export const channels = [
  "primary",
  "secondary",
  "accent",
  "trim",
  "metal",
  "dark",
] as const;
export type Channel = (typeof channels)[number];
export type Dye = Record<Channel, string>;
export { PANEL_FLOORS, PANEL_WALLS } from "./prefab-ship/panel-patterns";
export type PanelFinish = { floor: number; wall: number; wear: number };
export const cleanPanels: PanelFinish = { floor: 0, wall: 0, wear: 0 };
export type Finish = {
  panels?: PanelFinish;
  dye: Dye;
  mapping: Record<string, Channel | "original">;
  original: boolean;
};

/** Match exported material semantics, never infer a slot from a mesh or item ID. */
export function channelFor(name: string): Channel | undefined {
  const key = name
    .toLowerCase()
    .split("@")[0]
    .replace(/\.\d{3,}$/, "")
    .replace(/^slot\d*[:_]/, "");
  if (
    /^(emit|fx:|core\.|trace\.)|glass|light|hazard|skin|visor|screen|display|insignia|hair|face|glow|label/.test(
      key,
    )
  )
    return;
  if (
    /(^|[.\-_])(primary|pale|suit|porcelain|wall|white|deck|ceiling|grey|polymer)(-enamel|-mapped)?$/.test(
      key,
    )
  )
    return "primary";
  if (
    /(^|[.\-_])(secondary|navy|indigo|navyblue|blue|core)$/.test(key) ||
    ["deck_dark", "wall_dark"].includes(key)
  )
    return "secondary";
  if (/(^|[.\-_])(accent|red|wine|burgundy|reddark)(-paint)?$/.test(key))
    return "accent";
  if (/(^|[.\-_])(trim|rail|edge|copper|bronze)$/.test(key)) return "trim";
  if (/(^|[.\-_])(steel|metal)$/.test(key)) return "metal";
  if (/(^|[.\-_])(dark|rubber|grip|recess|elastomer)(-service)?$/.test(key))
    return "dark";
}

/** Use the same material policy on a loose part and in a completed assembly. */
export function finishColour(finish: Finish, material: string) {
  const slot = finish.mapping[material] ?? channelFor(material);
  if (!finish.original && slot && slot !== "original") return finish.dye[slot];
}
