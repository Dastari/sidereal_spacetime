// This is the only runtime entry to the phone layout from the game canvas.
export { pageScale, sizeSetting } from "./scale";
export { frame, room } from "../kit/phone/frame";
export { coreSteps } from "./core";
export { jobCards } from "./jobs";
export { workshopLayout, freightPage, fuelPage } from "./industry";
export {
  layout,
  clearMarkers,
  moveCoveredObjectives,
  zones,
  chatRect,
} from "./play";
export { accessOpen, backAccess, accessPage } from "./access";
export { waitingForShip, assignmentPage } from "./assignment";
export { foot, playing, pickerOpen } from "./foot";
export { goalLine, goalOf } from "./goal";
export { helm, canShoot } from "./helm";
export { qualitySection, graphicChoices } from "./graphics";
export { menu, backMenu } from "./menu";
export { bag, backBag, inspectWorn, viewingWorn } from "./bag";
export { buildPage } from "./work";
export { pinch } from "../kit/phone/pinch";
export {
  stationPage,
  closePlaces,
  selectionCamera,
  chartReserved,
  chartHeader,
  placeStrip,
} from "./chart";
export { roomsAt, roomChoices, decks } from "./places";
export { conversation, pageLinks, overview, character } from "./services";
export {
  entrySpace,
  editorSpace,
  storySpace,
  typingName,
  accountPage,
  loadingPage,
  rosterPage,
} from "./entry";
export { chatPage, tradeCard, tradePage, backTrade } from "./exchange";
