export const sections = [
  { name: "Library", pages: ["models", "textures", "notes"] },
  { name: "Crew", pages: ["crew", "arena"] },
  { name: "Construction", pages: ["ships"] },
  { name: "Universe", pages: ["worlds", "asteroids"] },
  { name: "Interface", pages: ["gallery"] },
] as const;
export type Studio = (typeof sections)[number]["pages"][number];
export const labels: Record<Studio, string> = {
  models: "Models",
  notes: "Old notes",
  textures: "Textures",
  crew: "Wardrobe",
  arena: "Motion arena",
  ships: "Ships",
  worlds: "Celestials",
  asteroids: "Asteroids",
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
  return page === "crew" || page === "arena" ? "crew" : undefined;
}
