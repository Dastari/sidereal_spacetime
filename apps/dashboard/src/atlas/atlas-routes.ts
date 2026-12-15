export const sections = [
  { name: "Library", pages: ["models", "textures"] },
  { name: "Crew", pages: ["crew", "arena", "npcs"] },
  { name: "Construction", pages: ["ships", "assembly", "station"] },
  { name: "Universe", pages: ["worlds", "asteroids"] },
  { name: "Stories", pages: ["quests"] },
  { name: "Interface", pages: ["gallery"] },
] as const;
export type Studio = (typeof sections)[number]["pages"][number];
export const labels: Record<Studio, string> = {
  models: "Models",
  textures: "Textures",
  crew: "Wardrobe",
  arena: "Motion arena",
  npcs: "NPCs",
  ships: "Ships",
  assembly: "Whole station",
  station: "Terminal",
  worlds: "Celestials",
  asteroids: "Asteroids",
  quests: "Quests",
  gallery: "UI kit",
};
export function readStudio(hash: string, hosted: boolean): Studio {
  const id = new URLSearchParams(hash.slice(1)).get("studio");
  return (
    sections
      .flatMap<Studio>((s) => s.pages)
      .find((page) => page === id && (hosted || page !== "ships")) ?? "models"
  );
}
export function studioHash(
  page: Studio,
  hash: string,
  asset?: string,
  theme?: string,
) {
  const params = new URLSearchParams(hash.slice(1));
  if (page === "models") params.delete("studio");
  else params.set("studio", page);
  if (asset) params.set("asset", asset);
  if (theme) params.set("theme", theme);
  return "#" + params.toString();
}
export function draftMode(page: Studio) {
  if (page === "arena") return "crew";
  return page === "npcs" || page === "crew" || page === "quests"
    ? page
    : undefined;
}
