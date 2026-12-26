/** The outside camera (#1761): an ordinary ship part on the side of a hull or on its roof. Its picture is
 * on the screens of the same ship. */
import {
  shipLampSpec,
  shipLampModel,
  wholeLampModel,
  type ShipLampSpec,
} from "./ship-lamps";

/** Of what stands outside on a foot of its own, with a head: a lamp or a camera. */
export type ShipHeadSpec =
  | ShipLampSpec
  | (Pick<ShipLampSpec, "head" | "glassM"> & { readonly kind: "camera" });
const CAMERAS: Readonly<Record<string, ShipHeadSpec>> = {
  "outside-camera.sm": {
    ...{ kind: "camera", head: { outM: 0.45, upM: 0.62 }, glassM: 0.42 },
  },
};
export const isShipCamera = (componentId: string) =>
  Object.hasOwn(CAMERAS, componentId);
export const shipHeadSpec = (componentId: string): ShipHeadSpec | undefined =>
  isShipCamera(componentId) ? CAMERAS[componentId] : shipLampSpec(componentId);
/** Lamps and cameras: they go on a side or on the roof, and have files of their own. */
export const hasShipHead = (componentId: string) =>
  shipHeadSpec(componentId) !== undefined;

/** It looks down a little: at who stands at the hatch, and at the pad under the ship. */
export const CAMERA_DIP_RAD = 0.32;
/** On the roof it goes round slowly, the same for everybody who looks. */
export const CAMERA_ROUND_S = 60;
/** Ship-local: 0 ahead, to port positive. `out`: straight out of the side it stands on. */
export const cameraHeading = (out: number | undefined, nowMs: number) =>
  out ?? ((nowMs / 1000 / CAMERA_ROUND_S) % 1) * 2 * Math.PI;

const at = (url: string) =>
  url.replace("/ship-lamps/r001/", "/ship-cameras/r001/");
export const shipHeadModel = (componentId: string) =>
  isShipCamera(componentId)
    ? at(shipLampModel(componentId))
    : shipLampModel(componentId);
/** Put together, for places that show the part alone. */
export const wholeHeadModel = (componentId: string) =>
  isShipCamera(componentId)
    ? at(wholeLampModel(componentId))
    : wholeLampModel(componentId);
