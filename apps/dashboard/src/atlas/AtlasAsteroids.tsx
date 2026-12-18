import {
  ArrowLeft,
  Dices,
  Pickaxe,
  RotateCcw,
  Undo2,
  Play,
  Sun,
  Orbit,
  Grid2X2,
  Boxes,
} from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  buildAsteroid,
  createAsteroidPreview,
  MAX_ASTEROID_CUTS,
  type AsteroidCut,
  type AsteroidMineral,
  type AsteroidShape,
  type AsteroidFracture,
} from "@sidereal/render/asteroid-preview";
import "./asteroids.css";

const shapes = {
  boulder: "Craggy rock",
  cratered: "Impact craters",
  ridge: "Fractured ridge",
  binary: "Contact binary",
  dumbbell: "Dumbbell",
  arch: "Broken arch",
};
const breaks = { intact: "Intact", split: "Split", shatter: "Shatter" };
const minerals = {
  none: "Bare rock",
  iron: "Iron",
  ice: "Water ice",
  copper: "Copper",
  crystal: "Amethyst crystals",
};
const colors = {
  none: "#8fa1b9",
  iron: "#ff9b4c",
  ice: "#43eaff",
  copper: "#34dbab",
  crystal: "#d576ff",
};

export default function AtlasAsteroids({ close }: { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const map = useRef<HTMLCanvasElement>(null);
  const preview = useRef<ReturnType<typeof createAsteroidPreview> | null>(null);
  const [seed, setSeed] = useState(941);
  const [size, setSize] = useState(48);
  const [mineral, setMineral] = useState<AsteroidMineral>("crystal");
  const [shape, setShape] = useState<AsteroidShape>("boulder");
  const [fracture, setFracture] = useState<AsteroidFracture>("intact");
  const [azimuth, setAzimuth] = useState(46);
  const [field, setField] = useState(false);
  const [cuts, setCuts] = useState<AsteroidCut[]>([]);
  const [diameter, setDiameter] = useState(0.25);
  const [error, setError] = useState(false);
  const body = useMemo(
    () =>
      buildAsteroid({ seed, resolution: size, mineral, shape, fracture, cuts }),
    [seed, size, mineral, shape, fracture, cuts],
  );
  const state = useRef({ diameter, body, size });
  function intersects(x: number, y: number) {
    const { diameter, body, size } = state.current;
    return body.high.some(
      (height, i) =>
        height > 0 &&
        Math.hypot(
          (((i % size) + 0.5) * 2) / size - 1 - x,
          ((Math.floor(i / size) + 0.5) * 2) / size - 1 - y,
        ) <= diameter,
    );
  }
  const width = size === 48 ? 96 : 8;
  const complete = body.columns === 0 || cuts.length === MAX_ASTEROID_CUTS;

  function cut(x: number, y: number) {
    if (!intersects(x, y)) return;
    const stamp = { x, y, radius: state.current.diameter };
    setCuts((previous) =>
      previous.length < MAX_ASTEROID_CUTS ? [...previous, stamp] : previous,
    );
  }
  useLayoutEffect(() => {
    state.current = { diameter, body, size };
  }, [diameter, body, size]);
  useLayoutEffect(() => {
    const pane = dialog.current!;
    pane.showModal();
    try {
      preview.current = createAsteroidPreview(canvas.current!, cut);
    } catch {
      setError(true);
    }
    return () => {
      preview.current?.dispose();
      preview.current = null;
      pane.close();
    };
  }, []);
  useLayoutEffect(() => {
    preview.current?.field(field, seed);
  }, [field, seed]);
  useLayoutEffect(() => {
    preview.current?.light(azimuth);
  }, [azimuth]);
  useLayoutEffect(() => {
    preview.current?.setBody(body);
    const context = map.current!.getContext("2d");
    if (!context) return;
    context.clearRect(0, 0, size, size);
    for (let k = 0; k < body.high.length; k++) {
      if (!body.high[k] && !body.removed[k]) continue;
      context.fillStyle = body.removed[k]
        ? "#382936"
        : body.ore[k]
          ? colors[mineral]
          : "#8193ae";
      context.fillRect(k % size, size - 1 - Math.floor(k / size), 1, 1);
    }
  }, [body, size, mineral]);

  function changeSeed(next: number) {
    setSeed(Math.trunc(Math.max(0, Math.min(4294967295, next))));
    setCuts([]);
  }
  return createPortal(
    <dialog
      ref={dialog}
      className="atlas-asteroids"
      aria-labelledby="asteroid-title"
      onCancel={close}
    >
      <header>
        <button type="button" onClick={close}>
          <ArrowLeft aria-hidden size={18} /> Atlas
        </button>
        <h1 id="asteroid-title">Asteroid field</h1>
        <span>Local preview</span>
      </header>
      <div className="rock-stage">
        <canvas
          ref={canvas}
          aria-label="Asteroid preview. Drag to orbit and scroll to zoom. Click the rock to cut."
        />
        <div className="rock-caption">
          <strong>{shapes[shape]}</strong> · {width} m · {minerals[mineral]}
        </div>
        {error ? (
          <p role="alert">3D unavailable. Inspect the XY survey below.</p>
        ) : !body.columns ? (
          <p>Fully excavated. Undo a cut or reset the rock.</p>
        ) : null}
        <div className="rock-angle">
          <button
            aria-pressed={field}
            onClick={() => setField((value) => !value)}
          >
            <Boxes size={15} aria-hidden />
            Rubble
          </button>
          <button onClick={() => preview.current?.face(false)}>
            <Orbit size={15} aria-hidden />
            Orbit
          </button>
          <button onClick={() => preview.current?.face(true)}>
            <Grid2X2 size={15} aria-hidden />
            Plan
          </button>
        </div>
        <div className="rock-guide">
          Drag to orbit · Scroll to zoom ·{" "}
          {field ? "Click the central body to cut" : "Click to cut"}
        </div>
      </div>
      <aside>
        <h2>Body</h2>
        <div className="rock-row">
          {[16, 48].map((value) => (
            <button
              key={value}
              aria-pressed={size === value}
              onClick={() => {
                if (value !== size) {
                  setSize(value);
                  setCuts([]);
                }
              }}
            >
              {value === 16 ? "Small · 8 m" : "Large · 96 m"}
            </button>
          ))}
        </div>
        <label htmlFor="asteroid-shape">Silhouette</label>
        <select
          id="asteroid-shape"
          value={shape}
          onChange={(e) => {
            setShape(e.target.value as AsteroidShape);
            setCuts([]);
          }}
        >
          {Object.entries(shapes).map(([id, title]) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
        </select>
        <label htmlFor="asteroid-seed">Shape seed</label>
        <div className="rock-row">
          <input
            id="asteroid-seed"
            type="number"
            min={0}
            max={4294967295}
            value={seed}
            onChange={(e) => changeSeed(Number(e.target.value))}
          />
          <button
            aria-label="Randomize seed"
            onClick={() =>
              changeSeed(crypto.getRandomValues(new Uint32Array(1))[0])
            }
          >
            <Dices size={19} aria-hidden />
          </button>
        </div>
        <label htmlFor="asteroid-seam">Mineral preview</label>
        <select
          id="asteroid-seam"
          value={mineral}
          onChange={(e) => setMineral(e.target.value as AsteroidMineral)}
        >
          {Object.entries(minerals).map(([id, title]) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
        </select>
        <label htmlFor="asteroid-sun">
          <span>
            <Sun size={15} aria-hidden /> Sun angle
          </span>
          <output>{azimuth}°</output>
        </label>
        <input
          type="range"
          min="0"
          max="360"
          step="1"
          id="asteroid-sun"
          value={azimuth}
          onChange={(e) => setAzimuth(Number(e.target.value))}
        />
        <h2>Fracture test</h2>
        <div className="rock-row rock-fracture">
          {Object.entries(breaks).map(([id, title]) => (
            <button
              key={id}
              aria-pressed={fracture === id}
              onClick={() => setFracture(id as AsteroidFracture)}
            >
              {title}
            </button>
          ))}
          <button
            aria-label="Replay breakup"
            title="Replay breakup"
            disabled={body.fragments.length < 2}
            onClick={() => preview.current?.replay()}
          >
            <Play size={15} aria-hidden />
          </button>
        </div>
        <h2>XY survey</h2>
        <div className="rock-survey">
          <canvas
            ref={map}
            width={size}
            height={size}
            aria-label="Top-down survey of rock and mineral columns"
          />
          <dl aria-live="polite">
            <div>
              <dt>Rock cells</dt>
              <dd>{body.columns}</dd>
            </div>
            <div style={{ color: colors[mineral] }}>
              <dt>Mineral cells</dt>
              <dd>{body.deposits}</dd>
            </div>
            <div>
              <dt>Removed</dt>
              <dd>{body.excavated}</dd>
            </div>
            <div>
              <dt>Fragments</dt>
              <dd>{body.fragments.length}</dd>
            </div>
            <div>
              <dt>Triangles</dt>
              <dd>{(body.indices.length / 3).toLocaleString()}</dd>
            </div>
          </dl>
        </div>
        <h2>Excavation</h2>
        <label htmlFor="asteroid-cut">
          Cut diameter <output>{(diameter * width).toFixed(1)} m</output>
        </label>
        <input
          id="asteroid-cut"
          type="range"
          min={0.1}
          max={0.6}
          step={0.025}
          value={diameter}
          onChange={(e) => setDiameter(Number(e.target.value))}
        />
        <button
          className="rock-cut"
          disabled={
            complete ||
            cuts.some(
              (cut) => Math.hypot(cut.x, cut.y) + diameter <= cut.radius,
            )
          }
          onClick={() => cut(0, 0)}
        >
          <Pickaxe size={16} aria-hidden />
          Cut through centre
        </button>
        <div className="rock-row">
          <button
            disabled={!cuts.length}
            onClick={() => setCuts((previous) => previous.slice(0, -1))}
          >
            <Undo2 size={15} aria-hidden />
            Undo
          </button>
          <button disabled={!cuts.length} onClick={() => setCuts([])}>
            <RotateCcw size={15} aria-hidden />
            Reset cuts
          </button>
        </div>
        <p>
          {cuts.length === MAX_ASTEROID_CUTS
            ? "Cut limit reached. Undo or reset to continue. "
            : ""}
          Cuts remove whole columns. The survey shows original positions.
          Deposits and breakup are local to Atlas.
        </p>
      </aside>
    </dialog>,
    document.body,
  );
}
