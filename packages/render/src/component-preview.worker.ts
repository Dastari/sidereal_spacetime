import {
  componentRaster,
  type PreviewRequest,
} from "./component-preview-raster";

let render: ReturnType<typeof componentRaster> | undefined;
self.onmessage = ({
  data,
}: MessageEvent<(PreviewRequest & { selection: number }) | null>) => {
  if (!data) {
    render = undefined;
    return;
  }
  if (data.geometry) render = componentRaster(data.geometry);
  if (!render) return;
  const pixels = render(data);
  self.postMessage(
    { selection: data.selection, pixels },
    { transfer: [pixels.buffer] },
  );
};
