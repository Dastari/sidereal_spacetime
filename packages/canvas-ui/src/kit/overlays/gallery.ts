import type { KitPage } from "../gallery-page";
import { desktopPages } from "./gallery-desktop";
import { navigationPages } from "./gallery-navigation";
import { overlayPages } from "./gallery-overlays";

/** Gallery pages for this section. Each component needs a specimen here. */
export const pages: readonly KitPage[] = [
  ...desktopPages,
  ...overlayPages,
  ...navigationPages,
];
