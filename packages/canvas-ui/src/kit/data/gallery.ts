import type { KitPage } from "../gallery-page";
import { gridPage, listPage } from "./gallery-lists";
import { scrollPage } from "./gallery-scroll";
import { feedPage, messagePage } from "./gallery-messages";
import { tablePage } from "./gallery-table";
import { factsPage, treePage } from "./gallery-tree";

/** Gallery pages for this section. Each component needs a specimen here. */
export const pages: readonly KitPage[] = [
  scrollPage,
  listPage,
  gridPage,
  tablePage,
  treePage,
  factsPage,
  feedPage,
  messagePage,
];
