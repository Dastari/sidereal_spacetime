import {
  componentRaster,
  type PreviewRequest,
} from "./component-preview-raster";

let render: ReturnType<typeof componentRaster>;
self.onmessage = ({ data }: MessageEvent<PreviewRequest>) => {
  if (data.geometry) render = componentRaster(data.geometry);
  const pixels = render(data);
  self.postMessage(pixels, { transfer: [pixels.buffer] });
};
