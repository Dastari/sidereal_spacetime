/** Collections, tables, boards and record views of the canvas kit.
 *
 * `create*` holds scroll position, cursor and drafts; make one per place it
 * appears and call `draw` every paint. `draw*` keeps no state. Pass a new array
 * when data changes: layout, sorting and grouping are cached per array.
 * Painting helpers with common names stay in `paint.ts`. */
export {
  createScrollArea,
  type ScrollArea,
  type ScrollAreaOptions,
  type ScrollContent,
  type ScrollView,
} from "./scroll-area";
export type {
  CollectionStatus,
  DataBadge,
  DataGlyph,
  DataIcon,
  DataTone,
  ItemState,
} from "./paint";
export {
  drawListRow,
  drawRowContent,
  type ListRowContent,
  type ListRowProps,
  type RowAction,
} from "./list-row";
export type { CollectionProps } from "./collection";
export type { Selection, SelectionMode } from "./selection";
export {
  createMasonry,
  createVirtualGrid,
  createVirtualList,
  type MasonryProps,
  type VirtualGridProps,
  type VirtualListProps,
} from "./virtual-list";
export {
  createDataTable,
  type CellEdit,
  type DataTable,
  type DataTableProps,
} from "./data-table";
export {
  tableText,
  type CellContent,
  type CellEditor,
  type CellValue,
  type FilterField,
  type TableColumn,
  type TableDensity,
  type TableFilter,
  type TableSort,
  type TableState,
} from "./table-model";
export {
  createFilterBar,
  drawFilterChip,
  type FilterBarProps,
} from "./filter-bar";
export { drawPagination, type PaginationProps } from "./pagination";
export {
  createTree,
  moveTreeNodes,
  type TreeItem,
  type TreeMove,
  type TreeProps,
} from "./tree";
export { createAccordion, type AccordionSection } from "./accordion";
export {
  createSortableList,
  moveItem,
  type SortableListProps,
} from "./sortable-list";
export { createDrag, type Drag, type DropTarget } from "./drag";
export {
  drawDetailTile,
  drawFactList,
  factListHeight,
  type DetailTile,
  type Fact,
} from "./facts";
export {
  createActivityFeed,
  type ActivityFeedProps,
  type FeedEvent,
} from "./activity-feed";
export {
  createNotificationList,
  type NotificationItem,
  type NotificationListProps,
} from "./notification-list";
export {
  createConversationList,
  createMessageThread,
  type ConversationItem,
  type ConversationListProps,
  type MessageAuthor,
  type MessageThreadProps,
  type ThreadMessage,
} from "./messages";
export {
  createLeaderboard,
  type LeaderboardEntry,
  type LeaderboardProps,
} from "./leaderboard";
export {
  createKanban,
  moveKanbanCard,
  type KanbanCard,
  type KanbanColumn,
  type KanbanMove,
  type KanbanProps,
} from "./kanban";
export {
  createScheduler,
  type ScheduleBlock,
  type ScheduleChange,
  type ScheduleLane,
  type SchedulerProps,
  type ScheduleTask,
} from "./scheduler";
export {
  createChangeList,
  createTextDiff,
  diffLines,
  type ChangeItem,
  type ChangeListProps,
  type DiffLine,
  type TextDiffProps,
} from "./diff-view";
export {
  createNodeCanvas,
  type GraphEnd,
  type GraphLink,
  type GraphNode,
  type GraphNodeState,
  type GraphPort,
  type GraphPositions,
  type NodeCanvasProps,
} from "./node-canvas";
export {
  createPivotGrid,
  type PivotCell,
  type PivotProps,
  type PivotTotal,
} from "./pivot-grid";
export {
  drawMilestones,
  drawQuestSteps,
  type Milestone,
  type MilestonesProps,
  type QuestState,
  type QuestStep,
} from "./milestone-track";
export {
  createPropertyGrid,
  type PropertyField,
  type PropertyGridProps,
  type PropertyGroup,
} from "./property-grid";
export { createRecordPane, type RecordPaneProps } from "./record-pane";
export {
  createMapView,
  drawNorth,
  fitShape,
  MAP_PAPER,
  type MapArea,
  type MapCamera,
  type MapFrame,
  type MapLine,
  type MapMark,
  type MapScene,
  type MapView,
  type MapViewProps,
} from "./map-view";
export { ageText, clockText, dateText, dayText } from "./time-text";
