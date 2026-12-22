export {
  useCreateCompositionComponent,
  useDeleteCompositionComponent,
  useUpdateCompositionComponent,
} from "./api/composition-components";
export { useEnsureServerComposition, useServerComposition } from "./api/server-composition";
export { useExecutePageNodeCommandBatch, useExecutePageNodeCommands } from "./api/page-node-commands";
export { useAuthoringAssetJsons, useUploadAuthoringAsset } from "./api/authoring-assets";
export { useCompositionAuthoringSnapshot } from "./api/get-composition-authoring-snapshot";
export { useCompositionPlacementPage, useCompositionPlacements } from "./api/composition-placements";
export { flowBookNavigationQueryOptions, useFlowBookNavigation } from "./api/get-flow-book-navigation";
export { useNpcCapabilities } from "./api/get-npc-capabilities";
export {
  type ResourcePackBuildView,
  useLatestResourcePackBuild,
  useResourcePackBuilds,
} from "./api/get-resource-pack-builds";
export { useServerWorldCatalog } from "./api/get-server-world-catalog";
export { invalidateAuthoringWrite, invalidateServerItemRefs } from "./api/invalidate";
export { usePublishServerRuntime } from "./api/publish-server-runtime";
export { useSaveCompositionUnit } from "./api/save-composition-unit";

export { AuthoringServerProvider, useAuthoringServer } from "./session/authoring-server-provider";

export { type CompositionSaveUnitInput } from "./save-units/contract";

export {
  canonicalPolygon,
  deletePolygonVertex,
  insertPolygonMidpoint,
  isPolygonContained,
  movePolygonVertex,
  parentRegionOptions,
  polygonBounds,
  polygonsInHitOrder,
  type PolygonVertex,
  validatePolygon,
} from "./world-model/domain/geometry";
export {
  CHARACTERS,
  clampCount,
  crowdDefaults,
  type CrowdDefaults,
  DEFAULT_GOAL,
  DEFAULT_NAMEPLATE,
  DEFAULT_PATROL_ROUTE,
  type Equipment,
  type EquipSlot,
  HOTBAR_SIZE,
  inhabitantName,
  type Inventory,
  INVENTORY_SIZE,
  inventoryAt,
  isCustomised,
  MOVEMENTS,
  type Nameplate,
  NAMEPLATE_COLORS,
  NAMEPLATE_MAX_LINES,
  type NameplateColor,
  type Override,
  type OverridePatch,
  type PatrolPoint,
  type PatrolRoute,
  type Pose,
  POSES,
  readEquipment,
  readGoal,
  readInventory,
  readOverrides,
  readPatrolRoute,
  setInventorySlot,
  SPEEDS,
} from "./world-model/domain/inhabitant";
export {
  DEFAULT_NPC_POINT,
  DEFAULT_POI,
  DEFAULT_SPAWN,
  NPC_MOVEMENTS,
  type NpcMovement,
  type NpcPointSettings,
  POI_DISPLAYS,
  POI_SOUNDS,
  type PoiDisplay,
  type PoiSettings,
  type PoiSound,
  readNpcPoint,
  readPoi,
  readSpawn,
  type SpawnSettings,
  YAW_CHOICES,
} from "./world-model/domain/marker";
export {
  DEFAULT_FLAGS,
  EMPTY_MAP,
  type MapMarker,
  mapYawToSvgRotation,
  type MapZone,
  normalizeWorldMap,
  type RegionBehaviorLayout,
  regionPresetFlags,
  regionPresetKind,
  regionPresetSelection,
  type Tool,
  type ToolSpec,
  type WorldMap,
  type ZoneKind,
  type ZoneModule,
} from "./world-model/domain/model";
export {
  initialPickerCenter,
  panPointPickerView,
  pickedBlock,
  POINT_PICKER_SPAN,
  pointPickerGridStep,
  type PointPickerView,
  pointPickerViewBox,
  type WorldBox,
  zoomPointPickerView,
} from "./world-model/domain/point-picker-view";
export {
  clampMapViewportSpan,
  FOCUS_MAP_VIEWPORT_SPAN,
  type MapViewport,
  pinchViewport,
  zoomMapViewportAtPoint,
} from "./world-model/domain/viewport";
export {
  npcPageMarker,
  npcPlacementMapPath,
  npcPointSettings,
  withPageCharacter,
} from "./world-model/npc-page-character";
export {
  populationPageLabel,
  populationPageOf,
  populationPageSaveInput,
  type PopulationRegion,
} from "./world-model/population-page";
export {
  normalizeWorldMapUrlState,
  parseWorldMapUrlState,
  worldMapHref,
  type WorldMapUrlCamera,
  type WorldMapUrlSelection,
  type WorldMapUrlState,
} from "./world-model/world-map-url";
export { resolvePlacementWorldKey } from "./world-model/world-placement";

export { flowBookHref, flowBookNodeHref } from "./flow/flow-book-navigation";
export {
  presentationForRegionModule,
  type RegionModuleFact,
  type RegionModuleFactIcon,
  summarizeRegionModule,
} from "./flow/flow-node-presentation";

export { AuthoringPickerDialog, type AuthoringPickerItem } from "./components/authoring-picker-dialog";
export { NpcGoalPanel } from "./components/npc-goal-panel";
export { NpcHeadAvatar, NpcHeadImage } from "./components/npc-head/npc-head-image";
export {
  DEFAULT_NPC_HEAD,
  liveNpcHeadSource,
  type NpcHeadImageValue,
  npcHeadSource,
  type NpcHeadSource,
} from "./components/npc-head/npc-head-source";
export { useNpcHead, useResolvedNpcHead } from "./components/npc-head/use-npc-head";
export { buildInitialValue } from "./components/schema-form/model";
export { useWorldDisplayName } from "./components/use-world-display-name";
export { SchemaForm } from "./components/schema-form/schema-form";
export { Field, Segmented, ToggleRow } from "./components/sheet-parts";

export { type PortImplementations, providePorts } from "./ports/provide-ports";
export {
  type NpcOrientationPreviewProps,
  NpcOrientationPreviewProvider,
  type NpcPointMovementControlsProps,
  NpcPointMovementControlsProvider,
  type NpcPointMovementValue,
  useNpcOrientationPreview,
  useNpcPointMovementControls,
} from "./ports/npc-controls";
export { type PointPickerProps, PointPickerProvider, usePointPicker } from "./ports/point-picker";
export {
  type RegionModuleConfigProps,
  RegionModuleConfigProvider,
  useRegionModuleConfig,
} from "./ports/region-module-config";
