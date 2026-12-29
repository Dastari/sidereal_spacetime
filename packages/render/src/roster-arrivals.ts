import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { BODY_HEIGHT_M } from "@sidereal/sim/body";
import { createEntryBeam, ENTRY_BEAM_MS } from "./entry-beam";
import type { SeatContact } from "./crew/seat-presentation";

export interface ArrivalBody {
  root: TransformNode;
  marker?: { isVisible: boolean };
  seatContact?: SeatContact;
  seated?: boolean;
  crouched?: boolean;
}
export interface ArrivalCue {
  id: string;
  targetId: string;
  ageMs?: number;
}

/** Stay in the walking capsule or over the cushion. A bed pose is authored
 * from the deck, so compress about the mattress, with the long axis along
 * the body. A sitter keeps the existing hand and foot contacts. */
export function arrivalVolume({
  seatContact,
  seated,
  crouched,
}: Omit<ArrivalBody, "root">) {
  const use = seated && seatContact?.use;
  if (use && use.kind === "bed")
    return {
      base: use.height,
      height: 0.4,
      radius: 0.24,
      length: 0.76,
      fixed: false,
    };
  if (seated)
    return {
      base: use ? use.height : 0.4,
      height: use && use.kind === "bench" && use.under ? 0.48 : 0.85,
      radius: 0.24,
      length: 0.24,
      fixed: true,
    };
  return {
    base: 0,
    height: crouched ? BODY_HEIGHT_M.crouched : BODY_HEIGHT_M.standing,
    radius: 0.29,
    length: 0.29,
    fixed: false,
  };
}

interface Flight {
  key: string;
  startedAt?: number;
  root?: TransformNode;
  volume?: ReturnType<typeof arrivalVolume>;
  beam?: ReturnType<typeof createEntryBeam>;
}

/** The personal and shared lists can exchange the same cue while a door
 * opens. Removing a row cuts the light immediately, never replay its start. */
export function createRosterArrivals() {
  const live = new Map<string, Flight>();
  let ownDeckY: number | undefined;
  let prepared:
    | {
        root: TransformNode;
        volume: ReturnType<typeof arrivalVolume>;
        beam: ReturnType<typeof createEntryBeam>;
      }
    | undefined;
  const fits = (body: ArrivalBody, volume: ReturnType<typeof arrivalVolume>) =>
    prepared?.root === body.root &&
    !prepared.beam.column.isDisposed() &&
    prepared.volume.base === volume.base &&
    prepared.volume.height === volume.height &&
    prepared.volume.fixed === volume.fixed;
  const discardPrepared = () => {
    prepared?.beam.dispose();
    prepared = undefined;
  };
  const seen = new Map<string, number>();
  const drop = (id: string) => {
    live.get(id)?.beam?.dispose();
    live.delete(id);
  };
  const clear = () => {
    discardPrepared();
    for (const id of live.keys()) drop(id);
  };
  return {
    /** Compile the real column under the loading cover. Its clock still
     * starts at the first draw of the local arrival. */
    prepareOwn(body: ArrivalBody) {
      const volume = arrivalVolume(body);
      if (!prepared || !fits(body, volume)) {
        discardPrepared();
        const beam = createEntryBeam(body.root, true, volume);
        beam.column.setEnabled(false);
        prepared = { root: body.root, volume, beam };
      }
      return { column: prepared.beam.column, fixed: volume.fixed };
    },
    own() {
      drop("");
      live.set("", { key: "" });
    },
    sync(rows: readonly ArrivalCue[], ownId: string | undefined, now: number) {
      if (!rows.length && !live.size && !seen.size) return;
      for (const [id, flight] of live)
        if (
          id &&
          !rows.some((row) => row.id === flight.key && row.targetId !== ownId)
        )
          drop(id);
      for (const [key, until] of seen)
        if (now >= until && !rows.some((row) => row.id === key))
          seen.delete(key);
      for (const row of rows) {
        if (row.targetId === ownId || seen.has(row.id)) continue;
        const startedAt = now - (row.ageMs ?? 0);
        seen.set(row.id, startedAt + ENTRY_BEAM_MS);
        drop(row.targetId);
        if (now < startedAt + ENTRY_BEAM_MS)
          live.set(row.targetId, { key: row.id, startedAt });
      }
    },
    /** The interface draws inside the beam pass. Reserve the full body
     * for prompts even while the mesh is folded up near the ceiling. */
    get ownDeckY() {
      return ownDeckY;
    },
    get active() {
      return !!live.size;
    },
    draw(
      now: number,
      subject: (id: string) => ArrivalBody | undefined,
      render: () => void,
    ) {
      const entries = live.entries();
      const next = (): void => {
        const current = entries.next();
        if (current.done) return render();
        const [id, flight] = current.value,
          body = subject(id);
        if (!body || !body.root.isEnabled() || body.root.isDisposed()) {
          // A remote model can finish loading after its row arrives.
          // Once shown, cut it at the first frame without sight.
          if (!flight.root && now < (seen.get(flight.key) ?? 0)) return next();
          drop(id);
          return next();
        }
        const volume = arrivalVolume(body);
        if (
          flight.root &&
          (flight.root !== body.root ||
            flight.volume?.base !== volume.base ||
            flight.volume.height !== volume.height)
        ) {
          drop(id);
          return next();
        }
        flight.root = body.root;
        flight.volume = volume;
        if (!id && !flight.beam && prepared) {
          if (fits(body, volume)) {
            flight.beam = prepared.beam;
            prepared = undefined;
            flight.beam.column.setEnabled(true);
          } else discardPrepared();
        }
        flight.beam ??= createEntryBeam(body.root, true, volume);
        if (!id) ownDeckY = body.root.position.y;
        try {
          const deck = body.root.position.y;
          const draw = () => {
            // A landing starts with the body folded into the ceiling. Keep
            // the floor marker with the feet, including on a slow first draw.
            if (!body.marker?.isVisible || body.root.position.y <= deck)
              return next();
            body.marker.isVisible = false;
            try {
              next();
            } finally {
              body.marker.isVisible = true;
            }
          };
          if (!flight.beam.draw(now, draw, flight.startedAt)) drop(id);
        } finally {
          if (!id) ownDeckY = undefined;
        }
      };
      next();
    },
    clear,
    dispose() {
      clear();
      seen.clear();
    },
  };
}
