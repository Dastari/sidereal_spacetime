import { SenderError } from "spacetimedb/server";
import type { access, transaction } from "./inventory";

/** Build, but do not insert, the same server-positioned private drop wrapper for
 * explicit drops and displaced backpacks. The caller validates the whole result. */
export function prepareGroundDrop(
  ctx: Parameters<typeof transaction>[0],
  a: NonNullable<ReturnType<typeof access>>,
  itemId: string,
) {
  if (
    ctx.db.station.shipId.find(a.actor.shipId)?.occupantId === a.actor.id ||
    ctx.db.couchSeat.characterId.find(a.actor.id)
  )
    throw new SenderError("Stand up before dropping equipment");
  const item = a.data.items.find((i) => i.id === itemId);
  if (!item || !a.canItem(itemId))
    throw new SenderError("Item is out of reach");
  return groundWrapper(
    ctx,
    a.pockets!,
    a.defs.item(item),
    a.actor,
    a.groundAccess.drop(item.id),
  );
}
/** The container and binding of one item that lies on a deck. */
export function groundWrapper(
  ctx: Parameters<typeof transaction>[0],
  pockets: NonNullable<NonNullable<ReturnType<typeof access>>["pockets"]>,
  d: { name: string; width: number; height: number },
  {
    shipId,
    localX,
    localY,
  }: { shipId: string; localX: number; localY: number },
  placementId: string,
) {
  const id = ctx.newUuidV4().toString(),
    { characterId } = pockets;
  const container = {
    ...pockets,
    id,
    parentItemId: "",
    carried: false,
    name: d.name,
    width: d.width,
    height: d.height,
    maxMassKg: 1_000_000,
    ...{ shipId, localX, localY },
  };
  return {
    container,
    binding: {
      id: characterId + ":ground:" + id,
      characterId,
      containerId: id,
      placementId,
    },
  };
}
