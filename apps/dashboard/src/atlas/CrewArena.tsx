import { useEffect, useRef, useState } from "react";
import {
  Activity,
  Footprints,
  RotateCcw,
  SlidersHorizontal,
} from "lucide-react";
import { HANDHELD_DEFINITIONS } from "@sidereal/content/inventory";
import type { CharacterPreviewAppearance } from "@sidereal/render/character-preview";
import {
  arenaOutfitGroups,
  arenaOutfits,
  createTrainingStation,
  canCarryFlashlight,
  LANES,
  practiceItems,
  stores,
  storeItems,
  type Lane,
  type Reading,
  type TrainingStation,
} from "@sidereal/render/training-station";
import "./crew-arena.css";

export default function CrewArena({
  appearance,
  selected,
  changeItem,
}: {
  appearance: CharacterPreviewAppearance;
  selected: string;
  changeItem: (id: string) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const readout = useRef<HTMLSpanElement>(null);
  const stage = useRef<TrainingStation | null>(null);
  const [message, report] = useState("Loading crew…");
  const [combat, setCombat] = useState(false);
  const [crouching, setCrouch] = useState(false);
  const [secondaryHandOccupied, setFlashlight] = useState(false);
  const [pitch, setPitch] = useState(0.82);
  const [{ lane, revision }, jump] = useState<{ lane: Lane; revision: number }>(
    { lane: "Corridor", revision: 0 },
  );
  const [reading, reportRange] = useState<Reading>();
  const [paused, setPaused] = useState(
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const [rate, setRate] = useState(1);
  const targetRate = paused ? 0 : rate;
  const store = stores[reading?.near ?? -1];
  function choose(id: string) {
    changeItem(id);
    setCombat(true);
    canvas.current?.focus();
  }
  const item =
    practiceItems.get(selected) ??
    HANDHELD_DEFINITIONS.find((o) => o.id === selected);
  function reset(to: Lane) {
    if (to === "Range") {
      setCombat(true);
      if (!practiceItems.has(selected)) choose("compact-carbine");
    }
    jump((s) => ({ lane: to, revision: s.revision + 1 }));
    canvas.current?.focus();
  }
  const initial = useRef(appearance);
  useEffect(() => {
    const node = canvas.current!;
    try {
      stage.current = createTrainingStation(node, initial.current, {
        variant: "studio",
        report,
        reportRange,
        readout(text) {
          if (readout.current) readout.current.textContent = text;
        },
      });
    } catch {
      report("WebGL is unavailable.");
      return;
    }
    node.focus();
    return () => {
      stage.current?.dispose();
      stage.current = null;
    };
  }, []);
  useEffect(() => {
    stage.current?.configure(
      {
        selected,
        combat,
        crouching,
        pitch,
        lane,
        revision,
        targetRate,
        secondaryHandOccupied,
      },
      appearance,
    );
  }, [
    selected,
    combat,
    crouching,
    pitch,
    lane,
    revision,
    targetRate,
    secondaryHandOccupied,
    appearance,
  ]);
  return (
    <>
      <div className="arena-stage">
        <canvas
          ref={canvas}
          tabIndex={0}
          aria-label="Motion arena. WASD to move, Shift to sprint, V to toggle scoped combat."
          onPointerDown={(e) => {
            e.currentTarget.focus();
            stage.current?.pointer(e.clientX, e.clientY);
            if (e.button === 0 && combat) {
              e.currentTarget.setPointerCapture(e.pointerId);
              stage.current?.trigger(true);
            }
          }}
          onLostPointerCapture={() => stage.current?.trigger(false)}
          onPointerMove={(e) => stage.current?.pointer(e.clientX, e.clientY)}
          onKeyDown={(e) => {
            if (
              e.ctrlKey ||
              e.metaKey ||
              e.altKey ||
              ![
                "KeyW",
                "KeyA",
                "KeyS",
                "KeyD",
                "ShiftLeft",
                "ShiftRight",
                "KeyC",
                "KeyV",
                "KeyR",
                "KeyE",
              ].includes(e.code)
            )
              return;
            e.preventDefault();
            if (e.repeat) return;
            if (e.code === "KeyC") setCrouch((v) => !v);
            else if (e.code === "KeyV") setCombat((v) => !v);
            else if (e.code === "KeyE")
              stage.current?.use(
                choose,
                undefined,
                store?.model === "supply-crate",
              );
            else if (e.code === "KeyR") {
              if (combat && reading?.supply) stage.current?.reload();
              else reset(lane);
            } else stage.current?.keys.add(e.code);
          }}
          onBlur={() => stage.current?.blur()}
        />
        {message && <p role="status">{message}</p>}
        <div className="arena-stats">
          <Activity />
          <span ref={readout} />
        </div>
        {reading && (
          <div
            className="arena-actions"
            onClick={() => canvas.current?.focus()}
          >
            {reading.notice && <strong role="status">{reading.notice}</strong>}
            {store && (
              <div className="arena-store">
                <b>{store.label}</b>
                {store.model === "supply-crate" && (
                  <button
                    onClick={() => stage.current?.use(choose, undefined, true)}
                  >
                    E · Take spare ({reading.count})
                  </button>
                )}
                {"index" in store ? (
                  storeItems(store).map((id) => (
                    <button
                      key={id}
                      aria-pressed={selected === id}
                      onClick={() => stage.current?.use(choose, id)}
                    >
                      {practiceItems.get(id)!.name}
                    </button>
                  ))
                ) : (
                  <button onClick={() => stage.current?.use(choose)}>
                    E · Swap with {reading.outfit}
                  </button>
                )}
              </div>
            )}
            {combat && reading.supply && (
              <span>
                {item?.name} ·{" "}
                {reading.supply.reloading
                  ? "Reloading…"
                  : reading.supply.loaded +
                    " / " +
                    reading.supply.capacity}{" "}
                {reading.supply.supply === "ammo" ? "rounds" : "charge"} ·{" "}
                {reading.supply.reserve} spare
              </span>
            )}
          </div>
        )}
        <div className="arena-focus">
          Click the floor to resume keyboard controls
        </div>
      </div>
      <div
        className="wb-properties arena-settings"
        onClick={(e) => {
          if ((e.target as Element).closest("button")) canvas.current?.focus();
        }}
      >
        <h3>
          <Footprints />
          Start point
        </h3>
        <div className="wb-row arena-lanes">
          {(Object.keys(LANES) as Lane[]).map((name) => (
            <button
              key={name}
              aria-pressed={lane === name}
              onClick={() => reset(name)}
            >
              {name}
            </button>
          ))}
        </div>
        <button onClick={() => reset(lane)}>
          <RotateCcw /> Reset position
        </button>
        <h3>Practice range</h3>
        <div className="arena-hp">
          {reading?.hp.map((hp, i) => (
            <span key={i}>
              T{i + 1} · {hp} <meter min={0} max={100} value={hp} />
            </span>
          ))}
        </div>
        <div className="wb-row arena-motion">
          <button onClick={() => setPaused(!paused)}>
            {paused ? "Resume targets" : "Pause targets"}
          </button>
          <label>
            Speed
            <select
              aria-label="Target speed"
              value={rate}
              onChange={(e) => {
                setRate(Number(e.target.value));
                canvas.current?.focus();
              }}
            >
              {[0.5, 1, 1.5, 2].map((value) => (
                <option value={value} key={value}>
                  {value}×
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="wb-row">
          <button onClick={() => stage.current?.reset(false)}>
            Reset targets
          </button>
          <button onClick={() => stage.current?.reset(true)}>Restock</button>
        </div>
        <small>
          Walk up to a rack, crate or suit display to use it. Gear changes last
          for this session.
        </small>
        <h3>
          <SlidersHorizontal />
          Loadout &amp; stance
        </h3>
        <label>
          Armour &amp; clothing
          <select
            value={reading?.worn ?? "original"}
            disabled={!reading}
            onChange={(e) => {
              stage.current?.wear(e.target.value);
              canvas.current?.focus();
            }}
          >
            {arenaOutfitGroups.map((group) => (
              <optgroup label={group} key={group}>
                {arenaOutfits
                  .filter((o) => o.group === group)
                  .map(({ id, label }) => (
                    <option value={id} key={id}>
                      {label}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </label>
        <label>
          Held item
          <select
            value={selected}
            onChange={(e) => {
              changeItem(e.target.value);
              canvas.current?.focus();
            }}
          >
            <option value="">None</option>
            {[
              ...practiceItems.values(),
              ...HANDHELD_DEFINITIONS.filter(
                (d) => d.crewItemId && !practiceItems.has(d.id),
              ),
            ].map((d) => (
              <option value={d.id} key={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        {canCarryFlashlight(selected) && (
          <button
            aria-pressed={secondaryHandOccupied}
            onClick={() => {
              setFlashlight((v) => !v);
              setCombat(true);
              canvas.current?.focus();
            }}
          >
            Off-hand flashlight
          </button>
        )}
        <div className="wb-row">
          <button aria-pressed={combat} onClick={() => setCombat(!combat)}>
            Combat
          </button>
          <button
            aria-pressed={crouching}
            onClick={() => setCrouch(!crouching)}
          >
            Crouch
          </button>
        </div>
        <label>
          Camera angle · {Math.round((pitch * 180) / Math.PI)}°
          <input
            type="range"
            min={0.52}
            max={1.45}
            step={0.01}
            value={pitch}
            onChange={(e) => setPitch(+e.target.value)}
            onPointerUp={() => canvas.current?.focus()}
          />
        </label>
        <h3>Controls</h3>
        <dl>
          {[
            ["WASD", "Move"],
            ["Shift", "Sprint"],
            ["C", "Toggle crouch"],
            ["V", "Toggle scoped combat"],
            ["Cursor", "Turn in combat"],
            ["Wheel", "Zoom"],
            ["Click", "Fire in combat"],
            ["E", "Use nearby display"],
            ["R", combat && reading?.supply ? "Reload" : "Reset position"],
          ].map(([key, label]) => (
            <div key={key}>
              <dt>{label}</dt>
              <dd>
                <kbd>{key}</kbd>
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </>
  );
}
