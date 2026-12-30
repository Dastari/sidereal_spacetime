import { stationVisitFor } from "./station-visit";
import { constructionInstances } from "@sidereal/net/visited-ship";
import {
  createServiceWindow,
  type ServiceRow,
} from "@sidereal/canvas-ui/service-window";
import type { DbConnection } from "@sidereal/net";
import { HOME_SYSTEM } from "@sidereal/content/star-systems";
import { conditionOf } from "@sidereal/sim/combat-damage";
import { shipToWorld } from "@sidereal/sim/eva";
import {
  DOCKING_LIMITS,
  evaluateDockingAlignment,
  worldCollarPose,
} from "@sidereal/sim/eva-docking";
import {
  evaluateShipTetherRange,
  EVA_TETHER_LIMITS,
  EVA_TETHER_MODES,
  isEvaTetherMode,
  type EvaTetherMode,
} from "@sidereal/sim/eva-tether";
import { publishedExteriorModels } from "./eva";
import { createOperationId } from "./operation-id";

const modes: Record<EvaTetherMode, string> = {
  tow: "Tow",
  slack: "Slack",
  reel_in: "Reel in",
};
type Point = { x: number; y: number };
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const metres = (n: number) => n.toFixed(1) + " m";
const shortId = (id: string) => id.slice(0, 8);

function contacts(db: DbConnection["db"]) {
  const [admission] = db.ownWorldAdmission.iter();
  const actor = [...db.ownCharacters.iter()].find(
    (a) =>
      a.id === admission?.characterId &&
      a.connected &&
      a.shipId === admission.shipId,
  );
  if (!actor || !admission?.systemId) return;
  const body = [...db.ownEvaBody.iter()].find(
    (b) => b.characterId === actor.id,
  );
  if (body && body.systemId !== admission.systemId) return;
  const owned = new Map([...db.ownShips.iter()].map((s) => [s.id, s.name]));
  const pilot = [...db.ownAuthoredFlights.iter()].some(
    (f) =>
      f.shipId === actor.shipId &&
      f.active &&
      f.flightAdmitted &&
      f.seatState === "seated",
  );
  const controls = (id: string) =>
    owned.has(id) || (id === actor.shipId && pilot && !body);
  const descriptions = new Map(
    [...db.visibleShipDescriptions.iter()].map((d) => [d.shipId, d]),
  );
  const ships = new Map(
    [...db.visibleShipMotion.iter()]
      .filter((m) => m.systemId === admission.systemId)
      .map((m) => [m.shipId, m]),
  );
  const crew = new Map(
    [...db.visibleEvaBodies.iter()]
      .filter(
        (b) => b.systemId === admission.systemId && b.characterId !== actor.id,
      )
      .map((b) => [b.characterId, b]),
  );
  const displayName = (id: string) =>
    owned.get(id) || descriptions.get(id)?.displayName;
  const nameOf = (id: string) => displayName(id) || "Ship " + shortId(id);
  const seen = new Set<string>(),
    shared = new Set<string>();
  for (const id of ships.keys()) {
    const name = nameOf(id);
    if (seen.has(name)) shared.add(name);
    seen.add(name);
  }
  const shipName = (id: string) => {
    const name = nameOf(id);
    if (!shared.has(name)) return name;
    if (id !== actor.shipId) return name + " · " + shortId(id);
    return name + (owned.has(id) ? " (you)" : " (aboard)");
  };
  const crewName = (id: string) => crew.get(id)?.name || "Crew " + shortId(id);
  const model = (id: string) => {
    const d = descriptions.get(id);
    return (
      d &&
      publishedExteriorModels(d.publishedExteriorAssetId, d.appearanceRevision)
    );
  };
  const docks = new Map(
    [...db.ownShipDockingLinks.iter()]
      .filter((d) => d.systemId === admission.systemId)
      .map((d) => [d.id, d]),
  );
  for (const dock of db.visibleShipDockingLinks.iter()) {
    const prior = docks.get(dock.id);
    if (
      dock.systemId === admission.systemId &&
      (!prior || dock.revision > prior.revision)
    )
      docks.set(dock.id, dock);
  }
  const tethers = [...db.ownEvaTetherLinks.iter()].filter(
    (t) =>
      t.systemId === admission.systemId &&
      (t.sourceCharacterId === actor.id ||
        (t.targetKind === "eva_body" && t.targetId === actor.id)),
  );
  // Public rows inform proximity and guard against a replacement during
  // subscription changes. Participant controls use the own view only.
  let otherTethers = 0;
  let outgoingVisible = false;
  for (const link of db.visibleEvaTetherLinks.iter()) {
    if (link.systemId !== admission.systemId) continue;
    if (link.sourceCharacterId === actor.id) outgoingVisible = true;
    else if (link.targetKind !== "eva_body" || link.targetId !== actor.id)
      otherTethers++;
  }
  return {
    otherTethers,
    outgoingVisible,
    actor,
    body,
    owned,
    controls,
    ships,
    crew,
    shipName,
    displayName,
    crewName,
    model,
    docks,
    tethers,
    admission,
  };
}

type Contacts = NonNullable<ReturnType<typeof contacts>>;
type Notice = Extract<ServiceRow, { kind: "text" }>;
type Heading = Extract<ServiceRow, { kind: "heading" }>;
type Action = Pick<
  Extract<ServiceRow, { kind: "button" }>,
  "id" | "text" | "danger" | "primary" | "icon" | "beside"
> & {
  kind: "action";
  dockingMessage?: string;
  send: (operationId: string) => Promise<unknown>;
};
type Row = Notice | Heading | Action;
const heading = (
  text: string,
  icon: Heading["icon"],
  trailing?: string,
): Heading => ({ kind: "heading", text, icon, trailing });
const note = (text: string, tone: Notice["tone"] = "muted"): Notice => ({
  kind: "text",
  text,
  tone,
});

// The docking link is visible to bystanders. A private request is the only
// source of the other ship's visitor identity before they come aboard.
function boardingRows(c: DbConnection, state: Contacts): Row[] {
  const { actor, body, ships, owned, docks, shipName } = state;
  const shipId = actor.shipId;
  if (body || !owned.has(shipId) || !docks.size) return [];
  const ship = ships.get(shipId);
  const location = [...c.db.ownConstructionLocation.iter()].find(
    (l) => l.instanceId === shipId && l.characterId === actor.id,
  );
  if (!ship || !location) return [];
  const now = ship.serverTick * 50_000n;
  const grants = [...c.db.ownPassengerGrants.iter()].filter(
    (g) => g.expiresMicros > now,
  );
  const requests = [...c.db.ownDockedBoardingRequests.iter()].filter(
    (r) => r.expiresMicros > now,
  );
  const flight = [...c.db.ownAuthoredFlights.iter()].find(
    (f) => f.shipId === shipId && f.active,
  );
  const instance = constructionInstances(c.db).find((i) => i.id === shipId);
  const rows: Row[] = [];
  for (const link of docks.values()) {
    if (link.state !== "docked") continue;
    const partner =
      link.shipAId === shipId
        ? link.shipBId
        : link.shipBId === shipId
          ? link.shipAId
          : undefined;
    if (!partner || !ships.has(partner) || owned.has(partner)) continue;
    const linkId = link.id,
      contact = shipName(partner);
    const linked = requests.filter((r) => r.linkId === linkId);
    const cancel = (
      requestId: string,
      expectedRevision: bigint,
      text: string,
    ): Action => ({
      kind: "action",
      id: `cancel-board:${requestId}:${expectedRevision}`,
      text,
      danger: true,
      beside: true,
      send: (operationId) =>
        c.reducers.cancelDockedBoardingRequest({
          requestId,
          expectedRevision,
          operationId,
        }),
    });
    for (const incoming of linked) {
      const {
        requesterCharacterId: granteeId,
        requesterName,
        revision: expectedRevision,
        id: requestId,
      } = incoming;
      if (
        !incoming.isIncoming ||
        incoming.sourceShipId !== partner ||
        incoming.targetShipId !== shipId ||
        granteeId === actor.id ||
        grants.some(
          (g) =>
            g.issuedByYou && g.shipId === shipId && g.granteeId === granteeId,
        )
      )
        continue;
      rows.push(
        note(
          `${requesterName} · ${shortId(granteeId)} from ${contact} requests boarding.`,
          "normal",
        ),
      );
      if (flight && instance) {
        const expectedInstanceRevision = instance.revision,
          expectedFlightRevision = flight.revision;
        rows.push({
          kind: "action",
          id: `admit:${requestId}:${expectedRevision}:${expectedInstanceRevision}:${expectedFlightRevision}`,
          text: `Grant 10 min pass · ${requesterName}`,
          primary: true,
          beside: true,
          send: (operationId) =>
            c.reducers.acceptDockedBoardingRequest({
              requestId,
              expectedRevision,
              expectedInstanceRevision,
              expectedFlightRevision,
              durationSeconds: 600,
              operationId,
            }),
        });
      } else rows.push(note("Waiting for active flight data."));
      rows.push(
        cancel(requestId, expectedRevision, `Decline · ${requesterName}`),
      );
    }
    if (
      grants.some(
        (g) =>
          !g.issuedByYou && g.shipId === partner && g.granteeId === actor.id,
      )
    )
      continue;
    const sent = linked.find(
      (r) =>
        !r.isIncoming &&
        r.requesterCharacterId === actor.id &&
        r.sourceShipId === shipId &&
        r.targetShipId === partner,
    );
    if (sent)
      rows.push(
        note(`Waiting for ${contact} to approve boarding.`),
        cancel(sent.id, sent.revision, `Withdraw request · ${contact}`),
      );
    else
      rows.push(
        note("The owner of the ship sees your name and has 5 min to answer."),
        {
          kind: "action",
          id: `board:${linkId}:${link.revision}:${partner}:${location.visitId}`,
          text: `Request boarding · ${contact}`,
          icon: "door-open",
          send: (operationId) =>
            c.reducers.requestDockedBoarding({
              linkId,
              targetShipId: partner,
              operationId,
            }),
        },
      );
  }
  if (rows.length) rows.unshift(heading("Boarding", "door-open"));
  return rows;
}

function passengerRows(c: DbConnection, state: Contacts): Row[] {
  const { actor, body, crew, ships, owned, shipName } = state;
  const rows: Row[] = [];
  const shipId = actor.shipId;
  const ship = ships.get(shipId);
  const visit = [...c.db.ownPassengerVisit.iter()].find(
    (v) => v.characterId === actor.id && v.shipId === shipId,
  );
  if (visit && !body) {
    const { visitId: expectedVisitId, revision: expectedRevision } = visit;
    rows.push({
      kind: "action",
      id: `return:${expectedVisitId}:${expectedRevision}`,
      text: "Return to home ship",
      icon: "home",
      send: (operationId) =>
        c.reducers.returnShipPassenger({
          expectedVisitId,
          expectedRevision,
          operationId,
        }),
    });
    if (visit.recoveryReason) rows.push(note(visit.recoveryReason, "warning"));
  }
  // Only display the owner's own invitations or those issued to this character.
  // A coupled ship never grants passenger access by itself.
  const invited = new Set<string>();
  for (const grant of c.db.ownPassengerGrants.iter()) {
    if (!grant.issuedByYou) {
      if (
        grant.granteeId === actor.id &&
        ships.has(grant.shipId) &&
        grant.expiresMicros >
          (body?.serverTick ?? ships.get(grant.shipId)!.serverTick) * 50_000n
      )
        rows.push(note("Boarding pass · " + shipName(grant.shipId), "normal"));
      continue;
    }
    if (grant.shipId !== shipId || !owned.has(shipId)) continue;
    const { id: grantId, revision: expectedRevision, granteeId } = grant;
    invited.add(granteeId);
    const name =
      crew.get(granteeId)?.name ??
      [...c.db.currentInteriorCrew.iter()].find(
        (row) => row.shipId === shipId && row.characterId === granteeId,
      )?.name;
    rows.push({
      kind: "action",
      id: `revoke:${grantId}:${expectedRevision}`,
      text: `Revoke pass · ${shortId(granteeId)} · ${name || "Crew"}`,
      danger: true,
      send: (operationId) =>
        c.reducers.revokeShipPassenger({
          grantId,
          expectedRevision,
          operationId,
        }),
    });
  }
  if (owned.has(shipId) && ship && crew.size) {
    const flight = [...c.db.ownAuthoredFlights.iter()].find(
      (f) => f.shipId === shipId && f.active,
    );
    // Interior data disappears in EVA. The owner power view still carries the
    // instance revision. The grant reducer checks both revisions again.
    const expectedInstanceRevision =
      constructionInstances(c.db).find((i) => i.id === shipId)?.revision ??
      (body
        ? [...c.db.ownShipPower.iter()].find((p) => p.shipId === shipId)
            ?.instanceRevision
        : undefined);
    if (flight && expectedInstanceRevision !== undefined) {
      const expectedFlightRevision = flight.revision;
      const model = state.model(shipId)?.eva;
      for (const [granteeId, suit] of crew) {
        if (
          invited.has(granteeId) ||
          !evaluateShipTetherRange(
            ship,
            [suit.x, suit.y],
            model,
            EVA_TETHER_LIMITS.maxLengthM,
          ).inRange
        )
          continue;
        rows.push({
          kind: "action",
          id: `pass:${shipId}:${granteeId}:${expectedInstanceRevision}:${expectedFlightRevision}`,
          text: `10 min pass · ${shortId(granteeId)} · ${suit.name}`,
          send: (operationId) =>
            c.reducers.grantShipPassenger({
              shipId,
              granteeId,
              expectedInstanceRevision,
              expectedFlightRevision,
              durationSeconds: 600,
              operationId,
            }),
        });
      }
    }
  }
  if (rows.length) rows.unshift(heading("Passenger access", "users"));
  return rows;
}

function rescueRows(
  c: DbConnection,
  state: Contacts,
  link: Contacts["tethers"][number],
): Row[] {
  const { actor, body, crew, ships, model, docks, owned, crewName, shipName } =
    state;
  const target = crew.get(link.targetId);
  const range = EVA_TETHER_LIMITS.rescueBoardRangeM;
  if (!body || !target) return [note("Waiting for crew position…")];
  const eligible = new Set(owned.keys());
  const passes = [...c.db.ownPassengerGrants.iter()];
  for (const grant of passes)
    if (
      !grant.issuedByYou &&
      grant.granteeId === actor.id &&
      grant.expiresMicros > body.serverTick * 50_000n
    )
      eligible.add(grant.shipId);
  for (const d of docks.values()) {
    if (d.state !== "docked") continue;
    if (d.shipAId === actor.shipId) eligible.add(d.shipBId);
    if (d.shipBId === actor.shipId) eligible.add(d.shipAId);
  }
  const open = new Set(
    [...c.db.visibleShipLogic.iter()]
      .filter((r) => r.kind === "door" && r.open)
      .map((r) => r.shipId + "/" + r.deviceId),
  );
  if (
    [...c.db.visibleAbilityCues.iter()].some(
      (cue) =>
        cue.ability === "bring-aboard" &&
        cue.characterId === actor.id &&
        cue.target === link.targetId,
    )
  )
    return [note(`Waiting for ${crewName(link.targetId)} to say yes`)];
  const rows: Row[] = [];
  for (const shipId of eligible) {
    const ship = ships.get(shipId);
    const prefab = ship && model(shipId);
    if (!ship || !prefab?.logic) continue;
    for (const door of prefab.logic.doors) {
      if (!door.exterior || !open.has(shipId + "/" + door.deviceId)) continue;
      const entry = prefab.eva.entries.find((e) => e.id === door.doorId);
      if (!entry) continue;
      const [x, y] = shipToWorld(ship, entry.outside);
      if (
        Math.max(distance({ x, y }, body), distance({ x, y }, target)) > range
      )
        continue;
      if (
        owned.has(shipId) &&
        !passes.some(
          (g) =>
            g.shipId === shipId &&
            g.issuedByYou &&
            g.granteeId === link.targetId &&
            g.expiresMicros > body.serverTick * 50_000n,
        )
      ) {
        rows.push(
          note(
            `A passenger pass is required to bring ${crewName(link.targetId)} aboard ${shipName(shipId)}.`,
          ),
        );
        break;
      }
      rows.push({
        kind: "action",
        id: `rescue:${link.id}:${link.revision}:${link.targetId}:${shipId}`,
        text: `Bring ${crewName(link.targetId)} aboard ${shipName(shipId)}`,
        primary: true,
        send: (operationId) =>
          c.reducers.boardTetheredRescue({
            targetCharacterId: link.targetId,
            shipId,
            operationId,
          }),
      });
      break;
    }
  }
  return rows.length
    ? rows
    : [
        note(
          `To rescue, bring both suits within ${range} m of the same open hatch on a ship you can enter.`,
        ),
      ];
}

function tetherRows(c: DbConnection, state: Contacts): Row[] {
  const { actor, body, crew, ships, tethers, crewName, shipName } = state;
  if (!body)
    return [
      heading("EVA tether", "link"),
      note(
        "Outside you can tie yourself to a hull, or bring in another spacewalker.",
      ),
    ];
  const rows: Row[] = [heading("EVA tether", "link")];
  for (const link of tethers) {
    const outgoing = link.sourceCharacterId === actor.id;
    const target =
      link.targetKind === "ship_anchor"
        ? shipName(link.targetId)
        : crewName(link.targetId);
    const who = outgoing
      ? "To " + target
      : "From " + crewName(link.sourceCharacterId);
    const label = isEvaTetherMode(link.mode) ? modes[link.mode] : link.mode;
    const expectedRevision = link.revision;
    const key = `${link.id}:${link.targetKind}:${link.targetId}:${expectedRevision}`;
    rows.push(
      note(`${who} · ${label} · ${metres(link.maxLengthM)} limit`, "normal"),
    );
    if (outgoing) {
      if (link.targetKind === "eva_body")
        rows.push(...rescueRows(c, state, link));
      for (const mode of EVA_TETHER_MODES)
        if (mode !== link.mode)
          rows.push({
            kind: "action",
            id: `mode:${key}:${mode}`,
            text: modes[mode],
            beside: true,
            send: (operationId) =>
              c.reducers.setEvaTetherMode({
                mode,
                expectedRevision,
                operationId,
              }),
          });
    }
    rows.push({
      kind: "action",
      id: "detach:" + key,
      text:
        "Detach from " + (outgoing ? target : crewName(link.sourceCharacterId)),
      danger: true,
      send: (operationId) =>
        c.reducers.detachEvaTether({
          linkId: link.id,
          expectedRevision,
          operationId,
        }),
    });
  }
  // Attaching again would implicitly replace the outgoing tether.
  if (tethers.some((t) => t.sourceCharacterId === actor.id)) return rows;
  if (state.outgoingVisible)
    return [...rows, note("Waiting for tether status…")];
  const before = rows.length;
  const attach = (
    targetKind: "eva_body" | "ship_anchor",
    targetId: string,
    name: string,
    range: number,
  ) => {
    if (!(range <= EVA_TETHER_LIMITS.maxLengthM)) return;
    const maxLengthM = Math.max(
      EVA_TETHER_LIMITS.defaultLengthM,
      Math.ceil(range),
    );
    rows.push({
      kind: "action",
      id: `attach:${targetKind}:${targetId}`,
      text: `${targetKind === "eva_body" ? "Tether" : "Anchor to"} ${name} · ${metres(range)}`,
      send: (operationId) =>
        c.reducers.attachEvaTether({
          targetKind,
          targetId,
          maxLengthM,
          mode: "tow",
          operationId,
        }),
    });
  };
  for (const [id, b] of crew)
    attach(
      "eva_body",
      id,
      crewName(id) + (b.dead ? " · Incapacitated" : ""),
      distance(body, b),
    );
  for (const [id, ship] of ships) {
    const range = evaluateShipTetherRange(
      ship,
      [body.x, body.y],
      state.model(id)?.eva,
      EVA_TETHER_LIMITS.maxLengthM,
    );
    if (range.inRange) attach("ship_anchor", id, shipName(id), range.distanceM);
  }
  if (rows.length === before)
    rows.push(
      note(`No crew or hull anchors within ${EVA_TETHER_LIMITS.maxLengthM} m.`),
    );
  return rows;
}

function dockingRows(c: DbConnection, state: Contacts): Row[] {
  const { actor, ships, controls, model, docks, shipName } = state;
  const rows: Row[] = [heading("Docking collars", "dock")];
  const occupied = new Set<string>();
  let nearby = 0;
  for (const d of docks.values()) {
    const { shipAId, shipBId, entryAId, entryBId } = d;
    occupied.add(shipAId + "/" + entryAId);
    occupied.add(shipBId + "/" + entryBId);
    const canAccept = controls(shipBId);
    const canRelease = canAccept || controls(shipAId);
    if (!canRelease && actor.shipId !== shipAId && actor.shipId !== shipBId) {
      nearby++;
      continue;
    }
    const pending = d.state === "requested";
    const intent = { linkId: d.id, expectedRevision: d.revision };
    const key = d.id + ":" + d.revision;
    rows.push(note(`${shipName(shipAId)} → ${shipName(shipBId)}`, "normal"));
    if (pending) {
      if (canAccept) {
        const a = ships.get(shipAId),
          b = ships.get(shipBId);
        const entryA = model(shipAId)?.eva.entries.find(
          (e) => e.id === entryAId,
        );
        const entryB = model(shipBId)?.eva.entries.find(
          (e) => e.id === entryBId,
        );
        const check =
          a &&
          b &&
          entryA &&
          entryB &&
          evaluateDockingAlignment(a, entryA, b, entryB);
        if (check?.ok)
          rows.push({
            kind: "action",
            id: "accept:" + key,
            text: "Accept docking",
            dockingMessage: `${state.displayName(shipAId) || "Ship"}, docking accepted.`,
            primary: true,
            beside: true,
            send: (operationId) =>
              c.reducers.acceptShipDock({ ...intent, operationId }),
          });
        else
          rows.push(
            note(
              check?.reason ?? "Fly closer until both collars meet.",
              "warning",
            ),
          );
      } else rows.push(note("The other ship has not answered yet."));
    } else {
      rows.push(
        note(
          d.sealPressurized
            ? "Docked, with air between the ships. To walk over, open both outer doors. The owner must let you aboard."
            : "Docked · No air between the ships yet",
          d.sealPressurized ? "muted" : "warning",
        ),
      );
    }
    if (canRelease)
      rows.push({
        kind: "action",
        id: "release:" + key,
        text: pending
          ? canAccept
            ? "Decline docking"
            : "Cancel request"
          : "Undock",
        dockingMessage: pending
          ? canAccept
            ? `${state.displayName(shipAId) || "Ship"}, docking declined.`
            : `${state.displayName(shipBId) || "Ship"}, cancelling the docking request.`
          : undefined,
        icon: pending ? undefined : "undock",
        danger: true,
        beside: true,
        send: (operationId) =>
          c.reducers.undockShip({ ...intent, operationId }),
      });
  }
  const shipId = actor.shipId;
  const local = ships.get(shipId);
  const entries =
    model(shipId)?.eva.entries.filter(
      (e) => e.airlock && !occupied.has(shipId + "/" + e.id),
    ) ?? [];
  let hint: { distance: number; text: string } | undefined;
  const before = rows.length;
  if (local && controls(shipId) && entries.length) {
    for (const [targetShipId, target] of ships) {
      if (shipId === targetShipId) continue;
      for (const partner of model(targetShipId)?.eva.entries ?? []) {
        if (!partner.airlock || occupied.has(targetShipId + "/" + partner.id))
          continue;
        for (const entry of entries) {
          const check = evaluateDockingAlignment(local, entry, target, partner);
          const name = shipName(targetShipId);
          if (!check.ok) {
            const gap = distance(
              worldCollarPose(local, entry),
              worldCollarPose(target, partner),
            );
            if (!hint || gap < hint.distance)
              hint = { distance: gap, text: name + " · " + check.reason };
            continue;
          }
          const entryId = entry.id,
            targetEntryId = partner.id;
          rows.push({
            kind: "action",
            id: `dock:${shipId}:${entryId}:${targetShipId}:${targetEntryId}`,
            text: `Request docking · ${name} · ${metres(check.distanceM)}`,
            dockingMessage: `${state.displayName(targetShipId) || "Ship"}, requesting docking.`,
            icon: "dock",
            primary: true,
            send: (operationId) =>
              c.reducers.requestShipDock({
                shipId,
                entryId,
                targetShipId,
                targetEntryId,
                operationId,
              }),
          });
        }
      }
    }
    if (before === rows.length)
      rows.push(
        note(
          hint?.text ??
            `Align with a free, facing collar within ${DOCKING_LIMITS.maxCollarDistanceM} m.`,
        ),
      );
  } else if (rows.length === 1)
    rows.push(
      note(
        controls(shipId)
          ? "No available airlock collars."
          : "Ship owner or active pilot required.",
      ),
    );
  if (nearby) rows.push(note(`Other docked pairs in view · ${nearby}`));
  return rows;
}

/** Drone Foreman: lend the repair drones of the own ship to one that is docked with it. */
function droneRows(c: DbConnection, state: Contacts): Row[] {
  const { actor, body, owned, docks, shipName } = state,
    { shipId } = actor,
    here = (row: { shipId: string }) => row.shipId === shipId;
  if (
    body ||
    !owned.has(shipId) ||
    ![...c.db.ownTalents.iter()].some((r) => r.node === "drone-foreman") ||
    ![...c.db.ownRepairBays.iter()].some(here)
  )
    return [];
  const lent = [...c.db.visibleSkillPacts.iter()].find(
      (pact) => pact.kind === "drone-foreman" && here(pact),
    ),
    asked = [...c.db.visibleAbilityCues.iter()].some(
      (cue) => cue.ability === "drone-foreman" && cue.characterId === actor.id,
    );
  const back: Action = {
    kind: "action",
    id: "drones:back",
    text: "Call back your repair drones",
    icon: "wrench",
    send: () => c.reducers.sendRepairDrones({ shipId: "" }),
  };
  if (lent)
    return [
      heading("Repair drones", "wrench"),
      note(
        `They work on ${shipName(lent.otherShipId)} first, with the patch kits of your ship.`,
        "normal",
      ),
      back,
    ];
  const partners = [...docks.values()].flatMap((link) =>
    link.state !== "docked"
      ? []
      : link.shipAId === shipId
        ? [link.shipBId]
        : link.shipBId === shipId
          ? [link.shipAId]
          : [],
  );
  if (!partners.length) return [];
  return [
    heading("Repair drones", "wrench"),
    ...(asked
      ? [note("Waiting until the other owner says yes."), back]
      : partners.map((partner): Action => ({
          kind: "action",
          id: "drones:" + partner,
          text: `Send your repair drones to ${shipName(partner)}`,
          icon: "wrench",
          send: () => c.reducers.sendRepairDrones({ shipId: partner }),
        }))),
  ];
}

/** The way home for a ship that cannot fly: only the owner aboard has it. */
function towRows(c: DbConnection, state: Contacts): Row[] {
  const { actor, admission, body, owned, ships } = state,
    ship = ships.get(actor.shipId);
  if (body || !ship || !owned.has(actor.shipId)) return [];
  const tow = c.db.visibleShipTows.shipId.find(actor.shipId);
  const home = c.db.ownBackground?.iter().next().value;
  if (!tow)
    return [
      heading("Tow", "home"),
      ...(home?.returnPort
        ? [
            note(
              "Return via " +
                home.returnPort +
                " · follow the pad lights. A tow prefers this port if safe and in reach. Freight goes to the nearest berth." +
                (home.watchCheck
                  ? " Calling accepts a free Watch check at a guarded port."
                  : ""),
            ),
          ]
        : []),
      note(
        "For a ship that cannot fly any more or has lost its air. A tow brings everybody aboard to a free berth. It is free and takes 3 minutes. Others can see that you wait, and it leaves if the ship is hit or fires.",
      ),
      {
        kind: "action",
        id: "tow:call",
        text: "Call a tow",
        icon: "home",
        send: () => c.reducers.callShipTow({ call: true }),
      },
    ];
  const left = Math.max(
    0,
    Math.ceil(Number(tow.endsMicros - ship.serverTick * 50_000n) / 1e6),
  );
  return [
    heading("Tow", "home"),
    note(
      left
        ? `The tow is here in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}. Stay aboard.`
        : "The tow is here. It waits until everybody is aboard, the ship is undocked and a berth is free.",
      "normal",
    ),
    {
      kind: "action",
      id: "tow:stop",
      text: "Send the tow away",
      danger: true,
      send: () => c.reducers.callShipTow({ call: false }),
    },
  ];
}

function readLinks(c: DbConnection) {
  if (c.isActive) {
    const actor = [...c.db.ownCharacters.iter()].find((row) => row.connected);
    if (stationVisitFor(actor, c.db.ownStationVisit.iter()))
      return {
        rows: [note("Board a ship to use docking and rescue controls.")],
      };
  }
  const state = c.isActive && contacts(c.db);
  if (!state) return { rows: [] };
  const { actor, admission, body, otherTethers } = state;
  if (
    [...c.db.ownCharacterVitals.iter()].some(
      (v) => v.characterId === actor.id && conditionOf(v.state) === "dead",
    )
  )
    return {
      rows: [note("Controls unavailable while incapacitated.", "warning")],
    };
  const tether = tetherRows(c, state),
    docking = dockingRows(c, state);
  const rows = body ? [...tether, ...docking] : [...docking, ...tether];
  rows.push(
    ...droneRows(c, state),
    ...boardingRows(c, state),
    ...passengerRows(c, state),
  );
  // At home it is the last thing offered: most ships there just fly to a berth.
  const tow = towRows(c, state);
  if (
    state.admission.systemId === HOME_SYSTEM &&
    !c.db.visibleShipTows.shipId.find(state.actor.shipId)
  )
    rows.push(...tow);
  else rows.unshift(...tow);
  if (otherTethers) rows.push(note(`Other tethers in view · ${otherTethers}`));
  return {
    rows,
    context: `${actor.id}:${actor.shipId}:${admission.systemId}:${admission.revision}:${body?.visitId ?? "aboard"}`,
  };
}

export function openEvaLinksService(
  c: DbConnection,
  close: () => void,
  invalidate: () => void,
  sent?: (body: string) => void,
) {
  let disposed = false;
  let pending = "";
  let message:
    { text: string; tone: "neutral" | "warning" | "danger" } | undefined;
  let messageContext: string | undefined;
  async function send(context: string | undefined, id: string) {
    if (disposed || pending || !c.isActive) return;
    // A displayed callback can outlive a ship visit, an open hatch or a link revision.
    // Rebuild offers and match the original intent, never the current row index.
    const current = readLinks(c);
    messageContext = current.context;
    const action = current.rows.find(
      (row) => row.kind === "action" && row.id === id,
    );
    if (!context || context !== current.context || action?.kind !== "action") {
      message = {
        text: "Link or position changed. Check the readings and try again.",
        tone: "warning",
      };
      display.scroll?.(-Infinity);
      invalidate();
      return;
    }
    pending = id;
    message = { text: "Waiting for confirmation…", tone: "neutral" };
    invalidate();
    try {
      if (action.dockingMessage) sent?.(action.dockingMessage);
      await action.send(createOperationId());
      // Once accepted, the live link rows supply the current status. A saved
      // confirmation can contradict a subsequent reply from the other crew.
      message = undefined;
    } catch (error) {
      message = {
        text:
          error instanceof Error
            ? error.message
            : String(error || "Link command failed."),
        tone: "danger",
      };
    } finally {
      pending = "";
      if (!disposed) {
        display.scroll?.(-Infinity);
        invalidate();
      }
    }
  }
  const display = createServiceWindow(() => {
    const current = readLinks(c);
    const rows: ServiceRow[] = current.rows.map((row) => {
      if (row.kind !== "action") return row;
      const { send: _, ...button } = row;
      return {
        ...button,
        kind: "button",
        disabled: !!pending,
        pending: row.id === pending,
        run: () => send(current.context, row.id),
      };
    });
    if (!rows.length)
      rows.push({
        kind: "loading",
        text: "Waiting for ship and crew telemetry…",
      });
    if (message && current.context && messageContext === current.context)
      rows.unshift({
        kind: "callout",
        id: "links-message",
        title: message.text,
        tone: message.tone,
      });
    return {
      title: "Docking & rescue",
      icon: "dock",
      rows,
      pending: !!pending && c.isActive,
    };
  }, close);
  return {
    display,
    dispose() {
      disposed = true;
    },
  };
}
