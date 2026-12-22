import { FlowPageExtensionCatalogRegistry } from "engine/modules/authoring/ports/flow-page-extension-catalog.port.ts";
import { FlowPageExtensionCatalogQueryDto } from "engine/modules/authoring/dtos/flow-page-extension-catalog.dto.ts";
import { NodeInspectionService } from "engine/modules/authoring/services/node-inspection.service.ts";
import { NodeListQueryDto } from "engine/modules/authoring/dtos/node-inspection.dto.ts";
import { PageNodeCommandDto, PageNodeCommandBatchDto } from "engine/modules/authoring/dtos/page-node-command.dto.ts";
import { ItemMechanicPresetService } from "engine/modules/authoring/services/item-mechanic-preset.service.ts";
import { ItemRecipePreflightService } from "engine/modules/authoring/services/item-recipe-preflight.service.ts";
import {
  GuidedItemRecipePreflightDto,
  ItemMechanicPresetPreflightDto,
} from "engine/modules/authoring/dtos/custom-item.dto.ts";
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { CompositionItemRefService } from "engine/modules/authoring/services/composition-item-ref.service.ts";
import { ScenarioService } from "engine/modules/authoring/services/scenario.service.ts";
import { AssetService } from "engine/modules/authoring/services/asset.service.ts";
import { LibraryDefinitionService } from "engine/modules/authoring/services/library-definition.service.ts";
import { ServerCompositionService } from "engine/modules/authoring/services/server-composition.service.ts";
import { CompositionComponentService } from "engine/modules/authoring/services/composition-component.service.ts";
import { PlacementService } from "engine/modules/authoring/services/placement.service.ts";
import { CompositionScenarioRefService } from "engine/modules/authoring/services/composition-scenario-ref.service.ts";
import { PublishCaptureService } from "engine/modules/authoring/services/publish-capture.service.ts";
import { CompositionSaveUnitService } from "engine/modules/authoring/services/composition-save-unit.service.ts";
import { CompositionAuthoringSnapshotService } from "engine/modules/authoring/services/composition-authoring-snapshot.service.ts";
import { FocusedAuthoringService } from "engine/modules/authoring/services/focused-authoring.service.ts";
import { NpcPageIndexService } from "engine/modules/authoring/services/npc-page-index.service.ts";
import { ContentKindRegistry } from "engine/modules/authoring/schemas/content-kind.registry.ts";
import { ModuleRegistry } from "engine/modules/authoring/modules/module.registry.ts";
import { CatalogUnlockService } from "engine/modules/authoring/services/catalog-unlock.service.ts";
import {
  CreateDefinitionDto,
  CreateScenarioDto,
  UpdateDefinitionDto,
  UpdateScenarioDto,
} from "engine/modules/authoring/dtos/authoring.dto.ts";
import {
  CreateLibraryDefinitionDto,
  UpdateLibraryDefinitionDto,
  UpdateLibraryDefinitionMetadataDto,
} from "engine/modules/authoring/dtos/library-definition.dto.ts";
import {
  CreateCompositionComponentDto,
  UpdateCompositionComponentDto,
  UpdateCompositionComponentMetadataDto,
} from "engine/modules/authoring/dtos/composition-component.dto.ts";
import {
  CompositionComponentPageQueryDto,
  FlowVariableDetailQueryDto,
  FlowVariableUsageQueryDto,
  FlowVariablesQueryDto,
  QuestFlowProjectionQueryDto,
} from "engine/modules/authoring/dtos/composition-component-page.dto.ts";
import {
  CreatePlacementDto,
  UpdatePlacementDto,
  UpdatePlacementMetadataDto,
} from "engine/modules/authoring/dtos/placement.dto.ts";
import { PlacementPageQueryDto } from "engine/modules/authoring/dtos/placement-page.dto.ts";
import { CreateCompositionScenarioRefDto } from "engine/modules/authoring/dtos/composition-scenario-ref.dto.ts";
import { SaveCompositionUnitDto } from "engine/modules/authoring/dtos/composition-save-unit.dto.ts";
import { TenantAdminGuard, TenantGuard } from "engine/modules/tenancy";
import {
  CreateCustomItemDto,
  CreateCustomItemImportDto,
  CustomItemPageQueryDto,
  UpdateCustomItemDto,
} from "engine/modules/authoring/dtos/custom-item.dto.ts";

/**
 * The authoring surface — `api/tenants/authoring/*` (ADR-0014, sprint 02).
 *
 * ## The route that makes the whole model work
 *
 * `GET .../kinds` publishes every registered content kind as JSON Schema. The web app builds
 * a form from it, so a kind added on the engine appears in the UI on the next page load with
 * no frontend code. It carries no tenant data — it is the same for everyone — so for the
 * isolation fence it is a `COLLECTION_ROUTE`, not a probed resource.
 *
 * ## Guards, mirroring the rest of the tenant surface
 *
 * `TenantGuard` refuses a caller with no resolved tenant; every route — read and write —
 * is then open to any member of the tenant unless a route adds a stricter guard. Existing
 * general content authoring remains operational tenant work; the focused projection routes
 * added for narrow editor sessions use `TenantAdminGuard` because they expose coherent
 * authoring-owner state rather than the general member surface.
 * No route accepts a tenant id in its body — scope comes from the frame (ADR-0007).
 */
@ApiTags("Authoring")
@Controller("api/tenants/authoring")
@UseGuards(TenantGuard)
export class AuthoringController {
  constructor(
    private readonly scenarios: ScenarioService,
    private readonly itemRefs: CompositionItemRefService,
    private readonly assets: AssetService,
    private readonly itemPresets: ItemMechanicPresetService,
    private readonly flowPageExtensionCatalog: FlowPageExtensionCatalogRegistry,
    private readonly itemRecipes: ItemRecipePreflightService,
    private readonly libraryDefinitions: LibraryDefinitionService,
    private readonly serverCompositions: ServerCompositionService,
    private readonly compositionComponents: CompositionComponentService,
    private readonly placements: PlacementService,
    private readonly compositionScenarioRefs: CompositionScenarioRefService,
    private readonly publishCapture: PublishCaptureService,
    private readonly saveUnits: CompositionSaveUnitService,
    private readonly compositionSnapshots: CompositionAuthoringSnapshotService,
    private readonly focusedAuthoring: FocusedAuthoringService,
    private readonly npcPages: NpcPageIndexService,
    private readonly nodeInspection: NodeInspectionService,
    private readonly kinds: ContentKindRegistry,
    private readonly modules: ModuleRegistry,
    private readonly unlocks: CatalogUnlockService,
  ) {}

  // ---- the registries ----------------------------------------------------

  @Get("kinds")
  listKinds() {
    return this.kinds.describe();
  }

  /**
   * The module palette — every registered behaviour, as JSON Schema. Like `kinds`, it is the
   * same for every tenant and carries no tenant data, so the isolation fence treats it as a
   * `COLLECTION_ROUTE`, not a probed resource. This is what makes "moduli illimitati" real: a
   * module registered on the engine appears in the web palette on the next load, no UI code.
   */
  @Get("modules")
  listModules() {
    return this.modules.describe();
  }

  /**
   * Every Gesture clip with the packs that lock it for the frame's tenant (Sprint 150): the picker
   * lists a locked clip beside its pack instead of hiding it. Id-less, like the registries.
   */
  @Get("gesture-clips")
  listGestureClips() {
    return this.unlocks.gestureClips();
  }

  // ---- scenarios ---------------------------------------------------------

  @Get("scenarios")
  listScenarios() {
    return this.scenarios.list();
  }

  @Post("scenarios")
  createScenario(@Body() dto: CreateScenarioDto) {
    return this.scenarios.create(dto);
  }

  @Get("scenarios/:id")
  getScenario(@Param("id", ParseUUIDPipe) id: string) {
    return this.scenarios.getOrThrow(id).then((s) => ({
      id: s.id,
      slug: s.slug,
      title: s.title,
      description: s.description,
      createdAt: s.createdAt.toISOString(),
      updatedAt: s.updatedAt.toISOString(),
    }));
  }

  @Patch("scenarios/:id")
  updateScenario(@Param("id", ParseUUIDPipe) id: string, @Body() dto: UpdateScenarioDto) {
    return this.scenarios.update(id, dto);
  }

  @Delete("scenarios/:id")
  async deleteScenario(@Param("id", ParseUUIDPipe) id: string) {
    await this.scenarios.delete(id);
    return { deleted: true };
  }

  // ---- definitions -------------------------------------------------------

  @Get("servers/:serverId/composition")
  getServerComposition(@Param("serverId", ParseUUIDPipe) serverId: string) {
    return this.serverCompositions.get(serverId);
  }

  @Post("servers/:serverId/composition")
  @HttpCode(200)
  async ensureServerComposition(
    @Param("serverId", ParseUUIDPipe) serverId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.serverCompositions.ensure(serverId);
    res.status(result.created ? 201 : 200);
    return result.composition;
  }

  @Get("library-definitions")
  listLibraryDefinitions(@Query("kind") kind?: string) {
    return this.libraryDefinitions.list(kind);
  }

  @Post("library-definitions")
  createLibraryDefinition(@Body() dto: CreateLibraryDefinitionDto) {
    return this.libraryDefinitions.create(dto);
  }

  @Get("servers/:serverId/items")
  listServerItems(@Param("serverId", ParseUUIDPipe) serverId: string) {
    return this.itemRefs.list(serverId);
  }

  @Put("servers/:serverId/items/:itemId")
  @UseGuards(TenantAdminGuard)
  addServerItem(@Param("serverId", ParseUUIDPipe) serverId: string, @Param("itemId", ParseUUIDPipe) itemId: string) {
    return this.itemRefs.add(serverId, itemId);
  }

  @Delete("servers/:serverId/items/:itemId")
  @UseGuards(TenantAdminGuard)
  removeServerItem(@Param("serverId", ParseUUIDPipe) serverId: string, @Param("itemId", ParseUUIDPipe) itemId: string) {
    return this.itemRefs.remove(serverId, itemId);
  }

  @Get("servers/:serverId/flow-page-extension-catalog")
  extensionNodesForFlowPage(
    @Param("serverId", ParseUUIDPipe) serverId: string,
    @Query() query: FlowPageExtensionCatalogQueryDto,
  ) {
    return this.flowPageExtensionCatalog.catalog(serverId, query);
  }

  @Get("servers/:serverId/item-mechanic-presets")
  itemMechanicCatalog(@Param("serverId", ParseUUIDPipe) serverId: string) {
    return this.itemPresets.catalog(serverId);
  }

  @Post("servers/:serverId/item-mechanic-presets/preflight")
  @HttpCode(200)
  preflightItemMechanics(
    @Param("serverId", ParseUUIDPipe) serverId: string,
    @Body() dto: ItemMechanicPresetPreflightDto,
  ) {
    return this.itemPresets.preflight(serverId, dto);
  }

  @Post("servers/:serverId/item-recipes/preflight")
  @HttpCode(200)
  preflightItemRecipe(@Param("serverId", ParseUUIDPipe) serverId: string, @Body() dto: GuidedItemRecipePreflightDto) {
    return this.itemRecipes.preflight(serverId, dto);
  }

  @Get("items")
  listCustomItems(@Query() query: CustomItemPageQueryDto) {
    return this.libraryDefinitions.listCustomItems(query);
  }

  @Post("items")
  @UseGuards(TenantAdminGuard)
  createCustomItem(@Body() dto: CreateCustomItemDto) {
    return this.libraryDefinitions.createCustomItem(dto);
  }

  @Post("items/import")
  @UseGuards(TenantAdminGuard)
  importCustomItems(@Body() dto: CreateCustomItemImportDto) {
    return this.libraryDefinitions.importCustomItems(dto);
  }

  @Patch("items/:id")
  @UseGuards(TenantAdminGuard)
  updateCustomItem(@Param("id", ParseUUIDPipe) id: string, @Body() dto: UpdateCustomItemDto) {
    return this.libraryDefinitions.updateCustomItem(id, dto);
  }

  @Get("library-definitions/:id")
  getLibraryDefinition(@Param("id", ParseUUIDPipe) id: string) {
    return this.libraryDefinitions.get(id);
  }

  @Patch("library-definitions/:id")
  updateLibraryDefinition(@Param("id", ParseUUIDPipe) id: string, @Body() dto: UpdateLibraryDefinitionDto) {
    return this.libraryDefinitions.update(id, dto);
  }

  @Patch("library-definitions/:id/metadata")
  updateLibraryDefinitionMetadata(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateLibraryDefinitionMetadataDto,
  ) {
    return this.libraryDefinitions.updateMetadata(id, dto);
  }

  @Post("library-definitions/:id/archive")
  @HttpCode(200)
  archiveLibraryDefinition(@Param("id", ParseUUIDPipe) id: string) {
    return this.libraryDefinitions.archive(id);
  }

  @Post("library-definitions/:id/restore")
  @HttpCode(200)
  restoreLibraryDefinition(@Param("id", ParseUUIDPipe) id: string) {
    return this.libraryDefinitions.restore(id);
  }

  @Get("compositions/:compositionId/components")
  listCompositionComponents(
    @Param("compositionId", ParseUUIDPipe) compositionId: string,
    @Query("includeDeleted") includeDeleted?: string,
    @Query("kind") kind?: string,
  ) {
    return this.compositionComponents.list(compositionId, includeDeleted === "true", kind);
  }

  @Get("compositions/:compositionId/snapshot")
  getCompositionSnapshot(@Param("compositionId", ParseUUIDPipe) compositionId: string) {
    return this.compositionSnapshots.get(compositionId);
  }

  @Get("compositions/:compositionId/conversations/:conversationId")
  @UseGuards(TenantAdminGuard)
  getConversationProjection(
    @Param("compositionId", ParseUUIDPipe) compositionId: string,
    @Param("conversationId") conversationId: string,
  ) {
    return this.focusedAuthoring.conversation(compositionId, conversationId);
  }

  @Get("compositions/:compositionId/conversation-context")
  @UseGuards(TenantAdminGuard)
  getConversationContext(
    @Param("compositionId", ParseUUIDPipe) compositionId: string,
    @Query("worldKey") worldKey = "world",
  ) {
    return this.focusedAuthoring.conversationContext(compositionId, worldKey);
  }

  @Get("compositions/:compositionId/npc-profiles")
  @UseGuards(TenantAdminGuard)
  getNpcProfileProjection(
    @Param("compositionId", ParseUUIDPipe) compositionId: string,
    @Query("worldKey") worldKey = "world",
    @Query("resourceKey") resourceKey?: string,
  ) {
    return this.focusedAuthoring.npcProfile(compositionId, worldKey, resourceKey);
  }

  @Get("compositions/:compositionId/scoped-flows/:ownerHandle")
  @UseGuards(TenantAdminGuard)
  getScopedFlowProjection(
    @Param("compositionId", ParseUUIDPipe) compositionId: string,
    @Param("ownerHandle") ownerHandle: string,
    @Query("worldKey") worldKey = "world",
    @Query("scope") scope?: string,
  ) {
    return this.focusedAuthoring.scopedFlow(compositionId, ownerHandle, worldKey, scope);
  }

  @Get("compositions/:compositionId/flow-book")
  getFlowBookProjection(
    @Param("compositionId", ParseUUIDPipe) compositionId: string,
    @Query("pageId") pageId?: string,
    @Query("navigation") navigation?: string,
  ) {
    return navigation === "1"
      ? this.focusedAuthoring.flowBookNavigation(compositionId)
      : this.focusedAuthoring.flowBook(compositionId, pageId);
  }

  @Get("compositions/:compositionId/npc-pages")
  listNpcPages(@Param("compositionId", ParseUUIDPipe) compositionId: string) {
    return this.npcPages.list(compositionId);
  }

  @Get("compositions/:compositionId/flow-book/quests")
  getQuestFlowProjection(
    @Param("compositionId", ParseUUIDPipe) compositionId: string,
    @Query() query: QuestFlowProjectionQueryDto,
  ) {
    return this.focusedAuthoring.questFlow(compositionId, query.mode);
  }

  @Get("compositions/:compositionId/flow-book/variables")
  getFlowVariables(
    @Param("compositionId", ParseUUIDPipe) compositionId: string,
    @Query() query: FlowVariablesQueryDto,
  ) {
    return this.focusedAuthoring.flowVariables(compositionId, query);
  }

  @Get("compositions/:compositionId/components/page")
  pageCompositionComponents(
    @Param("compositionId", ParseUUIDPipe) compositionId: string,
    @Query() query: CompositionComponentPageQueryDto,
  ) {
    return this.compositionComponents.page(compositionId, query);
  }

  @Post("compositions/:compositionId/components")
  createCompositionComponent(
    @Param("compositionId", ParseUUIDPipe) compositionId: string,
    @Body() dto: CreateCompositionComponentDto,
  ) {
    return this.compositionComponents.create(compositionId, dto);
  }

  @Get("compositions/:compositionId/pages/:pageId/nodes")
  listPageNodes(
    @Param("compositionId", ParseUUIDPipe) compositionId: string,
    @Param("pageId", ParseUUIDPipe) pageId: string,
    @Query() query: NodeListQueryDto,
  ) {
    return this.nodeInspection.list(compositionId, pageId, query);
  }

  @Get("compositions/:compositionId/pages/:pageId/nodes/:nodeId")
  inspectPageNode(
    @Param("compositionId", ParseUUIDPipe) compositionId: string,
    @Param("pageId", ParseUUIDPipe) pageId: string,
    @Param("nodeId") nodeId: string,
  ) {
    return this.nodeInspection.inspect(compositionId, pageId, nodeId);
  }

  @Post("compositions/:compositionId/node-commands")
  @UseGuards(TenantAdminGuard)
  @HttpCode(200)
  executeNodeCommands(@Param("compositionId", ParseUUIDPipe) compositionId: string, @Body() dto: PageNodeCommandDto) {
    return this.saveUnits.executeNodeCommands(compositionId, dto);
  }

  @Post("compositions/:compositionId/node-command-batches")
  @UseGuards(TenantAdminGuard)
  @HttpCode(200)
  executeNodeCommandBatch(
    @Param("compositionId", ParseUUIDPipe) compositionId: string,
    @Body() dto: PageNodeCommandBatchDto,
  ) {
    return this.saveUnits.executeNodeCommandBatch(compositionId, dto);
  }

  @Post("compositions/:compositionId/save-unit")
  @HttpCode(200)
  saveCompositionUnit(
    @Param("compositionId", ParseUUIDPipe) compositionId: string,
    @Body() dto: SaveCompositionUnitDto,
  ) {
    return this.saveUnits.save(compositionId, dto);
  }

  @Get("components/:id")
  getCompositionComponent(@Param("id", ParseUUIDPipe) id: string, @Query() query: FlowVariableDetailQueryDto) {
    return query.includeUsages || query.focused
      ? this.focusedAuthoring.flowVariableDetail(id, query)
      : this.compositionComponents.get(id);
  }

  @Get("components/:id/usages")
  getCompositionComponentUsages(@Param("id", ParseUUIDPipe) id: string, @Query() query: FlowVariableUsageQueryDto) {
    return this.focusedAuthoring.flowVariableUsages(id, query);
  }

  @Patch("components/:id")
  updateCompositionComponent(@Param("id", ParseUUIDPipe) id: string, @Body() dto: UpdateCompositionComponentDto) {
    return this.compositionComponents.update(id, dto);
  }

  @Patch("components/:id/metadata")
  updateCompositionComponentMetadata(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateCompositionComponentMetadataDto,
  ) {
    return this.compositionComponents.updateMetadata(id, dto);
  }

  @Delete("components/:id")
  deleteCompositionComponent(@Param("id", ParseUUIDPipe) id: string) {
    return this.compositionComponents.delete(id);
  }

  @Post("components/:id/restore")
  @HttpCode(200)
  restoreCompositionComponent(@Param("id", ParseUUIDPipe) id: string) {
    return this.compositionComponents.restore(id);
  }

  @Get("compositions/:compositionId/placements")
  listPlacements(
    @Param("compositionId", ParseUUIDPipe) compositionId: string,
    @Query("includeDeleted") includeDeleted?: string,
  ) {
    return this.placements.list(compositionId, includeDeleted === "true");
  }

  @Get("compositions/:compositionId/placements/page")
  pagePlacements(@Param("compositionId", ParseUUIDPipe) compositionId: string, @Query() query: PlacementPageQueryDto) {
    return this.placements.page(compositionId, query);
  }

  @Post("compositions/:compositionId/placements")
  createPlacement(@Param("compositionId", ParseUUIDPipe) compositionId: string, @Body() dto: CreatePlacementDto) {
    return this.placements.create(compositionId, dto);
  }

  @Get("placements/:id")
  getPlacement(@Param("id", ParseUUIDPipe) id: string) {
    return this.placements.get(id);
  }

  @Patch("placements/:id")
  updatePlacement(@Param("id", ParseUUIDPipe) id: string, @Body() dto: UpdatePlacementDto) {
    return this.placements.update(id, dto);
  }

  @Patch("placements/:id/metadata")
  updatePlacementMetadata(@Param("id", ParseUUIDPipe) id: string, @Body() dto: UpdatePlacementMetadataDto) {
    return this.placements.updateMetadata(id, dto);
  }

  @Delete("placements/:id")
  deletePlacement(@Param("id", ParseUUIDPipe) id: string) {
    return this.placements.delete(id);
  }

  @Post("placements/:id/restore")
  @HttpCode(200)
  restorePlacement(@Param("id", ParseUUIDPipe) id: string) {
    return this.placements.restore(id);
  }

  @Get("compositions/:compositionId/scenario-refs")
  listCompositionScenarioRefs(@Param("compositionId", ParseUUIDPipe) compositionId: string) {
    return this.compositionScenarioRefs.list(compositionId);
  }

  @Post("compositions/:compositionId/scenario-refs")
  createCompositionScenarioRef(
    @Param("compositionId", ParseUUIDPipe) compositionId: string,
    @Body() dto: CreateCompositionScenarioRefDto,
  ) {
    return this.compositionScenarioRefs.add(compositionId, dto);
  }

  @Delete("composition-scenario-refs/:id")
  deleteCompositionScenarioRef(@Param("id", ParseUUIDPipe) id: string) {
    return this.compositionScenarioRefs.remove(id);
  }

  @Post("compositions/:compositionId/capture")
  @HttpCode(200)
  captureComposition(@Param("compositionId", ParseUUIDPipe) compositionId: string) {
    return this.publishCapture.capture(compositionId);
  }

  @Get("scenarios/:id/definitions")
  listDefinitions(@Param("id", ParseUUIDPipe) id: string, @Query("kind") kind?: string) {
    return this.scenarios.listDefinitions(id, kind);
  }

  @Post("scenarios/:id/definitions")
  createDefinition(@Param("id", ParseUUIDPipe) id: string, @Body() dto: CreateDefinitionDto) {
    return this.scenarios.createDefinition(id, dto);
  }

  @Get("definitions/:id")
  getDefinition(@Param("id", ParseUUIDPipe) id: string) {
    return this.scenarios.getDefinition(id);
  }

  @Patch("definitions/:id")
  updateDefinition(@Param("id", ParseUUIDPipe) id: string, @Body() dto: UpdateDefinitionDto) {
    return this.scenarios.updateDefinition(id, dto);
  }

  @Delete("definitions/:id")
  async deleteDefinition(@Param("id", ParseUUIDPipe) id: string) {
    await this.scenarios.deleteDefinition(id);
    return { deleted: true };
  }

  // ---- assets ------------------------------------------------------------

  @Get("assets")
  listAssets() {
    return this.assets.list();
  }

  @Get("assets/:hash/content")
  async assetContent(@Param("hash") hash: string, @Res() res: Response) {
    const asset = await this.assets.readPreview(hash);
    res.setHeader("Content-Type", asset.contentType);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(asset.buffer);
  }

  @Post("assets")
  @HttpCode(201)
  uploadAsset(@Req() req: Request) {
    // Multipart body; no DTO, the service validates. Same shape as CORE's UploadController.
    return this.assets.uploadFromRequest(req);
  }
}
