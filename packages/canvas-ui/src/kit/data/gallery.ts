import type { KitPage } from "../gallery-page";
import { gridPage, listPage } from "./gallery-lists";
import { scrollPage } from "./gallery-scroll";
import { tablePage } from "./gallery-table";

/** Gallery pages for this section. Each component needs a specimen here. */
export const pages: readonly KitPage[] = [
  scrollPage,
  listPage,
  gridPage,
  tablePage,
];
