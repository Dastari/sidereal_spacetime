import { drawMachineSurface } from "./machine-surface";

const bytes = drawMachineSurface();
(self as unknown as Worker).postMessage(bytes, [bytes.buffer]);
