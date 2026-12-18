import "./station.css";
import {
  PANEL_FLOORS,
  PANEL_WALLS,
  type PanelFinish,
} from "@sidereal/render/atlas-paint";

export function PanelControls({
  value,
  change,
}: {
  value: PanelFinish;
  change: (next: PanelFinish) => void;
}) {
  return (
    <section className="station-panels">
      <h3>Steel panels</h3>
      {(["floor", "wall"] as const).map((part) => (
        <label key={part}>
          {part === "floor" ? "Floor plating" : "Wall lining"}
          <select
            value={value[part]}
            onChange={(e) =>
              change({ ...value, [part]: Number(e.target.value) })
            }
          >
            {(part === "floor" ? PANEL_FLOORS : PANEL_WALLS).map(
              (label, index) => (
                <option key={label} value={index}>
                  {label}
                </option>
              ),
            )}
          </select>
        </label>
      ))}
      <label>
        <span>
          Surface wear <strong>{Math.round(value.wear * 100)}%</strong>
        </span>
        <input
          aria-label="Surface wear"
          type="range"
          min="0"
          max="100"
          value={Math.round(value.wear * 100)}
          onChange={(e) =>
            change({ ...value, wear: Number(e.target.value) / 100 })
          }
        />
      </label>
      <div>
        <span>Clean steel</span>
        <span>Rust &amp; grime</span>
      </div>
    </section>
  );
}
