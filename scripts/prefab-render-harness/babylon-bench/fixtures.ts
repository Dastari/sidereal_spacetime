import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  prefabConstructionDocument,
  prefabToShipMetres,
} from "@sidereal/sim/prefab-construction";
import {
  stationStructure,
  stationDeckId,
  wingToStation,
  CLOSED_PASSAGES,
} from "@sidereal/sim/station-structure";
import { freeStationSpot } from "@sidereal/sim/station-walk";
import type { SceneState, createWorld } from "@sidereal/render";
import type { View } from "./plan";

type Fixture = {
  options: NonNullable<Parameters<typeof createWorld>[2]>;
  state: SceneState;
  walk?: (seconds: number) => number;
};
const station = { id: "review", planId: plan.id, planRevision: plan.revision };
const initial = {
  heading: 0,
  x: 0,
  y: 0,
  localX: 0,
  localY: 0,
  grid: false,
  inspect: false,
  interior: true,
};
function hall(people: number): Fixture {
  const layout = stationStructure(plan.id, plan.revision)!;
  const elevation = layout.decks.get(2)!.elevationM;
  const wing = plan.wings.find((w) => w.id === "main")!;
  const spots: { x: number; y: number }[] = [];
  for (let i = 0; i < people; i++) {
    const [x, y] = wingToStation(wing, [
      134 + ((i % 7) - 3) * 1.45 + Math.sin(i * 2) * 0.18,
      111.3 + (Math.floor(i / 7) - 2) * 1.2 + Math.cos(i * 3) * 0.1,
    ]);
    const spot = freeStationSpot(
      layout,
      station.id,
      2,
      CLOSED_PASSAGES,
      { x, y },
      (x, y) => spots.some((p) => Math.hypot(p.x - x, p.y - y) < 1),
    );
    if (!spot) throw Error("No place to stand in arrivals");
    spots.push(spot);
  }
  const [self] = spots.splice(10, 1);
  return {
    options: { station },
    state: {
      ...initial,
      localX: self!.x,
      localY: self!.y,
      constructionDeckId: stationDeckId(station.id, 2),
      constructionSupportElevation: elevation,
      crewmates: spots.map(({ x, y }, i) => ({
        id: "mate-" + i,
        name: "",
        localX: x,
        localY: y,
        elevation,
        connected: true,
        sprinting: false,
        seated: false,
        dead: false,
        aimActive: false,
        aimAngle: 0,
        shotSequence: 0n,
        appearance: { outfit: "crew", weapon: "none" },
        heldItem: null,
      })),
    },
  };
}
export function fixture(view: View, people = 21, authored = false): Fixture {
  if (view === "B") return hall(people);
  const doc = prefabById(authored ? "fed.m.wayfarer" : "fed.m.wayfarer-plan")!;
  const ship = prefabConstructionDocument(doc, defaultPrefabComponentCatalog());
  const construction = {
    instanceId: ship.layout.id,
    documentJson: JSON.stringify(ship),
    deckId: "deck-0",
  };
  if (view === "D") {
    const [localX, localY] = prefabToShipMetres(doc)([authored ? 0 : 11, 0]);
    let at = localY;
    return {
      options: {
        construction,
        onFrameCamera(camera) {
          camera.target.set(localX, 0.8, -at);
          camera.radius = 18;
        },
      },
      state: { ...initial, localX, localY },
      walk: (s) => (at = localY + 3 * Math.sin((s * Math.PI) / 5)),
    };
  }
  const gate = {
    id: "review-gate",
    look: "ring",
    factionId: "federation",
    heading: 0,
    x: 36,
    y: 180,
    shipId: "",
    phase: "standby",
    elapsed: 0,
    length: 1,
    busy: false,
    arriving: 0,
  };
  const bodies: SceneState["bodies"] =
    view === "A"
      ? [
          {
            id: "ice",
            kind: "planet",
            appearance: "ice-r026",
            radius: 90,
            height: -85,
            x: -130,
            y: 365,
            vx: 0,
            vy: 0,
            heading: 0,
            omega: 0,
            seed: 117,
          },
        ]
      : [];
  const pose = { x: 0, y: 3000, heading: 0 };
  return {
    options: {
      construction,
      sharedWorld: {
        bodies: () => bodies,
        gates: () => ({ gates: view === "A" ? [gate] : [] }),
        docks: () =>
          view === "C"
            ? {
                revision: "review",
                stationId: station.id,
                plan,
                factionId: "federation",
                pose,
                traffic: { taken: new Set(), closed: new Set() },
                ships: [],
                inside: false,
              }
            : undefined,
      },
      onFrameCamera(camera) {
        camera.target.set(0, -3, view === "C" ? -3000 : -60);
        camera.alpha = Math.PI / 2;
        camera.beta = view === "C" ? 1.33 : 1.44;
        camera.radius = view === "C" ? 3000 : 44;
      },
    },
    state: {
      ...initial,
      seated: true,
      interior: false,
      stations:
        view === "C" ? [{ ...station, ...pose, factionId: "federation" }] : [],
    },
  };
}
