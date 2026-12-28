import type { RoomMap } from "./room-map";

/** A room stays drawn this long after the server stops listing it. The door leaf needs 0.7 s to
 * shut, and a door that opens again at once must not make the room flash. */
export const ROOM_HOLD_S = 0.45;
/** Then its cover fades in, and only at full cover does the room leave the draw list. */
export const ROOM_COVER_S = 0.35;
/** A revealed room is drawn at once under a cover that fades away. */
export const ROOM_REVEAL_S = 0.28;
/** How far from a room outline a standing person still belongs to it. */
const OWN_ROOM_REACH_M = 0.75;

export interface RoomScopeInput {
  /** Rooms the server lists for this deck. Undefined while its answer is still on the way. */
  visible?: readonly string[];
  /** Newly listed rooms whose batches are still being built. */
  pending?: ReadonlySet<string>;
  /** Where the own body is drawn (ship-local metres), which can run ahead of the server. */
  x: number;
  y: number;
  dt: number;
  reducedMotion?: boolean;
}

interface RoomState {
  drawn: boolean;
  /** 0 = open to view, 1 = fully covered. */
  cover: number;
  hold: number;
}

/**
 * Which rooms of a deck are drawn for somebody who does not own it. The server decides what is
 * visible; this only adds the room the own body stands in and eases the change.
 */
export function createRoomScope(map: RoomMap) {
  const states = new Map<string, RoomState>(
    map.ids.map((id) => [id, { drawn: false, cover: 1, hold: 0 }]),
  );
  const wanted = new Set<string>();
  const drawn = new Set<string>();
  const fading = new Map<string, number>();
  let listed: readonly string[] | undefined;
  let own: string | undefined;
  let underfoot: string | undefined;
  let started = false;
  let revision = 0;
  return {
    /** The guest walked through before the room finished loading. */
    get underfoot() {
      return underfoot;
    },
    /** Changes whenever a room or the cover under the guest changes. */
    get revision() {
      return revision;
    },
    /** Rooms to draw. */
    drawn: drawn as ReadonlySet<string>,
    /** Drawn rooms that are partly covered right now, with their cover (0..1). */
    fading: fading as ReadonlyMap<string, number>,
    /** Rooms the server lists, plus the one the own body stands in. */
    wanted: wanted as ReadonlySet<string>,
    step(input: RoomScopeInput) {
      // An empty list means the server could not place the observer (a doorway sill, a row that is
      // being replaced). Keep the last answer instead of closing the room around the player.
      if (input.visible?.length) listed = input.visible;
      own = map.nearest(input.x, input.y, OWN_ROOM_REACH_M) ?? own;
      wanted.clear();
      for (const id of listed ?? [])
        if (states.has(id) && !input.pending?.has(id)) wanted.add(id);
      const previous = underfoot;
      underfoot = own && input.pending?.has(own) ? own : undefined;
      if (own && !underfoot) wanted.add(own);
      const dt = Math.max(0, input.dt);
      const cut = !started || !!input.reducedMotion;
      let changed = previous !== underfoot;
      fading.clear();
      for (const [id, state] of states) {
        const was = state.drawn;
        if (wanted.has(id)) {
          state.hold = ROOM_HOLD_S;
          state.drawn = true;
          state.cover =
            cut || id === own
              ? 0
              : Math.max(0, state.cover - dt / ROOM_REVEAL_S);
        } else if (state.drawn) {
          if (!started) state.hold = 0;
          if (state.hold > 0) state.hold = Math.max(0, state.hold - dt);
          else
            state.cover = cut
              ? 1
              : Math.min(1, state.cover + dt / ROOM_COVER_S);
          if (state.cover >= 1) state.drawn = false;
        }
        if (state.drawn && state.cover > 0) fading.set(id, state.cover);
        if (state.drawn !== was) {
          changed = true;
          if (state.drawn) drawn.add(id);
          else drawn.delete(id);
        }
      }
      started = true;
      if (changed) revision++;
      return changed;
    },
  };
}
export type RoomScope = ReturnType<typeof createRoomScope>;
