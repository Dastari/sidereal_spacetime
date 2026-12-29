/** Inventory definition and dedicated wall-slot tag. The holder is a container. */
export const EXTINGUISHER = "fire-extinguisher";
export const FIRE_HOLDER = "extinguisher-holder";

/** The visibleFireScene view, passed to the renderer as fireScene().
 * Rows appear on ignition / first spray and disappear on extinction / release
 * or loss of sight. Do not keep effects after a row leaves the view. */
export interface FireSceneRow {
  id: string;
  /** "fire", "scorch", "holder" or "spray". */
  kind: string;
  shipId: string;
  stationId: string;
  deckId: string;
  roomId: string;
  /** Local floor metres, like character localX/Y. For holders, the wall face
   * at floor level. For spray, the person. */
  x: number;
  y: number;
  /** Unit normal away from the wall or direction of the jet. */
  dx: number;
  dy: number;
  /** 0..1 for fire/scorch, 1 occupied or 0 empty for a holder.
   * For spray, the unobstructed length in metres. */
  strength: number;
  /** Person operating the nozzle, otherwise empty. */
  characterId: string;
}
