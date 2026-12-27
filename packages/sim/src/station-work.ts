/** Working fixtures in a station revision. The room supplies power and a shop
 * supplies its real staff and stock. A hand machine has its own two slots. */
import type {
  StationFixture,
  StationPlan,
  StationRoom,
  StationPoint,
} from "@sidereal/content/station-plan";
import { DRILL_PANEL } from "@sidereal/content/station-panels";
import { DELIVERY_ROUTES } from "@sidereal/content/shop-economy";
import { supplyBoardSize } from "@sidereal/content/station-supply-board";
import { stationServicesOf } from "@sidereal/content/station-services";
import { STATION_SHOPS, shopOffers } from "@sidereal/content/station-shops";
import { shopNpc } from "@sidereal/content/npcs";
import {
  HAND_MACHINES,
  handMachineName,
  isHandMachine,
  isHandDesign,
  handMachineSize,
  handMark,
  type HandTurns,
} from "./hand-machines";

type WorkKind =
  | "work-counter"
  | "work-shelf"
  | "work-machine"
  | "work-lift"
  | "map-kiosk"
  | "drill-panel"
  | "supply-board";
export interface WorkChoice {
  kind: WorkKind;
  target: string;
  label: string;
  detail: string;
}

export const sectionOf = (plan: StationPlan, room: string) =>
  stationServicesOf(plan.id, plan.revision, plan.baseRevision)?.sections.find(
    (s) => s.rooms.includes(room),
  );
export function workChoices(
  plan: StationPlan,
  room: StationRoom,
): WorkChoice[] {
  const all: WorkChoice[] = [
    {
      kind: "map-kiosk",
      target: "map",
      label: "Map terminal",
      detail: "Station map and directions",
    },
    {
      kind: "drill-panel",
      target: "drill",
      label: "Evacuation drill panel",
      detail: "Staff start or end a practice evacuation",
    },
    {
      kind: "supply-board",
      target: "deliveries",
      label: "Supply board",
      detail: "Next supply ships, cargo and delays",
    },
  ];
  for (const shop of STATION_SHOPS) {
    if (
      shop.planId !== plan.id ||
      shop.service ||
      shop.closed ||
      !("room" in shop.place) ||
      shop.place.room !== room.id
    )
      continue;
    const npc = shopNpc(shop, plan);
    if (npc)
      all.push({
        kind: "work-counter",
        target: shop.id,
        label: "Counter · " + shop.name,
        detail: npc.name + " · shop stock",
      });
    if (shopOffers(shop).length)
      all.push({
        kind: "work-shelf",
        target: shop.id,
        label: "Shop shelf · " + shop.name,
        detail: "Goods from the shop's stock",
      });
  }
  for (const link of plan.links)
    if (
      link.kind === "lift" &&
      link.wing === room.wing &&
      link.stops.some((s) => s.room === room.id && s.deck === room.deck)
    )
      all.push({
        kind: "work-lift",
        target: link.id,
        label: "Lift button · " + link.name,
        detail: "Call the lift to this deck",
      });
  for (const facility of HAND_MACHINES)
    all.push({
      kind: "work-machine",
      target: facility,
      label: handMachineName(facility),
      detail: "Hand feed · input and output slots",
    });
  return all;
}
export function workSize(
  f: StationFixture,
): [number, number, number] | undefined {
  switch (f.kind) {
    case "drill-panel":
      return [DRILL_PANEL.width, 0.3, DRILL_PANEL.foot + DRILL_PANEL.height];
    case "supply-board":
      return supplyBoardSize(Object.keys(DELIVERY_ROUTES).length);
    case "work-counter":
      return [2, 0.8, 0.9];
    case "work-shelf":
      return [2, 0.6, 2.4];
    case "work-lift":
      return [1, 0.6, 2];
    case "work-machine":
      if (isHandMachine(f.connection)) {
        const [w, d] = handMachineSize(f.connection, 0);
        return [w, d, 2];
      }
  }
}
export function machineOf(plan: StationPlan, f: StationFixture) {
  const facility = f.connection;
  if (f.kind !== "work-machine" || !isHandMachine(facility)) return;
  const turns = ((((f.rotationDeg / 90) % 4) + 4) % 4) as HandTurns;
  return handMark(plan.id, f.room, facility, turns, f.at);
}
export function snapWork(plan: StationPlan, f: StationFixture): StationPoint {
  return (
    machineOf(plan, f)?.at ?? [
      Math.round(f.at[0] * 2) / 2,
      Math.round(f.at[1] * 2) / 2,
    ]
  );
}
export function workFault(plan: StationPlan, f: StationFixture) {
  const room = plan.rooms.find((r) => r.id === f.room);
  if (
    !room ||
    room.kind === "void" ||
    room.wing !== f.wing ||
    room.deck !== f.deck
  )
    return "Choose a room on this deck";
  if (!sectionOf(plan, f.room))
    return "No power reaches this room. Choose a room on a switchboard";
  if (f.kind === "drill-panel" || f.kind === "supply-board") {
    const size = workSize(f)!;
    if (!f.size || size.some((v, i) => v !== f.size![i]))
      return "Keep the panel at its built size";
    if (size[2] > plan.deckPitchM * room.storeys)
      return "The ceiling is too low for this panel";
  } else if (f.size) return "A working fixture keeps its own size";
  if (!Number.isInteger(f.rotationDeg / 90))
    return "Turn this in quarter turns";
  if (
    !workChoices(plan, room).some(
      (c) => c.kind === f.kind && c.target === f.connection,
    )
  )
    return "Choose a working shop with stock, a machine, a terminal or a lift that stops in this room";
  if (
    f.kind === "work-counter" &&
    plan.fixtures.some(
      (other) =>
        other.id !== f.id &&
        other.kind === f.kind &&
        other.connection === f.connection,
    )
  )
    return "This shopkeeper already has a counter. Move that one first";
  if (f.kind === "work-machine") {
    if (plan.wings.find((w) => w.id === f.wing)?.angleDeg)
      return "Machines need a wing that is not turned";
    if (
      plan.berths.some(
        (b) =>
          b.hangar === f.room || (b.room === f.room && b.kind !== "collar"),
      )
    )
      return "Ships and crates come into this room";
    const mark = machineOf(plan, f);
    if (
      !mark ||
      !isHandDesign(mark.designId) ||
      mark.at.some((v, i) => v !== f.at[i])
    )
      return "Place this machine on the floor grid";
  }
}
