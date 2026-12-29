import {
  createServiceWindow,
  type ServiceRow,
} from "@sidereal/canvas-ui/service-window";
import { nameText } from "@sidereal/canvas-ui/kit";
import {
  SHIP_RIGHT,
  SHIP_ROLES,
  type ShipRight,
} from "@sidereal/sim/passenger-admission";
import type { DbConnection } from "@sidereal/net";
import { createOperationId } from "./operation-id";
import { playerWords } from "./error-note";

const labels: Record<ShipRight, string> = {
  board: "Come aboard",
  cargo: "Use cargo",
  machines: "Machines and repairs",
  guns: "Fire guns",
  fly: "Fly, dock and jump",
  mine: "Mine",
  sell: "Sell ship cargo",
};
export const roleOf = (rights: number) =>
  Object.entries(SHIP_ROLES).find(([, mask]) => mask === rights)?.[0] ??
  "Custom";
const summary = (rights: number) =>
  (Object.keys(labels) as ShipRight[])
    .filter((key) => rights & SHIP_RIGHT[key])
    .map((key) => labels[key])
    .join(" · ");
type Person = { id: string; name: string };
type Pass =
  ReturnType<DbConnection["db"]["ownPassengerGrants"]["iter"]> extends Iterable<
    infer T
  >
    ? T
    : never;
type Choice = Person & {
  shipId: string;
  rights: number;
  oneVisit: boolean;
  endWithOwner: boolean;
  pass?: Pass;
};

/** Friends are bookmarks on this device. Only the server's current grant
 * makes an action possible, including after a change of character. */
function friends(id: string) {
  const key = "sidereal.crew.friends." + id;
  const people = new Map<string, string>();
  try {
    for (const [id, name] of JSON.parse(localStorage.getItem(key) ?? "[]"))
      if (typeof id === "string" && typeof name === "string")
        people.set(id, name);
  } catch {
    /* No storage in a private window. */
  }
  return {
    people,
    toggle(p: Person) {
      if (!people.delete(p.id)) people.set(p.id, p.name);
      try {
        localStorage.setItem(key, JSON.stringify([...people]));
      } catch {
        /* Session only. */
      }
    },
  };
}

/** A guest just walked off a docked ship. Keep the shuttle to their own ship
 * available without warning them that the ship they arrived on is missing. */
export function hasCrewBerth(
  db: DbConnection["db"],
  stationId: string,
  id: string,
) {
  const trips = new Set(
    [...db.ownPassengerGrants.iter()]
      .filter((g) => g.granteeId === id && g.accepted && g.rights)
      .map((g) => g.shipId),
  );
  return (
    trips.size > 0 &&
    [...db.visibleStationBerths.iter()].some(
      (b) =>
        b.stationId === stationId &&
        b.state === "docked" &&
        trips.has(b.shipId),
    )
  );
}

export function openShipRights(
  c: DbConnection,
  close: () => void,
  invalidate: () => void,
  chatLine?: string,
) {
  const db = c.db,
    me = [...db.ownCharacters.iter()].find((a) => a.connected)?.id ?? "";
  const pins = friends(me);
  let shipId = "",
    choice: Choice | undefined,
    disposed = false,
    pending = false,
    error = "";
  const refresh = () => {
    display.scroll?.(-Infinity);
    invalidate();
  };
  const edit = (p: Person, pass?: Pass) => {
    choice = {
      ...p,
      pass,
      shipId: pass?.shipId ?? shipId,
      rights: pass?.rights || SHIP_ROLES.Guest,
      oneVisit: pass?.rights ? pass.oneVisit : true,
      endWithOwner: !!pass?.endWithOwner,
    };
  };
  async function send(run: () => Promise<unknown>) {
    if (
      disposed ||
      pending ||
      !c.isActive ||
      ![...db.ownCharacters.iter()].some((a) => a.connected && a.id === me)
    )
      return;
    pending = true;
    error = "";
    invalidate();
    try {
      await run();
      choice = undefined;
    } catch (e) {
      error = playerWords(e instanceof Error ? e.message : String(e));
    } finally {
      pending = false;
      if (!disposed) refresh();
    }
  }
  const display = createServiceWindow(() => {
    const rows: ServiceRow[] = [];
    const button = (
      id: string,
      text: string,
      run: () => void,
      props: { beside?: boolean; danger?: boolean; primary?: boolean } = {},
    ) =>
      rows.push({
        kind: "button",
        id: "rights-" + id,
        text,
        run,
        disabled: pending,
        ...props,
      });
    const heading = (text: string, trailing?: string) =>
      rows.push({ kind: "heading", text, trailing });
    const note = (text: string) => rows.push({ kind: "text", text });
    const watch = (g: Pass) => {
      if (g.pilotName) note("Helm · " + nameText(g.pilotName));
      if (g.gunnerNames.length)
        note("Guns · " + g.gunnerNames.map((n) => nameText(n)).join(", "));
    };
    const actor = [...db.ownCharacters.iter()].find(
      (a) => a.connected && a.id === me,
    );
    const passes = [...db.ownPassengerGrants.iter()];
    const ships = [...db.ownShips.iter()].filter((s) =>
      [...db.ownAuthoredFlights.iter()].some(
        (f) => f.shipId === s.id && f.active,
      ),
    );
    shipId =
      shipId ||
      ships.find((s) => s.id === actor?.shipId)?.id ||
      ships[0]?.id ||
      "";
    const ship = ships.find((s) => s.id === shipId);
    const selected =
      chatLine && [...db.ownChat.iter()].find((l) => l.id === chatLine);
    if (selected && ship) {
      edit({ id: "chat:" + selected.id, name: selected.name });
      chatLine = undefined;
    }
    if (error)
      rows.push({
        kind: "callout",
        id: "rights-error",
        title: error,
        tone: "danger",
      });
    if (!actor) note("Waiting for your character…");
    else if (choice) {
      const p = choice,
        g = p.pass;
      const back = () => {
        choice = undefined;
        error = "";
        refresh();
      };
      button("back", "Back to people", back);
      heading(nameText(p.name));
      note(
        nameText(
          ships.find((s) => s.id === p.shipId)?.name ?? g?.shipName ?? "",
        ) +
          " · " +
          roleOf(p.rights),
      );
      if (g)
        button(
          "revoke",
          "Take back all rights",
          () =>
            void send(() =>
              c.reducers.revokeShipPassenger({
                grantId: g.id,
                expectedRevision: g.revision,
                operationId: createOperationId(),
              }),
            ),
          { danger: true },
        );
      if (g?.duty === "Helm")
        button(
          "take-helm",
          "Take helm back",
          () =>
            void send(() =>
              c.reducers.setShipRights({
                shipId: g.shipId,
                granteeId: g.granteeId,
                grantId: g.id,
                expectedRevision: g.revision,
                oneVisit: g.oneVisit,
                endWithOwner: g.endWithOwner,
                rights: g.rights & ~SHIP_RIGHT.fly,
                operationId: createOperationId(),
              }),
            ),
        );
      for (const [role, mask] of Object.entries(SHIP_ROLES))
        button(
          role,
          role,
          () => {
            p.rights = mask;
            invalidate();
          },
          { beside: role !== "Second in command", primary: mask === p.rights },
        );
      rows.push({
        kind: "switch",
        id: "rights-keep",
        label: "Until taken back",
        description: p.oneVisit
          ? "This trip · Includes spacewalks and station stops."
          : "They can return after leaving.",
        on: !p.oneVisit,
        disabled: pending,
        change: (on) => {
          p.oneVisit = !on;
          invalidate();
        },
      });
      button(
        "save",
        g ? "Save rights" : "Send invitation",
        () =>
          void send(() =>
            c.reducers.setShipRights({
              shipId: p.shipId,
              granteeId: p.id,
              grantId: g?.id ?? "",
              expectedRevision: g?.revision ?? 0n,
              oneVisit: p.oneVisit,
              endWithOwner: p.oneVisit && p.endWithOwner,
              rights: p.rights,
              operationId: createOperationId(),
            }),
          ),
        { primary: true },
      );
      heading("Includes boarding");
      for (const key of Object.keys(labels) as ShipRight[]) {
        if (key === "board") continue;
        const bit = SHIP_RIGHT[key];
        rows.push({
          kind: "switch",
          id: "rights-" + key,
          label: labels[key],
          description: key === "sell" ? "They keep the money" : undefined,
          on: !!(p.rights & bit),
          disabled: pending,
          change: (on) => {
            p.rights = on ? p.rights | bit : p.rights & ~bit;
            invalidate();
          },
        });
      }

      if (p.oneVisit)
        rows.push({
          kind: "switch",
          id: "rights-end-with-owner",
          label: "End when I sign out",
          description: p.endWithOwner
            ? "A brief outage keeps the trip open."
            : "They can finish the trip without you.",
          on: p.endWithOwner,
          disabled: pending,
          change: (on) => {
            p.endWithOwner = on;
            invalidate();
          },
        });
      if (!p.id.startsWith("chat:"))
        button(
          "friend",
          pins.people.has(p.id) ? "Remove from friends" : "Add to friends",
          () => {
            pins.toggle(p);
            invalidate();
          },
        );
    } else {
      const visit = [...db.ownPassengerVisit.iter()].find(
        (v) => v.characterId === me,
      );
      if (visit)
        button(
          "leave",
          "Return to my ship",
          () =>
            void send(() =>
              c.reducers.returnShipPassenger({
                expectedVisitId: visit.visitId,
                expectedRevision: visit.revision,
                operationId: createOperationId(),
              }),
            ),
        );
      for (const g of passes.filter(
        (g) => !g.issuedByYou && g.granteeId === me && g.rights,
      )) {
        heading(nameText(g.shipName));
        note(roleOf(g.rights));
        note(summary(g.rights));
        note(
          g.endWithOwner
            ? "This trip or until the owner signs out"
            : g.oneVisit
              ? "This trip"
              : "Until taken back",
        );
        if (g.id === visit?.grantId) {
          watch(g);
          if (g.rights & (SHIP_RIGHT.guns | SHIP_RIGHT.mine))
            note("Sit in a spare seat to operate from there.");
        } else if (g.accepted && g.oneVisit) {
          note("Come back aboard through the airlock.");
        } else if (!visit) {
          button(
            "accept-" + g.id,
            "Accept and board",
            () =>
              void send(async () => {
                const place = [...db.ownConstructionLocation.iter()].find(
                  (p) => p.characterId === me,
                );
                const admission = [...db.ownWorldAdmission.iter()].find(
                  (a) => a.characterId === me,
                );
                if (!place || !admission)
                  throw Error("Stand on your own ship to board.");
                await c.reducers.boardShipPassenger({
                  grantId: g.id,
                  expectedGrantRevision: g.revision,
                  expectedVisitId: place.visitId,
                  expectedLocationRevision: place.revision,
                  expectedAdmissionRevision: admission.revision,
                  operationId: createOperationId(),
                });
              }),
            { primary: true },
          );
          note("Stand on your ship. Stop both ships within 50 m.");
        }
      }
      const issued = passes.filter((g) => g.issuedByYou && g.shipId === shipId);
      if (ships.length > 1)
        for (const s of ships)
          button(
            s.id,
            nameText(s.name),
            () => {
              shipId = s.id;
              refresh();
            },
            { beside: true, primary: s.id === shipId },
          );
      if (ship) heading(nameText(ship.name), "Your ship");
      if (issued.length) watch(issued[0]!);
      for (const g of passes.filter((g) => g.issuedByYou)) {
        rows.push({
          kind: "choice",
          id: "rights-edit-" + g.id,
          text: nameText(g.person),
          badge: g.duty || "Away",
          detail:
            nameText(g.shipName) +
            " · " +
            (g.rights ? roleOf(g.rights) : "Timed pass"),
          disabled: pending,
          run: () => {
            edit({ id: g.granteeId, name: g.person }, g);
            refresh();
          },
        });
      }
      if (ship) {
        const known = new Set([me, ...issued.map((p) => p.granteeId)]);
        const group = (label: string, people: Person[]) => {
          let first = true;
          for (const p of people) {
            if (known.has(p.id)) continue;
            known.add(p.id);
            if (first) heading(label);
            first = false;
            button(p.id, nameText(p.name), () => {
              edit(p);
              refresh();
            });
          }
        };
        group(
          "Aboard",
          [...db.currentInteriorCrew.iter()]
            .filter((a) => a.shipId === shipId)
            .map((a) => ({ id: a.characterId, name: a.name })),
        );
        group(
          "Friends",
          [...pins.people].map(([id, name]) => ({ id, name })),
        );
        const recent = new Map<string, Person>();
        for (const l of db.ownChat.iter())
          if (
            l.name &&
            !issued.some((g) => g.person === l.name) &&
            (!l.own || l.channel === "whisper")
          )
            recent.set(l.name, { id: "chat:" + l.id, name: l.name });
        group("Recent conversations", [...recent.values()].reverse());
        if (!recent.size && !issued.length)
          note("Choose a name in chat to invite someone.");
      }
    }
    return { title: "Rights aboard", icon: "users", rows, pending };
  }, close);
  return {
    display,
    dispose() {
      disposed = true;
    },
  };
}
