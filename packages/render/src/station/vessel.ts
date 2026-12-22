/** Installs a hosted station where the renderer expects the deck of a ship. */
import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import { readStationDeckId } from "@sidereal/sim/station-structure";
import type { HitSurfaceQuery } from "../hit-surface";
import type { InstalledPlacement } from "../installed-equipment";
import {
  createStationView,
  type StationInput,
  type StationPerson,
} from "./station-view";

interface StationSceneState {
  constructionDeckId?: string;
  crewmates?: readonly { localX: number; localY: number }[];
}
interface Displayed {
  localX: number;
  localY: number;
  heading: number;
}

export function createStationVessel(
  scene: Scene,
  parent: TransformNode,
  input: StationInput,
  options: Parameters<typeof createStationView>[3] = {},
) {
  const view = createStationView(scene, parent, input, options);
  const people = (
    state: StationSceneState,
    displayed: Displayed,
    deck: number,
  ): StationPerson[] => [
    { deck, x: displayed.localX, y: displayed.localY },
    ...(state.crewmates ?? []).map((mate) => ({
      deck,
      x: mate.localX,
      y: mate.localY,
    })),
  ];
  const deckOf = (state: StationSceneState) => {
    const read =
      state.constructionDeckId && readStationDeckId(state.constructionDeckId);
    return read && read.stationId === input.id ? read.deck : undefined;
  };
  return {
    station: view,
    meshes: [] as AbstractMesh[],
    placements: [] as InstalledPlacement[],
    walkingElevation: 0,
    /** Only its size is used: on a station the camera follows the player. */
    cameraFrame: { centerX: 0, centerY: 0, halfExtent: 8 },
    setView() {},
    setDoors() {},
    walkFrame(state: StationSceneState, displayed: Displayed) {
      const deck = deckOf(state);
      return deck === undefined
        ? undefined
        : view.walkFrame(
            state.constructionDeckId,
            people(state, displayed, deck),
          );
    },
    beamClip(
      shipRoot: TransformNode,
      deckId: string | undefined,
      origin: Vector3,
      direction: Vector3,
      range: number,
    ) {
      const deck = deckOf({ constructionDeckId: deckId });
      return deck === undefined
        ? undefined
        : view.beamClip(shipRoot, deck, origin, direction, range);
    },
    surface(deckId: string | undefined, ...hit: Parameters<HitSurfaceQuery>) {
      const deck = deckOf({ constructionDeckId: deckId });
      return deck === undefined ? undefined : view.surface(deck, ...hit);
    },
    /** `dt` Infinity: the first look, with doors already where they belong. */
    update(
      state: StationSceneState,
      displayed: Displayed,
      camera: Camera & { alpha: number },
      dt: number,
    ) {
      const deck = deckOf(state);
      if (deck === undefined) return false;
      // Renderer (cos a, -sin a) is station (cos, sin) turned back by heading.
      const angle = -camera.alpha - displayed.heading;
      return view.update({
        deck,
        player: [displayed.localX, displayed.localY],
        toCamera: [Math.cos(angle), Math.sin(angle)],
        people: people(state, displayed, deck),
        dt,
      });
    },
    dispose() {
      view.dispose();
    },
  };
}
export type StationVessel = ReturnType<typeof createStationVessel>;
