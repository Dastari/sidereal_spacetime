/** Charts, meters and instruments. See `gallery.ts` for a specimen of each.
 *
 * `create*` holds zoom, legend and reading position; make one per place it
 * appears and call `draw(rect, props)` every paint. `draw*` keeps no state. */
export {
  seriesColors,
  sequentialColors,
  divergingColors,
  seriesStyle,
  toneColor,
  toneWord,
  vitalColors,
  drawMarker,
  drawToneGlyph,
  type MarkerShape,
  type Tone,
} from "./colors";
export {
  formatAge,
  formatDuration,
  formatPercent,
  formatTime,
  type ValueFormat,
} from "./format";
export {
  createEase,
  createLiveSeries,
  downsample,
  envelope,
  histogram,
  type Bins,
  type LiveSeries,
} from "./sample";
export type { Domain } from "./scale";
export type { ChartBase, ChartState, LegendItem, Tip, TipRow } from "./frame";
export {
  createCartesianChart,
  createChartGroup,
  type Annotation,
  type CartesianChart,
  type CartesianProps,
  type ChartGroup,
  type ChartSeries,
  type ReferenceBand,
  type ReferenceLine,
  type SeriesKind,
  type ValueAxis,
  type XAxis,
} from "./cartesian";
export {
  createBarChart,
  createHeatmap,
  createScatterChart,
  createTimeline,
  type BarChartProps,
  type BarRow,
  type HeatmapProps,
  type ScatterGroup,
  type ScatterProps,
  type TimelineProps,
  type TimelineSpan,
} from "./marks";
export {
  createFunnelChart,
  createSankeyChart,
  createTreemap,
  type FunnelProps,
  type SankeyProps,
  type TreemapProps,
} from "./flow";
export type { FlowLink, FlowNode, TreeNode } from "./hierarchy";
export {
  createPieChart,
  createPolarPlot,
  createRadarChart,
  createRadialBarChart,
  createSunburst,
  type PieProps,
  type PolarProps,
  type RadarProps,
  type RadialBarProps,
  type SunburstProps,
} from "./radial";
export {
  createSignalScope,
  drawBullet,
  drawSparkline,
  type BulletProps,
  type ScopeProps,
  type SparklineOptions,
} from "./spark";
export {
  drawCapacityBar,
  drawLevelScale,
  drawMeter,
  drawMeterBar,
  drawBalance,
  drawMeterCell,
  drawMeterStack,
  drawMilestoneTrack,
  drawProgress,
  levelTone,
  meterText,
  type CapacityProps,
  type LevelLimits,
  type LevelScaleProps,
  type MeterProps,
  type MilestoneProps,
  type ProgressProps,
} from "./meters";
export {
  drawArcGauge,
  drawBattery,
  drawCountdown,
  drawRing,
  drawSignal,
  drawTank,
  type ArcGaugeProps,
  type BatteryProps,
  type CountdownProps,
  type GaugeZone,
  type RingProps,
  type SignalProps,
  type TankProps,
} from "./gauges";
export {
  drawAttitude,
  drawCompassTape,
  headingDelta,
  type AttitudeProps,
  type CompassTapeProps,
} from "./instruments";
export {
  drawHeroStat,
  drawKpiRow,
  drawStatTile,
  type HeroProps,
  type MetricProps,
} from "./tiles";
