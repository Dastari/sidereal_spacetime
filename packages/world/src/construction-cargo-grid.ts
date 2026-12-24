/** The saved rows of cargo carriers and their grids. */
import type { Identity } from "spacetimedb";

export interface CargoGridRow {
  id: string;
  instanceId: string;
  deckId: string;
  definitionSha256: string;
  gridJson: string;
  revision: bigint;
}
export interface CargoPlacementRow {
  containerId: string;
  instanceId: string;
  deckId: string;
  gridId: string;
  interfaceId: string;
  interfaceRevision: string;
  originX: number;
  originY: number;
  originZ: number;
  quarterTurns: number;
  secured: boolean;
  custodyAnchorId: string;
  revision: bigint;
}
interface Receipt {
  id: string;
  principal: Identity;
  requestJson: string;
  resultJson: string;
}
interface Primary<Row> {
  find(id: string): Row | null | undefined;
  update(row: Row): unknown;
}
export interface CargoGridDatabase {
  constructionCargoGrid: { id: Primary<CargoGridRow> };
  constructionCargoPlacement: {
    containerId: Primary<CargoPlacementRow>;
    insert(row: CargoPlacementRow): unknown;
    by_grid: { filter(id: string): Iterable<CargoPlacementRow> };
  };
  constructionCargoOperation: {
    id: { find(id: string): Receipt | null | undefined };
    insert(row: Receipt): unknown;
    by_principal: { filter(principal: Identity): Iterable<Receipt> };
  };
}
