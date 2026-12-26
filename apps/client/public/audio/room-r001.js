// One mono send, eight decorrelated paths, one stereo return. No sound
// source lives here. Silence in means silence out once the room has drained.
class RoomReturn extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      {
        name: "decay",
        defaultValue: 1,
        minValue: 0.15,
        maxValue: 4,
        automationRate: "k-rate",
      },
      {
        name: "damping",
        defaultValue: 0.2,
        minValue: 0,
        maxValue: 0.8,
        automationRate: "k-rate",
      },
      {
        name: "flutter",
        defaultValue: 0,
        minValue: 0,
        maxValue: 0.3,
        automationRate: "k-rate",
      },
    ];
  }
  constructor() {
    super();
    // Relatively prime lengths at 48 kHz. Cascaded all-pass diffusers prevent a
    // sharp transient from picking out any one of the longer paths.
    this.lines = [
      887, 1103, 1367, 1559, 1789, 2011, 2293, 2593, 139, 263, 439, 641, 811,
      947, 1009, 1213, 1597, 1799, 1907, 2111, 2203, 2251,
    ].map((n) => new Float32Array(Math.round((sampleRate * n) / 48000)));
    this.head = new Int32Array(this.lines.length);
    this.memory = new Float32Array(8);
    this.gain = new Float32Array(8);
    this.last = 0;
    this.left = 0;
    this.port.onmessage = ({ data }) => {
      if (data === "dispose") this.closed = true;
      else if (data === "clear") {
        for (const line of this.lines) line.fill(0);
        this.memory.fill(0);
        this.left = 0;
      }
    };
  }
  process(inputs, outputs, params) {
    if (this.closed) return false;
    const input = inputs[0][0],
      left = outputs[0][0],
      right = outputs[0][1];
    const lines = this.lines,
      p = this.head,
      b = this.memory,
      gain = this.gain;
    const decay = params.decay[0],
      damp = params.damping[0],
      flutter = params.flutter[0];
    if (this.last !== decay) {
      this.last = decay;
      // Allow for extra loss through the damping stage in long rooms.
      for (let i = 0; i < 8; i++)
        gain[i] = Math.pow(
          0.001,
          lines[i].length / (sampleRate * decay * (1 + (0.09 * decay) / 3)),
        );
    }
    const mix = Math.min(1, Math.max(0, (decay - 0.4) * 2));
    for (let j = 0; j < left.length; j++) {
      let a = input ? input[j] : 0;
      if (a !== 0) this.left = sampleRate * 4;
      if (this.left <= 0) continue;
      this.left--;
      let early = 0,
        middle = 0;
      for (let i = 8; i < lines.length; i++) {
        const line = lines[i],
          v = line[p[i]],
          k = i % 2 ? 0.63 : -0.57;
        const y = v - k * a;
        line[p[i]] = a + k * y;
        if (++p[i] === line.length) p[i] = 0;
        a = y;
        if (i === 11) early = a;
        else if (i === 17) middle = a;
      }
      a = early * (1 - 0.46 * mix) + mix * (0.54 * middle + 0.65 * a);
      for (let i = 0; i < 8; i++) {
        const x = lines[i][p[i]];
        b[i] = x + damp * (b[i] - x);
      }
      // A normalized Hadamard matrix scatters each return into every
      // other delay. The mid component anchors the image at the listener.
      const a0 = b[0] + b[1],
        a1 = b[0] - b[1],
        a2 = b[2] + b[3],
        a3 = b[2] - b[3];
      const a4 = b[4] + b[5],
        a5 = b[4] - b[5],
        a6 = b[6] + b[7],
        a7 = b[6] - b[7];
      const mid = (a0 - a2 + a4 - a6) * 0.31 + flutter * (b[6] - b[1]);
      const side = (a1 + a3 - a5 - a7) * 0.16;
      left[j] = mid + side;
      right[j] = mid - side;
      const scale = 0.35355339;
      lines[0][p[0]] = a + gain[0] * scale * (a0 + a2 + a4 + a6);
      lines[1][p[1]] = a + gain[1] * scale * (a1 + a3 + a5 + a7);
      lines[2][p[2]] = -a + gain[2] * scale * (a0 - a2 + a4 - a6);
      lines[3][p[3]] = a + gain[3] * scale * (a1 - a3 + a5 - a7);
      lines[4][p[4]] = -a + gain[4] * scale * (a0 + a2 - a4 - a6);
      lines[5][p[5]] = -a + gain[5] * scale * (a1 + a3 - a5 - a7);
      lines[6][p[6]] = a + gain[6] * scale * (a0 - a2 - a4 + a6);
      lines[7][p[7]] = -a + gain[7] * scale * (a1 - a3 - a5 + a7);
      for (let i = 0; i < 8; i++) if (++p[i] === lines[i].length) p[i] = 0;
    }
    return true;
  }
}
registerProcessor("sidereal-room", RoomReturn);
