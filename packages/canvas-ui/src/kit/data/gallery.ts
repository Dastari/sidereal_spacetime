import { contactMarksPage } from "../../contact-marks-gallery";
import { stationMapPage } from "../../station-map-gallery";
import type { KitPage } from "../gallery-page";
import { kanbanPage, schedulePage } from "./gallery-boards";
import { graphPage } from "./gallery-graph";
import {
  changesPage,
  pivotPage,
  progressPage,
  propertyPage,
} from "./gallery-inspect";
import { gridPage, listPage } from "./gallery-lists";
import { mapPage } from "./gallery-map";
import { feedPage, messagePage } from "./gallery-messages";
import { scrollPage } from "./gallery-scroll";
import {
  manifestPage,
  marketPage,
  missionPage,
  rosterPage,
  techPage,
} from "./gallery-specimens";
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
  kanbanPage,
  schedulePage,
  changesPage,
  pivotPage,
  progressPage,
  propertyPage,
  graphPage,
  mapPage,
  stationMapPage,
  contactMarksPage,
  manifestPage,
  marketPage,
  missionPage,
  rosterPage,
  techPage,
];
