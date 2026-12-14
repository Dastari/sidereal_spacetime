/** Example readings for the component gallery only. */
export const CHARACTER_PREVIEW = {
  vitals: [
    {
      label: "Health",
      current: 386,
      max: 480,
      color: "#ff456a",
      icon: "heart",
    },
    {
      label: "Shield",
      current: 256,
      max: 320,
      color: "#28b9ff",
      icon: "shield",
    },
    { label: "Energy", current: 108, max: 150, color: "#ffe56b", icon: "bolt" },
    {
      label: "Stamina",
      current: 92,
      max: 120,
      color: "#35edc4",
      icon: "stamina",
    },
  ] as const,
};
export { ITEM_PRESENTATION, itemRarity } from "@sidereal/ui/item-frame";
