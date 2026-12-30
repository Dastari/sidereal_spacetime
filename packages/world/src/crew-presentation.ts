import { t, type InferSchema, type ViewCtx } from "spacetimedb/server";
import type world from "./index";
import type { InventoryDefinition } from "@sidereal/content/inventory";
import { HAND_LOOK } from "@sidereal/content/gun-looks";
import { itemDefinitions } from "./item-definitions";
import { itemLookKey } from "./gun-looks";
import { bodiesToTell } from "./construction-passenger-views";
import { wearsRescueSuit } from "./rescue-suit";
import { bodyLamps, type BodyLampKind } from "@sidereal/content/body-lamps";
import { inRescueSuit } from "@sidereal/content/crew-wardrobe";
type Context = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;

/**
 * What a crewmate needs to draw another character's body: looks, visible equipment, pose state and
 * the end of that character's latest accepted shot. Deliberately absent: account identity, item and
 * container UUIDs, carried or stored inventory, health numbers, weapon energy, damage dealt and hit
 * targets. Position, elevation, sprint and name stay in `current_interior_crew`, so a moving body
 * does not resend this row.
 */
export const crewPresentationFields = {
  characterId: t.string().primaryKey(),
  shipId: t.string(),
  deckId: t.string(),
  /** The server-validated cosmetic appearance document (enumerated fields and palette colours). */
  appearanceJson: t.string(),
  /** Equipped visual slots as `{ slot: definitionId }`, and the look of the gun in the hand as
   * `hand:look`; catalogue ids only, never item UUIDs. */
  equipmentJson: t.string(),
  dead: t.bool(),
  seated: t.bool(),
  aimActive: t.bool(),
  /** Same convention as `own_combat.aim_angle`; 0 while not aiming. */
  aimAngle: t.f64(),
  /** Accepted shots so far with the current weapon (0 = none seen); a change plays one shot. */
  shotSequence: t.u64(),
  /** Ship-local end point of the latest accepted shot (metres, same frame as `local_x/local_y`). */
  shotX: t.f64(),
  shotY: t.f64(),
  /** The latest shot stopped at something (wall, body, hull ...) rather than running out of range. */
  shotStruck: t.bool(),
  /** Held on deck, even when targeting is suspended. */
  weaponDrawn: t.bool(),
};
export const crewPresentationProjection = t.row(
  "CrewPresentation",
  crewPresentationFields,
);

/** Equipped slot -> catalogue id for items whose definition belongs in that slot. */
export function visibleEquipment(
  items: Iterable<{ id: string; definitionId: string; equipmentSlot: string }>,
  /** Each instance's pinned definition (X-2). */
  definitionOf: (item: {
    id: string;
    definitionId: string;
  }) => InventoryDefinition | undefined,
  db: Parameters<typeof itemLookKey>[0],
) {
  const out: Record<string, string> = {};
  for (const item of items) {
    if (!item.equipmentSlot) continue;
    const definition = definitionOf(item);
    if (definition?.equipSlot === item.equipmentSlot) {
      out[item.equipmentSlot] = definition.id;
      const look = item.equipmentSlot === "hand" && itemLookKey(db, item);
      if (look) out[HAND_LOOK] = look;
    }
  }
  return out;
}

/**
 * Other characters on the viewer's own current deck (the same relation as `current_interior_crew`:
 * owned or accepted-passenger interior access, or behind a station's open glass). The viewer's own body is omitted; it has its own
 * private projections.
 */
export function visibleCrewPresentation(ctx: Context) {
  const visible = bodiesToTell(ctx, "looks");
  if (!visible) return [];
  const defs = itemDefinitions(ctx);
  const occupants = new Map<string, string | null>();
  const occupantOf = (shipId: string) => {
    if (occupants.has(shipId)) return occupants.get(shipId) ?? null;
    const found = ctx.db.station.shipId.find(shipId)?.occupantId ?? null;
    occupants.set(shipId, found);
    return found;
  };
  return visible.bodies
    .filter(({ body }) => body.id !== visible.actor.id)
    .map(({ body, location }) => ({
      deckId: location.deckId,
      ...lookOf(ctx, body, defs, location.deckId, occupantOf),
    }));
}
/** For the lists of a crew: somebody on a station has a finished row (crew-looks.ts). Whoever asks has
 * checked that the body may be seen. */
export function lookOf(
  ctx: Pick<Context, "db">,
  body: { id: string; shipId: string },
  defs: ReturnType<typeof itemDefinitions>,
  deckId: string,
  occupantOf?: (shipId: string) => string | null,
) {
  const row = ctx.db.crewLook?.characterId.find(body.id);
  const cached = row?.shipId === body.shipId;
  const look = cached
    ? row
    : bodyPresentation(ctx, body, defs, undefined, occupantOf);
  if (!look.shotSequence) return look;
  // An impact has no deck of its own. Its matching action is refreshed with the look.
  const action = cached
    ? ctx.db.crewDeed.characterId.find(body.id)
    : ctx.db.combatAction.characterId.find(body.id);
  return action?.shipId === body.shipId &&
    action.deckId === deckId &&
    action.shotSequence === look.shotSequence
    ? look
    : { ...look, shotSequence: 0n, shotX: 0, shotY: 0, shotStruck: false };
}
/** How a body looks and stands now. Whoever asks has checked that it may be seen. */
export function bodyPresentation(
  ctx: Pick<Context, "db">,
  body: { id: string; shipId: string },
  defs: ReturnType<typeof itemDefinitions>,
  /** What they look like and wear, when somebody knows it. */
  dressed?: { appearanceJson: string; equipmentJson: string },
  occupantOf?: (shipId: string) => string | null,
) {
  const vitals = ctx.db.characterVitals.characterId.find(body.id),
    dead = vitals?.state === "dead" || vitals?.state === "downed";
  const seated =
    !!ctx.db.couchSeat.characterId.find(body.id) ||
    !!ctx.db.constructionPilotSeat.characterId.find(body.id) ||
    (occupantOf
      ? occupantOf(body.shipId)
      : ctx.db.station.shipId.find(body.shipId)?.occupantId) === body.id;
  const aim = ctx.db.combatAim.characterId.find(body.id),
    aimActive = !!aim?.active && !dead && !seated;
  const shot = ctx.db.combatImpact.characterId.find(body.id),
    // An impact recorded aboard another ship is not in this deck's frame.
    sameShip = !!shot && shot.shipId === body.shipId;
  let appearanceJson: string;
  let equipmentJson: string;
  if (dressed) {
    appearanceJson = dressed.appearanceJson;
    equipmentJson = dressed.equipmentJson;
  } else {
    const rescue = wearsRescueSuit(ctx, body.id);
    const suit = ctx.db.evaSuit?.characterId.find(body.id);
    const lampWorn: { helmet?: string; hand?: string } = {};
    const out: Record<string, string> = {};
    for (const item of ctx.db.inventoryItem.by_character.filter(body.id)) {
      if (!item.equipmentSlot) continue;
      if (item.equipmentSlot === "helmet" || item.equipmentSlot === "hand")
        lampWorn[item.equipmentSlot] = item.definitionId;
      const definition = defs.find(item);
      if (definition?.equipSlot === item.equipmentSlot) {
        out[item.equipmentSlot] = definition.id;
        const look = item.equipmentSlot === "hand" && itemLookKey(ctx.db, item);
        if (look) out[HAND_LOOK] = look;
      }
    }
    equipmentJson = JSON.stringify(rescue ? inRescueSuit(out) : out);
    const lamp =
      !!suit?.lamp &&
      bodyLamps(rescue ? inRescueSuit(lampWorn) : lampWorn).length > 0;
    const cosmetics =
      ctx.db.characterAppearance.characterId.find(body.id)?.appearanceJson ??
      "{}";
    const visorOpen = suit?.helmetSealed === false && !rescue;
    appearanceJson =
      !visorOpen && !lamp
        ? cosmetics
        : JSON.stringify({
            ...JSON.parse(cosmetics),
            ...(visorOpen && { visorOpen }),
            ...(lamp && { lamp }),
          });
  }
  return {
    characterId: body.id,
    shipId: body.shipId,
    appearanceJson,
    equipmentJson,
    dead,
    seated,
    aimActive,
    weaponDrawn: !dead && !seated && (aimActive || !!aim?.weaponDrawn),
    aimAngle: aimActive ? aim!.angle : 0,
    shotSequence: sameShip ? shot!.shotSequence : 0n,
    shotX: sameShip ? shot!.x : 0,
    shotY: sameShip ? shot!.y : 0,
    shotStruck: sameShip && shot!.kind !== "none",
  };
}

/** The lamps somebody wears or holds. A rescue suit has one as well. */
export function lampsWith(
  ctx: Pick<Context, "db">,
  characterId: string,
): BodyLampKind[] {
  const worn: { helmet?: string; hand?: string } = {};
  for (const {
    equipmentSlot,
    definitionId,
  } of ctx.db.inventoryItem?.by_character.filter(characterId) ?? [])
    if (equipmentSlot === "helmet" || equipmentSlot === "hand")
      worn[equipmentSlot] = definitionId;
  return bodyLamps(
    wearsRescueSuit(ctx, characterId) ? inRescueSuit(worn) : worn,
  );
}
/** Whether anybody can see a lamp shine there. */
export const lampShines = (ctx: Pick<Context, "db">, characterId: string) =>
  !!ctx.db.evaSuit?.characterId.find(characterId)?.lamp &&
  lampsWith(ctx, characterId).length > 0;

// Add only the visible visor pose and a lamp that shines to the validated cosmetic document. Never
// project the rest of the wearer's suit, resources or exposure time.
export function visibleAppearance(
  ctx: Pick<Context, "db">,
  characterId: string,
) {
  const cosmetics =
      ctx.db.characterAppearance.characterId.find(characterId)
        ?.appearanceJson ?? "{}",
    visorOpen =
      ctx.db.evaSuit?.characterId.find(characterId)?.helmetSealed === false &&
      !wearsRescueSuit(ctx, characterId),
    lamp = lampShines(ctx, characterId);
  if (!visorOpen && !lamp) return cosmetics;
  return JSON.stringify({
    ...JSON.parse(cosmetics),
    ...(visorOpen && { visorOpen }),
    ...(lamp && { lamp }),
  });
}
