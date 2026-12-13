import { useRef, useState } from "react";
import { channels } from "@sidereal/render/atlas-paint";
import {
  colourStrip,
  readPalette,
  styles,
  type AtlasPalette,
} from "../../atlas/finishes";

export function OrbitalFinish({
  value,
  change,
}: {
  value: AtlasPalette | undefined;
  change: (value: AtlasPalette | undefined) => void;
}) {
  const file = useRef<HTMLInputElement>(null);
  const [imported, setImported] = useState<AtlasPalette>();
  const [error, setError] = useState(false);
  const selected = value && value === imported ? "imported" : (value?.id ?? "");
  return (
    <div className="pf-finish" role="group" aria-label="Preview paint">
      <select
        aria-label="Preview finish"
        title="Preview finish · Does not change the ship theme"
        value={selected}
        onChange={(event) => {
          setError(false);
          const id = event.target.value;
          change(
            id === "imported" ? imported : styles.find((s) => s.id === id),
          );
        }}
      >
        <option value="">Default · Ship theme</option>
        {styles.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
        {imported && (
          <option value="imported">
            Imported · {styles.find((s) => s.id === imported.id)?.name}
          </option>
        )}
      </select>
      {value && (
        <span className="pf-swatch" aria-hidden="true">
          {channels.map((k) => (
            <i
              key={k}
              title={k + " " + value.dye[k]}
              style={{ backgroundColor: value.dye[k] }}
            />
          ))}
        </span>
      )}
      <input
        hidden
        ref={file}
        type="file"
        accept=".json,application/json,.png,image/png"
        aria-label="Atlas palette JSON"
        onChange={async (event) => {
          const f = event.target.files?.[0];
          event.target.value = "";
          if (!f) return;
          try {
            if (f.size > 256 * 1024) throw Error("Palette too large");
            const palette =
              f.type === "image/png"
                ? { ...(value ?? styles[0]), dye: await colourStrip(f) }
                : readPalette(await f.text());
            setImported(palette);
            change(palette);
            setError(false);
          } catch {
            setError(true);
          }
        }}
      />
      <button
        type="button"
        title="Choose Atlas JSON or a six-swatch PNG"
        onClick={() => file.current?.click()}
      >
        Import palette
      </button>
      {error && (
        <span role="alert">
          Choose Atlas JSON or a six-swatch PNG up to 256 KB
        </span>
      )}
    </div>
  );
}
