import {
  CHARACTER_EYE_COLORS,
  CHARACTER_HAIR_COLORS,
} from "@sidereal/content/appearance";

export const SKIN_TONES = [
  ["Porcelain", "#edc8ad"],
  ["Light", "#e0b899"],
  ["Olive", "#b59976"],
  ["Tan", "#bc8c68"],
  ["Warm", "#bb805e"],
  ["Brown", "#9c6948"],
  ["Deep", "#764e3b"],
  ["Ebony", "#4b312a"],
] as const;
export const HAIR_COLORS = CHARACTER_HAIR_COLORS;
export const EYE_COLORS = CHARACTER_EYE_COLORS;

export function choiceLabel(value: string) {
  if (value === "warpaint") return "War paint";
  if (value === "cyber") return "Cyber markings";
  const faceNames: Record<string, string> = {
    m_classic: "Classic I",
    m_bold: "Bold",
    m_bright: "Bright I",
    f_classic: "Classic II",
    f_bright: "Bright II",
    f_sharp: "Sharp",
  };
  return (
    faceNames[value] ??
    value.replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase())
  );
}

export function hairLabel(value: string) {
  const name = value.replace(/^(hair|groom)\./, "");
  return choiceLabel(name) + (value.startsWith("groom.") ? " (sculpted)" : "");
}

/** Colours for clothes and armour. */
export const PAINT_COLORS = [
  ["White", "#edf5ff"],
  ["Steel", "#8a93a8"],
  ["Night blue", "#232840"],
  ["Red", "#cd2747"],
  ["Orange", "#ff9a39"],
  ["Yellow", "#ffd560"],
  ["Mint", "#44dfa1"],
  ["Sky blue", "#37caff"],
  ["Blue", "#2f5fd0"],
  ["Violet", "#9656db"],
  ["Pink", "#ff6fb4"],
  ["Brown", "#6b4a35"],
] as const;
