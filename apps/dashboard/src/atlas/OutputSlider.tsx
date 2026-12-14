import { useState } from "react";
import type { Playback } from "@sidereal/render/atlas";

export function OutputSlider({
  controls,
  channel,
  draw,
}: {
  controls: Playback;
  channel: "load" | "thrust";
  draw?: () => void;
}) {
  const name = channel === "load" ? "Reactor load" : "Thrust";
  const [value, setValue] = useState(() =>
    Math.round((controls[channel] ?? (channel === "load" ? 0.25 : 1)) * 100),
  );
  return (
    <label className="at-output" data-channel={channel}>
      {name}
      <input
        aria-label={name}
        type="range"
        min={0}
        max={100}
        value={value}
        aria-valuetext={value + "%"}
        onChange={(e) => {
          setValue(e.target.valueAsNumber);
          controls[channel] = e.target.valueAsNumber / 100;
          draw?.();
        }}
      />
      <output>{value}%</output>
    </label>
  );
}
