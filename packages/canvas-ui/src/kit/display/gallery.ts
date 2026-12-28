import type { KitPage } from "../gallery-page";
import { builds } from "./gallery-builds";
import { controlPages } from "./gallery-controls";
import { displayPages } from "./gallery-display";

/** Gallery pages for this section. Each component needs a specimen here. */
export const pages: readonly KitPage[] = [
  ...controlPages,
  builds,
  ...displayPages,
];
