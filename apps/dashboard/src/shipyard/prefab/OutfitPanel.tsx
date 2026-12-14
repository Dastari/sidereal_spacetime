import { useEffect, useMemo, useState } from "react";
import { ROOM_PROPS } from "@sidereal/content/ship-furniture";
import type { PrefabComponentCatalog } from "@sidereal/content/ship-prefab";
import {
  validateShipServicePipes,
  validateShipDraftFurnishings,
  SERVICE_PIPE_CHANNELS,
  type ShipDraftExtensions,
  type ServicePipeChannel,
} from "@sidereal/sim/ship-draft-ops";
import { freeKey, putProp, putRoute, type DraftSnapshot } from "./outfitting";
import { scuCentre, scuSize } from "./scu-layout";
import type { OutfitTool } from "./outfit-input";

type Point = [number, number];
export function OutfitPanel({
  doc,
  extensions,
  deck,
  catalog,
  commit,
  onTool,
}: DraftSnapshot & {
  deck: number;
  catalog: PrefabComponentCatalog;
  commit: (label: string, e: ShipDraftExtensions) => void;
  onTool: (tool?: OutfitTool) => void;
}) {
  const [pipes, setPipes] = useState(false);
  const [design, setDesign] = useState(ROOM_PROPS[0]);
  const [editing, setEditing] = useState("");
  const [grid, setGrid] = useState(true);
  const [angle, setAngle] = useState(0);
  const [pos, setPos] = useState<Point>([0, 0]);
  const [points, setPoints] = useState<Point[]>([]);
  const [channel, setChannel] = useState<ServicePipeChannel>("power");
  const [error, setError] = useState("");
  const items = extensions?.furnishings ?? [],
    routes = extensions?.servicePipes ?? [];
  const local = items.filter((f) => f.deckIndex === deck),
    runs = routes.filter((p) => p.deckIndex === deck);
  const selection = local.find((f) => f.placementId === editing);
  const yaw = ((grid ? Math.round(angle / 90) * 90 : angle) * Math.PI) / 180;
  const size = useMemo(
    () => (grid ? scuSize(design.size) : design.size),
    [grid, design],
  );
  const centre = useMemo(
    () => (grid ? scuCentre(pos, size, yaw) : pos),
    [grid, pos, size, yaw],
  );
  const invalid = useMemo(() => {
    try {
      if (extensions?.servicePipes?.length)
        validateShipServicePipes(doc, extensions.servicePipes);
      if (extensions?.furnishings?.length)
        validateShipDraftFurnishings(doc, extensions.furnishings, catalog);
      return "";
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }, [doc, extensions, catalog]);
  const tool = useMemo<OutfitTool>(
    () => ({
      pipes,
      points,
      snapScu: grid,
      centre,
      size,
      yaw,
      pick(p) {
        setError("");
        if (!pipes) {
          setPos(p);
          return;
        }
        setPoints((old) => {
          const prev = old.at(-1);
          if (!prev) return [p];
          if (prev[0] === p[0] && prev[1] === p[1]) return old;
          return prev[0] !== p[0] && prev[1] !== p[1]
            ? [...old, [p[0], prev[1]], p]
            : [...old, p];
        });
      },
    }),
    [pipes, points, centre, size, yaw, grid],
  );
  useEffect(() => {
    onTool(tool);
    return () => onTool(undefined);
  }, [tool, onTool]);
  function submit() {
    try {
      if (pipes) {
        commit(
          "Lay " + channel + " route",
          putRoute(
            { doc, extensions },
            {
              id: freeKey(
                "line",
                routes.map((p) => p.id),
              ),
              deckIndex: deck,
              channel,
              waypoints: points,
            },
          ),
        );
        setPoints([]);
      } else {
        const placementId =
          selection?.placementId ??
          freeKey(
            "prop",
            items.map((f) => f.placementId),
          );
        commit(
          (selection ? "Move " : "Place ") + design.name,
          putProp({ doc, extensions }, catalog, {
            placementId,
            objectId: design.id,
            deckIndex: deck,
            x: Math.round(centre[0] * 8) / 8,
            y: Math.round(centre[1] * 8) / 8,
            yaw,
            footprintM: [...size],
          }),
        );
        setEditing("");
      }
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  return (
    <section className="layout-section pf-outfit">
      <h3>
        Outfit ·{" "}
        {doc.decks.find((d) => d.index === deck)?.name ?? "Deck " + (deck + 1)}
      </h3>
      <div className="pf-row">
        {["Furniture", "Piping"].map((name, i) => (
          <button
            key={name}
            aria-pressed={pipes === !!i}
            onClick={() => {
              setPipes(!!i);
              setError("");
            }}
          >
            {name} · {i ? runs.length : local.length}
          </button>
        ))}
      </div>
      <p>
        {pipes
          ? "Click points on the 1 m grid in Services. Choose corners to control bends."
          : grid
            ? "Click the deck to align the footprint to 0.5 m cells. Props are decorative."
            : "Fine placement uses a ⅛ m centre grid. Props are decorative."}
      </p>
      {pipes ? (
        <>
          <label className="pf-field">
            <span>Service</span>
            <select
              value={channel}
              onChange={(e) => setChannel(e.target.value as ServicePipeChannel)}
            >
              {SERVICE_PIPE_CHANNELS.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          <output>
            {points.map((p) => p.join(", ")).join(" → ") ||
              "Choose a starting point"}
          </output>
          <div className="pf-row">
            <button
              disabled={!points.length}
              onClick={() => setPoints(points.slice(0, -1))}
            >
              Undo point
            </button>
            <button disabled={!points.length} onClick={() => setPoints([])}>
              Clear points
            </button>
          </div>
        </>
      ) : (
        <>
          <label className="pf-field">
            <span>Room prop</span>
            <select
              value={design.id}
              onChange={(e) => {
                setDesign(ROOM_PROPS.find((d) => d.id === e.target.value)!);
                setError("");
              }}
            >
              {ROOM_PROPS.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <div className="pf-row">
            <button aria-pressed={grid} onClick={() => setGrid(true)}>
              Snap · ¼ SCU
            </button>
            <button
              aria-pressed={!grid}
              onClick={() => {
                setPos(centre);
                setGrid(false);
              }}
            >
              Fine
            </button>
          </div>
          <div className="pf-grid2">
            {["X", "Y"].map((label, i) => (
              <label className="pf-field" key={label}>
                <span>{label} · m</span>
                <input
                  type="number"
                  step={grid ? 0.5 : 0.125}
                  value={centre[i]}
                  onChange={(e) => {
                    const p: Point = [...centre];
                    p[i] = Number(e.target.value);
                    setPos(p);
                    setError("");
                  }}
                />
              </label>
            ))}
          </div>
          <div className="pf-row">
            <button
              onClick={() => setAngle(((yaw * 180) / Math.PI + 90) % 360)}
            >
              Rotate · {Math.round((yaw * 180) / Math.PI)}°
            </button>
            <span>
              {size.join(" × ")} m · {size[0] * size[1]} SCU
            </span>
          </div>
        </>
      )}
      <div className="pf-row">
        <button
          className="layout-primary"
          disabled={pipes && points.length < 2}
          onClick={submit}
        >
          {pipes ? "Save route" : selection ? "Update prop" : "Place prop"}
        </button>
        {!pipes && selection && (
          <button
            onClick={() => {
              setEditing("");
              setError("");
            }}
          >
            Cancel edit
          </button>
        )}
      </div>
      {(error || invalid) && <p role="alert">{error || invalid}</p>}
      <h3>{pipes ? "Saved routes" : "Placed props"}</h3>
      {pipes
        ? runs.map((r) => (
            <div className="pf-row" key={r.id}>
              <span>
                {r.channel} · {r.waypoints[0].join(",")} →{" "}
                {r.waypoints.at(-1)?.join(",")}
              </span>
              <button
                aria-label={"Remove " + r.id}
                onClick={() =>
                  commit("Remove route", {
                    ...extensions,
                    servicePipes: routes.filter((p) => p.id !== r.id),
                  })
                }
              >
                Remove
              </button>
            </div>
          ))
        : local.map((f) => {
            const def = ROOM_PROPS.find((p) => p.id === f.objectId);
            return (
              <div key={f.placementId} className="pf-row">
                <button
                  disabled={!def}
                  aria-pressed={selection === f}
                  onClick={() => {
                    if (!def) return;
                    const snapSize = scuSize(def.size);
                    const at = scuCentre([f.x, f.y], snapSize, f.yaw);
                    setGrid(
                      f.footprintM?.[0] === snapSize[0] &&
                        f.footprintM[1] === snapSize[1] &&
                        Math.abs(Math.sin(f.yaw * 2)) < 1e-8 &&
                        f.x === at[0] &&
                        f.y === at[1],
                    );
                    setEditing(f.placementId);
                    setDesign(def);
                    setPos([f.x, f.y]);
                    setAngle((f.yaw * 180) / Math.PI);
                    setError("");
                  }}
                >
                  {def?.name ?? f.objectId} · {f.x}, {f.y}
                </button>
                <button
                  aria-label={"Remove " + f.placementId}
                  onClick={() => {
                    setEditing("");
                    setError("");
                    commit("Remove furnishing", {
                      ...extensions,
                      furnishings: items.filter(
                        (i) => i.placementId !== f.placementId,
                      ),
                    });
                  }}
                >
                  Remove
                </button>
              </div>
            );
          })}
      {!(pipes ? runs : local).length && <p>Nothing installed on this deck.</p>}
    </section>
  );
}
