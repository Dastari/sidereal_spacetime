/**
 * Personal tractor beam authority tables (issue #186).
 *
 * Private tables only: clients read active tractor beam links exclusively through
 * the filtered public views `own_tractor_beam_links` and `visible_tractor_beam_links`.
 */
import { table, t } from "spacetimedb/server";

export const tractorBeamLink = table(
  {
    name: "tractor_beam_link",
    public: false,
    indexes: [
      { accessor: "by_owner", algorithm: "btree", columns: ["owner"] },
      {
        accessor: "by_target",
        algorithm: "btree",
        columns: ["targetKind", "targetId"],
      },
      { accessor: "by_ship", algorithm: "btree", columns: ["shipId"] },
      { accessor: "by_system", algorithm: "btree", columns: ["systemId"] },
    ],
  },
  {
    characterId: t.string().primaryKey(),
    owner: t.identity(),
    systemId: t.string(),
    shipId: t.string(),
    deckId: t.string(),
    targetKind: t.string(),
    targetId: t.string(),
    holdX: t.f64(),
    holdY: t.f64(),
    holdZ: t.f64(),
    holdRotation: t.f64(),
    active: t.bool(),
    revision: t.u64(),
    updatedMicros: t.u64(),
  },
);

export const tractorBeamReceipt = table(
  {
    name: "tractor_beam_receipt",
    public: false,
    indexes: [
      {
        accessor: "by_character",
        algorithm: "btree",
        columns: ["characterId"],
      },
    ],
  },
  {
    key: t.string().primaryKey(),
    characterId: t.string(),
    requestJson: t.string(),
    revision: t.u64(),
  },
);

const tractorBeamProjectionFields = {
  characterId: t.string().primaryKey(),
  systemId: t.string(),
  shipId: t.string(),
  deckId: t.string(),
  targetKind: t.string(),
  targetId: t.string(),
  holdX: t.f64(),
  holdY: t.f64(),
  holdZ: t.f64(),
  holdRotation: t.f64(),
  active: t.bool(),
  revision: t.u64(),
  updatedMicros: t.u64(),
};

export const ownTractorBeamLinkProjection = t.row(
  "OwnTractorBeamLinkStatus",
  tractorBeamProjectionFields,
);

export const visibleTractorBeamLinkProjection = t.row(
  "VisibleTractorBeamLinkStatus",
  tractorBeamProjectionFields,
);
