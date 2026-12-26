/**
 * "Your station": where it stands, and whom its owner lets in. A guest may come in; who may also use
 * the storages and machines is a second choice. The server checks every change again.
 */
import { nameText } from "@sidereal/canvas-ui/kit";
import {
  createServiceWindow,
  type ServiceRow,
} from "@sidereal/canvas-ui/service-window";
import { OWN_STATION } from "@sidereal/content/own-station";
import type { DbConnection } from "@sidereal/net";

type Db = DbConnection["db"];
export const ownStationHere = (db: Pick<Db, "visibleOwnStations">) =>
  [...db.visibleOwnStations.iter()].find(({ mine }) => mine);
/** Somebody who stands near, so that nobody has to spell a name. */
function peopleNear(db: Db) {
  const self = new Set([...db.ownCharacters.iter()].map(({ name }) => name));
  return [
    ...new Set(
      [...db.currentInteriorCrew.iter(), ...db.visibleEvaBodies.iter()].map(
        ({ name }) => name,
      ),
    ),
  ].filter((name) => name && !self.has(name));
}
const reason = (e: unknown) =>
  (e instanceof Error ? e.message : String(e)).replace(/^.*?Error: /, "");

export function openOwnStationService(
  connection: DbConnection,
  close: () => void,
  invalidate: () => void,
) {
  const { db } = connection;
  let name = "",
    pending = false,
    disposed = false,
    error = "",
    /** The guest whose pass is about to be taken back. */
    ending = "";
  const guests = () =>
    [...db.ownStationGuests.iter()].sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  async function set(
    guest: string,
    change: { allow: boolean; uses: boolean },
    done?: () => void,
  ) {
    if (pending || disposed || !connection.isActive) return;
    pending = true;
    error = ending = "";
    invalidate();
    try {
      await connection.reducers.setStationGuest({ name: guest, ...change });
      done?.();
    } catch (e) {
      error = reason(e);
    } finally {
      pending = false;
      if (!disposed) invalidate();
    }
  }
  function rows(): ServiceRow[] {
    const own = ownStationHere(db);
    if (!own)
      return [
        {
          ...{ kind: "empty", icon: "home" },
          title: "You have no station",
          detail: "The yard at Keystone builds one for you.",
        },
      ];
    const list = guests(),
      full = list.length >= OWN_STATION.guests,
      known = new Set(list.map((g) => g.name)),
      near = peopleNear(db)
        .filter((n) => !known.has(n))
        .slice(0, 4),
      wanted = name.trim();
    return [
      {
        kind: "text",
        tone: "normal",
        text: "Nobody but you comes in without a pass. A guest can dock, walk in and leave again whenever they like.",
      },
      ...(error
        ? [{ kind: "text" as const, tone: "error" as const, text: error }]
        : []),
      {
        ...{ kind: "heading", text: "Guests", icon: "users" },
        trailing: `${list.length} of ${OWN_STATION.guests}`,
      },
      ...(list.length
        ? []
        : [{ kind: "text" as const, text: "You have let nobody in yet." }]),
      ...list.flatMap((guest): ServiceRow[] => [
        {
          ...{ kind: "switch", id: `station-uses-${guest.characterId}` },
          label: guest.name,
          description: "May use the storages and machines",
          on: guest.uses,
          disabled: pending,
          change: (uses: boolean) =>
            void set(guest.name, { allow: true, uses }),
        },
        ending === guest.characterId
          ? {
              ...{ kind: "button", id: `station-end-${guest.characterId}` },
              ...{
                text: `Yes, ${guest.name} stays out`,
                danger: true,
                pending,
              },
              run: () => void set(guest.name, { allow: false, uses: false }),
            }
          : {
              ...{ kind: "button", id: `station-out-${guest.characterId}` },
              text: "Take the pass back",
              run: () => {
                ending = guest.characterId;
                invalidate();
              },
            },
      ]),
      { kind: "heading", text: "Let somebody in", icon: "door-open" },
      {
        ...{ kind: "input", id: "station-guest-name", label: "Their name" },
        ...{ value: name, max: 40 },
        change: (value: string) => {
          name = value;
          error = "";
          invalidate();
        },
      },
      {
        ...{
          kind: "button",
          id: "station-guest-add",
          text: "Give them a pass",
        },
        ...{ primary: true, pending, disabled: !wanted || full },
        reason: full
          ? `${OWN_STATION.guests} guests are the most`
          : "Write their name first",
        run: () =>
          void set(wanted, { allow: true, uses: false }, () => (name = "")),
      },
      ...near.map((who): ServiceRow => ({
        ...{ kind: "button", id: `station-near-${who}`, beside: true },
        ...{ text: `Pass for ${who}`, pending, disabled: full },
        run: () => void set(who, { allow: true, uses: false }),
      })),
    ];
  }
  const display = createServiceWindow(() => {
    const own = ownStationHere(db);
    return {
      title: own ? nameText(own.name) : "Your station",
      ...{ icon: "home", rows: rows(), pending },
    };
  }, close);
  return {
    display,
    dispose() {
      disposed = true;
    },
  };
}
