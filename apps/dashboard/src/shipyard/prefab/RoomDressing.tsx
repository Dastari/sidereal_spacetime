import {
  ROOM_DRESSING_SEED_MAX,
  type PrefabRoom,
  type PrefabRoomDressingChoice,
} from "@sidereal/content/ship-prefab";
import { NumberField } from "./fields";
import { nextVariation } from "./room-dressing";

/** Both editing surfaces change the same history entry on the active deck. */
export function RoomDressing({
  room,
  previewSeed = 1,
  compact = false,
  change,
}: {
  room: PrefabRoom;
  previewSeed?: number;
  compact?: boolean;
  change: (choice: PrefabRoomDressingChoice) => void;
}) {
  const seed = room.dressingSeed;
  const locked = typeof seed === "number";
  return (
    <>
      <label className={compact ? undefined : "pf-field"}>
        {!compact && <span>Room décor</span>}
        <select
          title="Pinned rooms get first choice of details on busy decks. Placed items stay put."
          aria-label={compact ? "Décor policy" : "Room décor"}
          value={locked ? "lock" : seed === null ? "bare" : "auto"}
          onChange={(e) =>
            change(
              e.target.value === "lock"
                ? previewSeed
                : e.target.value === "bare"
                  ? null
                  : undefined,
            )
          }
        >
          <option value="auto">Automatic</option>
          <option value="lock">
            {locked ? "Pinned · " + seed : "Pin variation"}
          </option>
          <option value="bare">Leave bare</option>
        </select>
      </label>
      {locked &&
        (compact ? (
          <button
            type="button"
            title="Save the next variation for this room"
            onClick={() => change(nextVariation(seed))}
          >
            Vary room
          </button>
        ) : (
          <NumberField
            key={room.id}
            label="Layout seed"
            value={seed}
            min={0}
            max={ROOM_DRESSING_SEED_MAX}
            onCommit={change}
          />
        ))}
      {!compact && (
        <p className="layout-note">
          Pinned rooms get priority for wall details and furnishing ideas.
          Suggestions are preview only. Installed items stay in place.
        </p>
      )}
    </>
  );
}
