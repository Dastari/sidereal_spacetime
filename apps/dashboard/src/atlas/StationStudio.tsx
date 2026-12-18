import {
  stationAssembly,
  stationAssemblyFamilies,
  stationAssemblyOutline,
  stationTerminalLayout,
  type StationAssemblyFamily,
  type StationAssembly,
} from "@sidereal/content/station-assembly";
import { mountRackInventory } from "@sidereal/canvas-ui";
import {
  rackState,
  displayStock,
  fixtures,
  moveSample,
  type Fixture,
} from "@sidereal/content/station-display";
import { stationSpace } from "@sidereal/content/station-space";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Dice5, Download, Upload } from "lucide-react";
import {
  stationPrograms,
  stationLayout,
  type StationProgram,
} from "@sidereal/content/station-layout";
import {
  stationOrbitPreview,
  stationPreview,
  stationCameras,
  stationLights,
  type StationCamera,
  type TerminalMode,
  type StationLight,
} from "@sidereal/render/station-preview";
import { channels, type Finish } from "@sidereal/render/atlas-paint";
import type { LocalTemplate } from "@sidereal/render/prefab-ship";
import { styles } from "./finishes";
import "./station.css";

const forms = {
  spine: "Freight spine",
  cross: "Relay cross",
  ring: "Open ring",
  tristar: "Tri-star",
  crown: "Split crown",
  ladder: "Twin hull",
} as const;
function Diagram({
  layout,
  annotate = false,
}: {
  layout: StationAssembly;
  annotate?: boolean;
}) {
  const { minX, minY, maxX, maxY } = layout.bounds;
  const pad = 6 * layout.scale;
  return (
    <svg
      aria-hidden="true"
      className={annotate ? "station-route" : "station-silhouette"}
      viewBox={[
        minX - pad,
        -maxY - pad,
        maxX - minX + 2 * pad,
        maxY - minY + 2 * pad,
      ].join(" ")}
    >
      {layout.modules.map((m) => (
        <g key={m.id}>
          <polygon
            points={stationAssemblyOutline(m)
              .map((p) => p.x + "," + -p.y)
              .join(" ")}
            fill={
              m.walkable ? (m.room ? "currentColor" : "#7b9ebc") : "#586987"
            }
            fillOpacity={annotate ? 0.28 : 1}
            stroke="currentColor"
            strokeWidth={layout.scale * (annotate ? 0.32 : 0.5)}
          />
          {annotate &&
            m.ports.map((p) => (
              <circle
                key={p.peerId}
                cx={p.x}
                cy={-p.y}
                r={0.85 * layout.scale}
                fill={
                  m.walkable &&
                  layout.modules.some((n) => n.id === p.peerId && n.walkable)
                    ? "#ffc04c"
                    : "#76a2e9"
                }
              />
            ))}
          {annotate && m.room && (
            <text
              x={m.x}
              y={-m.y}
              fill="white"
              fontSize={2.45 * layout.scale}
              fontWeight="600"
              dominantBaseline="central"
              textAnchor="middle"
            >
              {m.kind.toUpperCase()}
            </text>
          )}
        </g>
      ))}
    </svg>
  );
}
type Preview = Awaited<ReturnType<typeof stationPreview>>;
export default function StationStudio({
  kit,
  whole,
  setWhole,
  exteriorMaps,
  finish,
  faction,
  choose,
  load,
  close,
  notice,
}: {
  kit?: LocalTemplate;
  whole: boolean;
  setWhole: (v: boolean) => void;
  exteriorMaps?: Uint8Array;
  finish: Finish;
  faction: string;
  choose: (style: (typeof styles)[number]) => void;
  close: () => void;
  load: () => void;
  notice: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const [rack, setRack] = useState<Fixture>();
  const [stock, setStock] = useState(displayStock);
  const [program, setProgram] = useState<StationProgram>("gateway");
  const [seed, setSeed] = useState(713);
  const [family, setFamily] = useState<StationAssemblyFamily>("spine");
  const [angle, setAngle] = useState<
    "Top" | "Orbit" | "Cutaway" | "Connections"
  >("Top");
  const [scale, setScale] = useState<12 | 16>(12);
  const [terminalId, setTerminalId] = useState("T01");
  const [linked, setLinked] = useState(whole);
  const [zoom, setZoom] = useState(false);
  const cutaway = angle === "Cutaway";
  const [powered, setPowered] = useState(true);
  const orbit = useRef<ReturnType<typeof stationOrbitPreview> | null>(null);
  const layouts = useMemo(
    () => stationAssemblyFamilies.map((f) => stationAssembly(f, seed, scale)),
    [seed, scale],
  );
  const layout = layouts.find((l) => l.family === family)!;
  const b = layout.bounds;
  const [ceiling, setCeiling] = useState(false);
  const [light, setLight] = useState<StationLight>("terminal");
  const [view, setView] = useState<StationCamera>("Concourse");
  const [room, setRoom] = useState("operations");
  const [stage, setStage] = useState<Preview>();
  const [terminalMode, setMode] = useState<TerminalMode>("normal");
  const stationOutage = linked && !powered;
  const mode = stationOutage ? "outage" : terminalMode;
  const [boarding, setBoarding] = useState(true);
  const [audible, setAudible] = useState(false);
  const [report, setReport] = useState("");
  const [error, setError] = useState("");
  const [stats, setStats] = useState<{ batches: number; triangles: number }>();
  const terminal =
    layout.terminals.find((t) => t.id === terminalId) ?? layout.terminals[0];
  const plan = useMemo(
    () =>
      linked ? stationTerminalLayout(terminal) : stationLayout(program, seed),
    [linked, terminal, program, seed],
  );
  const activePlan = whole ? undefined : plan;
  function openTerminal() {
    setRack(undefined);
    setLinked(true);
    setView("Concourse");
    setWhole(false);
  }
  function zoomIn() {
    setAngle("Cutaway");
    setZoom(true);
  }
  const space = useMemo(() => stationSpace(plan), [plan]);
  useEffect(() => {
    if (!rack || !stage) return;
    let contents = stock;
    const panel = mountRackInventory(
      overlay.current!,
      () => rackState(contents, rack),
      (id, slot) => {
        contents = moveSample(contents, rack, id, slot);
        setStock(contents);
        panel.refresh();
      },
      () => setRack(undefined),
    );
    return () => panel.dispose();
  }, [stage, rack]);
  useEffect(() => stage?.operate(mode, boarding), [stage, mode, boarding]);
  useEffect(() => stage?.inventory(stock), [stage, stock]);
  useEffect(() => {
    const pane = dialog.current!;
    pane.showModal();
    return () => pane.close();
  }, []);
  useEffect(() => {
    setAudible(false);
    setStage(undefined);
    setError("");
    setStats(undefined);
    if (whole) {
      try {
        const stage = stationOrbitPreview(
          canvas.current!,
          layout,
          kit?.maps ?? exteriorMaps,
          cutaway,
          (target) => {
            setTerminalId(target.id);
            setLinked(true);
            setZoom(true);
          },
        );
        orbit.current = stage;
        setStats(stage.stats);
        return () => {
          orbit.current = null;
          stage.dispose();
        };
      } catch (e) {
        setError(String(e));
      }
      return;
    }
    if (!kit || !activePlan) return;
    const stop = new AbortController();
    void stationPreview(
      canvas.current!,
      kit,
      activePlan,
      stop.signal,
      setReport,
    )
      .then((s) => {
        if (!stop.signal.aborted) setStage(s);
      })
      .catch((e) => {
        if (!stop.signal.aborted) setError(String(e));
      });
    return () => stop.abort();
  }, [kit, activePlan, whole, layout, exteriorMaps, cutaway]);
  useEffect(() => {
    orbit.current?.paint(finish, light, powered);
  }, [finish, light, powered, layout, whole, kit, exteriorMaps, cutaway]);
  useEffect(() => {
    orbit.current?.frame(
      angle === "Top" || angle === "Connections",
      cutaway && zoom ? terminal : undefined,
    );
  }, [angle, layout, whole, kit, exteriorMaps, cutaway, zoom, terminal]);
  useEffect(() => {
    stage?.paint(finish, light);
  }, [stage, finish, light]);
  useEffect(() => {
    if (stage) setStats(stage.focus(view, rack, ceiling, room));
  }, [stage, view, rack, ceiling, room]);
  useEffect(() => {
    if (view !== "Visit" || !stage) return;
    function key(event: KeyboardEvent) {
      if (
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        (event.target instanceof HTMLElement &&
          event.target.matches("select,input,textarea"))
      )
        return;
      const steps: Record<string, [number, number]> = {
        KeyW: [0, 1],
        KeyA: [-1, 0],
        KeyS: [0, -1],
        KeyD: [1, 0],
        KeyE: [0, 0],
      };
      const step = steps[event.code];
      if (!step || (event.code === "KeyE" && event.repeat)) return;
      event.preventDefault();
      stage?.walk(...step);
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [stage, view]);
  const save = () => {
    const url = URL.createObjectURL(
      new Blob(
        [
          JSON.stringify(
            {
              version: 1,
              ...(whole ? {} : { program: plan.program }),
              seed,
              light,
              faction,
              finish,
              ...(whole
                ? { assembly: layout, powered }
                : {
                    plan,
                    ...(linked ? { terminal, family, scale } : {}),
                    previewStock: stock,
                  }),
            },
            null,
            2,
          ),
        ],
        { type: "application/json" },
      ),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download =
      "station-" + (whole ? family : plan.program) + "-" + seed + ".json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <dialog
      ref={dialog}
      className="station-studio"
      onCancel={(e) => {
        if (rack) {
          e.preventDefault();
          setRack(undefined);
        } else close();
      }}
      aria-label="Station studio"
    >
      <header>
        <button onClick={close}>
          <ArrowLeft />
          Atlas
        </button>
        <h2>Station studio</h2>
        <button onClick={load}>
          <Upload />
          Load kit or palette
        </button>
        <button onClick={save}>
          <Download />
          Export layout
        </button>
      </header>
      <div className="station-body">
        <aside>
          <div className="station-switch">
            {[true, false].map((full) => (
              <button
                key={String(full)}
                aria-pressed={whole === full}
                onClick={() => {
                  if (whole === full) return;
                  if (!full) return openTerminal();
                  setRack(undefined);
                  setWhole(full);
                }}
              >
                {full ? "Whole station" : "Terminal"}
              </button>
            ))}
          </div>
          {whole ? (
            <>
              <h3>Station shape</h3>
              <label>
                Installation size
                <select
                  value={scale}
                  onChange={(e) => setScale(e.target.value === "12" ? 12 : 16)}
                >
                  <option value="12">Regional</option>
                  <option value="16">Interstellar</option>
                </select>
              </label>
              <div className="station-family">
                {layouts.map((l) => (
                  <button
                    key={l.family}
                    aria-pressed={family === l.family}
                    onClick={() => setFamily(l.family)}
                  >
                    <Diagram layout={l} />
                    {forms[l.family]}
                  </button>
                ))}
              </div>
            </>
          ) : null}
          <label>
            Terminal · {layout.terminals.length} installed
            <select
              aria-label="Station terminal"
              value={whole || linked ? terminal.id : ""}
              onChange={(e) => {
                const id = e.target.value;
                setRack(undefined);
                setLinked(!!id);
                if (id) {
                  setTerminalId(id);
                  if (whole) zoomIn();
                }
              }}
            >
              {!whole && <option value="">Standalone layout</option>}
              {layout.terminals.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.id} · {stationPrograms[t.program].name}
                </option>
              ))}
            </select>
          </label>
          {(whole || linked) && (
            <div className="station-address">
              <strong>{terminal.district}</strong>
              <span>
                {terminal.width} × {terminal.depth} m
              </span>
              {whole && (
                <>
                  <button onClick={zoomIn}>Locate</button>
                  <button onClick={openTerminal}>Open terminal</button>
                </>
              )}
            </div>
          )}
          {!whole && !linked && (
            <>
              <h3>Layout</h3>
              <label>
                Station type
                <select
                  value={program}
                  onChange={(e) => setProgram(e.target.value as StationProgram)}
                >
                  {Object.entries(stationPrograms).map(([id, p]) => (
                    <option key={id} value={id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          <label>
            Seed
            <span className="station-seed">
              <input
                type="number"
                min={0}
                max={4294967295}
                value={seed}
                onChange={(e) => {
                  if (e.target.validity.valid)
                    setSeed(Number(e.target.value) || 0);
                }}
              />
              <button
                aria-label="Randomize layout"
                onClick={() =>
                  setSeed(crypto.getRandomValues(new Uint32Array(1))[0])
                }
              >
                <Dice5 />
              </button>
            </span>
          </label>
          <h3>Finish</h3>
          <label>
            Faction
            <select
              value={faction}
              onChange={(e) =>
                choose(styles.find((s) => s.id === e.target.value)!)
              }
            >
              {styles.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <div className="station-palette">
            {channels.map((c) => (
              <span
                key={c}
                title={c}
                style={{ backgroundColor: finish.dye[c] }}
              />
            ))}
          </div>
          <label>
            Lighting
            <select
              value={light}
              onChange={(e) => setLight(e.target.value as StationLight)}
            >
              {Object.entries(stationLights).map(([id, p]) => (
                <option key={id} value={id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          {whole ? (
            <>
              <h3>Installation</h3>
              <button
                className="boarding"
                aria-pressed={powered}
                onClick={() => setPowered(!powered)}
              >
                {powered ? "Cut power" : "Restore power"}
              </button>
              <dl>
                {[
                  [
                    "Span",
                    Math.ceil(b.maxX - b.minX) +
                      " × " +
                      Math.ceil(b.maxY - b.minY) +
                      " m",
                  ],
                  ["Districts", layout.modules.filter((m) => m.room).length],
                  [
                    "Docks",
                    layout.modules.filter((m) => m.kind === "dock").length,
                  ],
                  ["Modules", layout.modules.length],
                  [
                    "Joins",
                    layout.modules.reduce((n, m) => n + m.ports.length, 0) / 2,
                  ],
                  ["Mesh batches", stats?.batches],
                  ["Triangles", stats?.triangles.toLocaleString()],
                ].map(([name, n]) => (
                  <div key={name}>
                    <dt>{name}</dt>
                    <dd>{n}</dd>
                  </div>
                ))}
              </dl>
            </>
          ) : (
            <>
              {["Outfitter", "Diner", "Promenade", "Airbridge"].includes(
                view,
              ) && (
                <button
                  className="boarding"
                  aria-pressed={ceiling}
                  onClick={() => setCeiling((v) => !v)}
                >
                  {ceiling ? "Hide ceiling" : "Show ceiling"}
                </button>
              )}
              <h3>Systems test</h3>
              {stationOutage && (
                <button className="boarding" onClick={() => setPowered(true)}>
                  Restore station power
                </button>
              )}
              <label>
                Terminal state
                <select
                  value={mode}
                  disabled={stationOutage}
                  onChange={(e) => setMode(e.target.value as TerminalMode)}
                >
                  <option value="normal">Receiving</option>
                  <option value="hold">Belt obstruction</option>
                  <option value="blocked">Full destination</option>
                  <option value="outage">Power failure</option>
                </select>
              </label>
              <button
                className="boarding"
                disabled={mode === "outage"}
                onClick={() => setBoarding(!boarding)}
              >
                {boarding ? "Close gates" : "Open gates"}
              </button>
              <button
                className="boarding"
                disabled={!stage || typeof AudioContext === "undefined"}
                aria-pressed={audible}
                onClick={() => {
                  stage?.sound(!audible);
                  setAudible(!audible);
                }}
              >
                {audible ? "Mute terminal" : "Enable audio"}
              </button>
              <output>{stage ? report : ""}</output>
              <h3>Building schedule</h3>
              <dl>
                {[
                  ["Footprint", plan.width + " × " + plan.depth + " m"],
                  ...(
                    [
                      ["Ground clear", space.ground],
                      ["Gallery clear", space.gallery],
                    ] as const
                  ).map(([name, area]) => [
                    name,
                    Math.floor(area.clearM2).toLocaleString() +
                      " m² · " +
                      Math.floor((100 * area.clearM2) / area.totalM2) +
                      "%",
                  ]),
                  ["Customs lanes", plan.lanes.length],
                  [
                    "Shop fronts",
                    plan.pieces.filter(
                      (p) => p.part === "shop" || p.part === "store",
                    ).length,
                  ],
                  ["Bays and fittings", plan.pieces.length],
                  ["Mesh batches", stats?.batches ?? "—"],
                  ["Triangles", stats?.triangles.toLocaleString() ?? "—"],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            </>
          )}
        </aside>
        <section>
          <div className="station-views">
            {whole
              ? (["Top", "Orbit", "Cutaway", "Connections"] as const).map(
                  (name) => (
                    <button
                      key={name}
                      aria-pressed={angle === name}
                      onClick={() => {
                        setZoom(false);
                        setAngle(name);
                        orbit.current?.frame(
                          name === "Top" || name === "Connections",
                        );
                      }}
                    >
                      {name}
                    </button>
                  ),
                )
              : stationCameras.map((name) => (
                  <button
                    key={name}
                    aria-pressed={view === name}
                    onClick={() => {
                      setRack(undefined);
                      setView(name);
                      if (name === view && stage)
                        setStats(stage.focus(name, undefined, ceiling, room));
                    }}
                  >
                    {name}
                  </button>
                ))}
          </div>
          <div className="station-viewport">
            <canvas ref={canvas} aria-label="Station model" />
            {whole && angle === "Connections" && (
              <Diagram layout={layout} annotate />
            )}
            {!whole && view === "Visit" && stage && (
              <div className="station-walk">
                <select
                  aria-label="Start outside office"
                  value={room}
                  onChange={(e) => {
                    setRoom(e.target.value);
                    e.currentTarget.blur();
                  }}
                >
                  {plan.rooms.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label}
                    </option>
                  ))}
                </select>
                <button
                  onClick={() => stage.walk(0, 0)}
                  disabled={mode === "outage"}
                >
                  Door · E
                </button>
                <button
                  aria-label="Walk west"
                  onClick={() => stage.walk(-1, 0)}
                >
                  ←
                </button>
                <button
                  aria-label="Walk north"
                  onClick={() => stage.walk(0, 1)}
                >
                  ↑
                </button>
                <button
                  aria-label="Walk south"
                  onClick={() => stage.walk(0, -1)}
                >
                  ↓
                </button>
                <button aria-label="Walk east" onClick={() => stage.walk(1, 0)}>
                  →
                </button>
                <output>{report}</output>
              </div>
            )}
            {view === "Outfitter" && stage && (
              <>
                <div className="station-fixtures">
                  {Object.entries(fixtures).map(([id, item]) => (
                    <button
                      key={id}
                      aria-pressed={rack === id}
                      onClick={() =>
                        setRack(rack === id ? undefined : (id as Fixture))
                      }
                    >
                      {item.name}
                    </button>
                  ))}
                </div>
                {rack && (
                  <canvas
                    ref={overlay}
                    className="station-inventory"
                    aria-label="Display inventory"
                  />
                )}
              </>
            )}
            {(error || (!whole && (notice || !stage))) && (
              <div role="status">
                {error ||
                  notice ||
                  (kit
                    ? "Assembling bays…"
                    : "Load orbital.kit.gz to inspect this station in 3D.")}
                {!kit && (
                  <button onClick={load}>
                    <Upload />
                    Choose kit
                  </button>
                )}
              </div>
            )}
          </div>
          <footer>
            {whole
              ? forms[family] +
                " · " +
                (angle === "Connections"
                  ? "Amber sockets join walkable rooms and corridors · Blue sockets carry services"
                  : cutaway
                    ? "Double-click a terminal to locate it · Select Cutaway to see the full station"
                    : "Drag to orbit · Right drag to pan · Scroll to zoom")
              : view === "Visit"
                ? "Visitor preview · WASD to walk · E near a door · Choose an office to relocate"
                : view === "Outfitter"
                  ? "Studio inventory · Select a fixture to move sample stock"
                  : "Drag to orbit · Right drag to pan · Scroll to zoom"}
          </footer>
        </section>
      </div>
    </dialog>
  );
}
