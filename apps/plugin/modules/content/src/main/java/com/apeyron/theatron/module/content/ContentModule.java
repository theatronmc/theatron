package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.TheatronModule;
import com.apeyron.theatron.api.content.ContentProvider;
import com.apeyron.theatron.api.content.ItemReadContract;
import com.apeyron.theatron.api.content.ItemEventsContract;
import com.apeyron.theatron.api.flow.GameplayEventSink;
import org.bukkit.Bukkit;

import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;
import java.util.logging.Level;

/** Composition root for signed Content runtime resources and module-owned durable state. */
public final class ContentModule implements TheatronModule {
    private static final String EMPTY_PRESENTATION_HASH = "0".repeat(64);
    /**
     * How long a stopping server waits in onDisable for admitted backpack writes. The kernel's own
     * durable-I/O wait runs only after every module has disabled, so this bound is ours alone.
     */
    private static final Duration BACKPACK_DRAIN = Duration.ofSeconds(4);
    /** The same bound for the custom block journal's queued writes. */
    private static final Duration BLOCK_DRAIN = Duration.ofSeconds(4);

    private final ContentItemFactory itemFactory;
    private ModuleContext context;
    private FileContentBackpackStateStore backpacks;
    private FileContentBlockJournal blockJournal;
    private ContentBlockRuntime blocks;
    private FileContentFurnitureJournal furnitureJournal;
    private ContentFurnitureRuntime furniture;
    private Registration furnitureListenerRegistration;
    private Registration blockListenerRegistration;
    private Registration blockSupportListenerRegistration;
    private Registration customBlockReadsRegistration;
    private Registration customBlockEventsRegistration;
    private Registration customBlockStatesRegistration;
    private Registration furnitureReadsRegistration;
    private Registration furnitureEventsRegistration;
    private Registration furnitureInteractionsRegistration;
    private Registration furnitureSeatsRegistration;
    private Registration furnitureBedsRegistration;
    private Registration furnitureSeatListenerRegistration;
    private Registration furnitureBedListenerRegistration;
    /** How lying on a furniture bed is shown; empty (beds unavailable) without PacketEvents. */
    private BedPresentation bedPresentation;
    private Registration furnitureStorageRegistration;
    private Registration furnitureStorageListenerRegistration;
    private Registration blockLightListenerRegistration;
    private Registration legacyPlaceablesRegistration;
    private ActiveContentRuntime active;
    private ContentDeploymentRuntime deployments;
    private Registration materializerRegistration;
    private Registration capabilityRegistration;
    private Registration giveCommandRegistration;
    private List<Registration> itemCatalogCommandRegistrations = List.of();
    private Registration itemCatalogListenerRegistration;
    private Registration capabilitiesFrameRegistration;
    private Registration gameplayEventSinkRegistration;
    private ItemExtensionRuntime itemExtensions;
    private Registration itemReadsRegistration;
    private Registration itemCooldownsRegistration;
    private Registration itemProjectilesRegistration;
    private Registration itemInventoryRegistration;
    private Registration itemEventsRegistration;
    private Registration itemInteractionsRegistration;
    private Registration itemChargesRegistration;
    private Registration itemExperienceRegistration;
    private Registration itemBleedsRegistration;
    private Registration itemCombosRegistration;
    private Registration itemThrustsRegistration;
    private Registration itemExplosivesRegistration;
    private Registration worldEffectsRegistration;
    private Registration worldExplosionsRegistration;
    private Registration bedrockBreaksRegistration;
    private Registration regionReadsRegistration;
    private Registration itemListenerRegistration;
    private ContentContainerSessions containerSessions;
    private Registration itemContainersRegistration;
    private Registration itemContainerReadsRegistration;
    private Registration backpackStatusRegistration;
    private Registration blockStatusRegistration;
    private Registration furnitureStatusRegistration;
    private Registration itemProgramHostRegistration;

    public ContentModule() {
        this(new PaperContentItemFactory());
    }

    ContentModule(ContentItemFactory itemFactory) {
        this.itemFactory = itemFactory;
    }

    @Override
    public void onLoad(ModuleContext context) {
        this.context = context;
    }

    @Override
    public void onEnable() {
        Path stateRoot = context.dataFolder().toPath().toAbsolutePath().normalize();
        backpacks = new FileContentBackpackStateStore(
            stateRoot.resolve("backpacks"), context.durableAsync(), context.logger());
        backpacks.start();

        ContentItemFactory items = itemFactory;
        active = new ActiveContentRuntime(items, ContentPlan.empty(EMPTY_PRESENTATION_HASH));
        // Module-scoped: placed custom blocks, their journal and the owned-cell guard outlive every generation.
        blockJournal = new FileContentBlockJournal(stateRoot.resolve("blocks"), context.durableAsync(), context.logger());
        blocks = new ContentBlockRuntime(active, blockJournal, context.mainThread(), context.logger());
        blockListenerRegistration = context.listeners().register(new BukkitContentBlockListener(blocks));
        blockSupportListenerRegistration = context.listeners().register(new BukkitContentBlockSupportListener(blocks));
        blockLightListenerRegistration = context.listeners().register(new BukkitContentBlockLightListener(blocks));
        // Module-scoped too: furniture instances, their journal and their blocking cells, which the block guard consults.
        furnitureJournal = new FileContentFurnitureJournal(stateRoot.resolve("furniture"), context.durableAsync(), context.logger());
        // Module-scoped, not deployment-scoped: a session must outlive the listener that opened it, or replacing a deployment
        // while a container is open would strand its contents. Backpacks and furniture instances share it and the one store.
        containerSessions = new ContentContainerSessions();
        furniture = new ContentFurnitureRuntime(active, items, furnitureJournal, blocks, context.mainThread(), context.logger(),
            backpacks, containerSessions);
        blocks.share(furniture);
        furnitureListenerRegistration = context.listeners().register(new BukkitContentFurnitureListener(furniture));
        furnitureSeatListenerRegistration = context.listeners().register(new BukkitContentFurnitureSeatListener(furniture.seats()));
        furnitureStorageListenerRegistration = context.listeners().register(
            new BukkitContentFurnitureStorageListener(furniture.storage()));
        // Beds are shown through PacketEvents, a soft dependency: without it they load, and no one lies down.
        ContentFurnitureBeds beds = furniture.beds();
        bedPresentation = ContentBedSupport.presentation(context.mainThread(), beds::leaveBed, context.logger()).orElse(null);
        beds.usePresentation(bedPresentation);
        furnitureBedListenerRegistration = context.listeners().register(new BukkitContentFurnitureBedListener(beds));
        blocks.start();
        furniture.start();
        // Extensions read placed custom blocks and observe their committed actions; both outlive every generation.
        customBlockReadsRegistration = context.capabilities().provide(
            com.apeyron.theatron.api.content.CustomBlockReadContract.CAPABILITY, blocks.events());
        customBlockEventsRegistration = context.capabilities().provide(
            com.apeyron.theatron.api.content.CustomBlockEventsContract.CAPABILITY, blocks.events());
        // Extensions change a placed custom block's state, at most once per request.
        customBlockStatesRegistration = context.capabilities().provide(
            com.apeyron.theatron.api.content.CustomBlockStateContract.CAPABILITY, blocks.states());
        // Placed furniture: reads, committed occurrences and interaction admission, module-scoped like its instances.
        furnitureReadsRegistration = context.capabilities().provide(
            com.apeyron.theatron.api.content.FurnitureReadContract.CAPABILITY, furniture.events());
        furnitureEventsRegistration = context.capabilities().provide(
            com.apeyron.theatron.api.content.FurnitureEventsContract.CAPABILITY, furniture.events());
        furnitureInteractionsRegistration = context.capabilities().provide(
            com.apeyron.theatron.api.content.FurnitureInteractionContract.CAPABILITY, furniture.interactions());
        furnitureSeatsRegistration = context.capabilities().provide(
            com.apeyron.theatron.api.content.FurnitureSeatContract.CAPABILITY, furniture.seats());
        furnitureBedsRegistration = context.capabilities().provide(
            com.apeyron.theatron.api.content.FurnitureBedContract.CAPABILITY, furniture.bedRequests());
        furnitureStorageRegistration = context.capabilities().provide(
            com.apeyron.theatron.api.content.FurnitureStorageContract.CAPABILITY, furniture.storage());
        AtomicReference<GameplayEventSink> eventSink = new AtomicReference<>();
        gameplayEventSinkRegistration = context.capabilities().watch(
            GameplayEventSink.CAPABILITY, eventSink::set, () -> eventSink.set(null));
        itemExtensions = new ItemExtensionRuntime(active, Bukkit::isPrimaryThread, Bukkit::getCurrentTick,
            failure -> context.logger().log(Level.WARNING, "Item observation callback failed", failure), eventSink::get);
        itemExtensions.bindThrustFeedback(context.mainThread());
        // An explosive's terrain breaks run inside its impact's frame; a custom block's blast policy decides them.
        ItemExtensionRuntime explosions = itemExtensions;
        blocks.breaks().recognizeExplosionTerrain(explosions::explosionTerrain);
        itemProgramHostRegistration = context.capabilities().watch(com.apeyron.theatron.api.flow.FlowInvocationContract.CAPABILITY,
            host -> itemExtensions.bindProgramHost(host, context.mainThread()),
            () -> itemExtensions.bindProgramHost(null, context.mainThread()));
        itemReadsRegistration = context.capabilities().provide(ItemReadContract.CAPABILITY, itemExtensions);
        itemCooldownsRegistration = context.capabilities().provide(com.apeyron.theatron.api.content.ItemCooldownContract.CAPABILITY, itemExtensions);
        itemProjectilesRegistration = context.capabilities().provide(com.apeyron.theatron.api.content.ItemProjectileContract.CAPABILITY, itemExtensions);
        itemInventoryRegistration = context.capabilities().provide(com.apeyron.theatron.api.content.ItemInventoryContract.CAPABILITY, itemExtensions);
        itemEventsRegistration = context.capabilities().provide(ItemEventsContract.CAPABILITY, itemExtensions);
        itemInteractionsRegistration = context.capabilities().provide(com.apeyron.theatron.api.content.ItemInteractionContract.CAPABILITY, itemExtensions);
        itemChargesRegistration = context.capabilities().provide(com.apeyron.theatron.api.content.ItemChargeContract.CAPABILITY, itemExtensions);
        itemExperienceRegistration = context.capabilities().provide(com.apeyron.theatron.api.content.ItemExperienceContract.CAPABILITY, itemExtensions);
        itemBleedsRegistration = context.capabilities().provide(com.apeyron.theatron.api.content.ItemBleedContract.CAPABILITY, itemExtensions);
        itemCombosRegistration = context.capabilities().provide(com.apeyron.theatron.api.content.ItemComboContract.CAPABILITY, itemExtensions);
        itemThrustsRegistration = context.capabilities().provide(com.apeyron.theatron.api.content.ItemThrustContract.CAPABILITY, itemExtensions);
        // Bleeds deal their damage through World's confirmed path and combos launch through World;
        // without World neither can start.
        worldEffectsRegistration = context.capabilities().watch(com.apeyron.theatron.api.world.WorldEntityEffectsContract.CAPABILITY,
            world -> itemExtensions.bindWorldEffects(world, context.mainThread()),
            () -> itemExtensions.bindWorldEffects(null, context.mainThread()));
        itemExplosivesRegistration = context.capabilities().provide(com.apeyron.theatron.api.content.ItemExplosiveContract.CAPABILITY, itemExtensions);
        // An explosive projectile's impact is World's; without World nothing launches and nothing stays in flight.
        worldExplosionsRegistration = context.capabilities().watch(com.apeyron.theatron.api.world.WorldExplosionContract.CAPABILITY,
            world -> itemExtensions.bindWorldExplosions(world, context.mainThread()),
            () -> itemExtensions.bindWorldExplosions(null, context.mainThread()));
        // Bedrock-enabled tools break through World's module-only seam and ask Regions about their allowed regions.
        bedrockBreaksRegistration = context.capabilities().watch(com.apeyron.theatron.api.world.WorldBedrockBreakContract.CAPABILITY,
            world -> itemExtensions.bindBedrockBreaks(world, context.mainThread()),
            () -> itemExtensions.bindBedrockBreaks(null, context.mainThread()));
        // Regions answer a bedrock tool's allowed regions and a furniture profile's access region.
        ContentFurnitureInteractions furnitureAccess = furniture.interactions();
        regionReadsRegistration = context.capabilities().watch(com.apeyron.theatron.api.region.RegionReadContract.CAPABILITY,
            regions -> { itemExtensions.bindRegions(regions); furnitureAccess.bindRegions(regions); },
            () -> { itemExtensions.bindRegions(null); furnitureAccess.bindRegions(null); });
        itemListenerRegistration = context.listeners().register(itemExtensions);

        // Extensions' transfers go through the same sessions, a backpack's or a furniture instance's.
        itemExtensions.attachContainers(containerSessions);
        itemContainersRegistration = context.capabilities().provide(
            com.apeyron.theatron.api.content.ItemContainerContract.CAPABILITY, itemExtensions);
        itemContainerReadsRegistration = context.capabilities().provide(
            com.apeyron.theatron.api.content.ItemContainerReadContract.CAPABILITY, itemExtensions);
        BukkitContentMechanicPlatform mechanicPlatform = new BukkitContentMechanicPlatform(
            context.listeners(), items, backpacks, containerSessions, context.mainThread());
        ContentMechanicRegistry mechanics = new ContentMechanicRegistry(
            ContentMechanicRegistry.standardHandlers(mechanicPlatform));
        deployments = new ContentDeploymentRuntime(
            new OwnedContentDeploymentFactory(new BukkitContentRecipePlatform(items), mechanics),
            itemExtensions::replaceContent);

        capabilityRegistration = context.capabilities().provide(ContentProvider.CAPABILITY, active);
        FileContentBackpackStateStore statusSource = backpacks;
        backpackStatusRegistration = context.commands().contribute(
            new ContentBackpackStatusCommand(statusSource::health).command());
        // Cached, pending, reconciling, conflicted, quarantined and failing custom block records, read-only.
        ContentBlockRuntime statusBlocks = blocks;
        blockStatusRegistration = context.commands().contribute(
            new ContentBlockStatusCommand(statusBlocks::report, statusBlocks.budget()::reports).command());
        // Cached, pending, suspended, reconciling, conflicted, quarantined and failing furniture, read-only.
        ContentFurnitureRuntime statusFurniture = furniture;
        furnitureStatusRegistration = context.commands().contribute(
            new ContentFurnitureStatusCommand(statusFurniture::report).command());
        // One audited grant path, shared by `/theatron give` and every click in `/theatron inventory`.
        ContentGrantService grants = new ContentGrantService(() -> active, result -> context.logger().info(result.logLine()));
        giveCommandRegistration = context.commands().contribute(new ContentGiveCommand(() -> active, grants).command());
        itemCatalogCommandRegistrations = new ContentItemCatalogCommand(() -> active, context.logger()).commands().stream()
            .map(context.commands()::contribute).toList();
        itemCatalogListenerRegistration = context.listeners().register(
            new ContentItemCatalogListener(grants, context.mainThread()));
        ItemExtensionRuntime publishedItems = itemExtensions;
        ContentBlockRuntime publishedBlocks = blocks;
        ContentFurnitureRuntime publishedFurniture = furniture;
        materializerRegistration = context.runtimeMaterializers().register(
            new ContentRuntimeMaterializer(context.mainThread(), deployments, new BukkitRecipeTagResolver(), () -> {
                publishedItems.afterPublication();
                // The new plan decides retirement and light, and reconciles what no earlier plan could compare with the world.
                publishedBlocks.afterPublication();
                // Seats whose Item the new plan retired, or whose profile it changed, are released.
                publishedFurniture.afterPublication();
            }, publishedBlocks::restored));
        // Display placeables left in worlds by the retired theatron:placeable; module-scoped, it never places one.
        legacyPlaceablesRegistration = context.listeners().register(new BukkitLegacyPlaceableRemover(active, items));

        // Bed items are refused at publish unless this server can show beds.
        ContentCapabilityReporter reporter = new ContentCapabilityReporter(context, beds::available);
        capabilitiesFrameRegistration = context.frames().on("content.capabilities.request", ignored -> reporter.report());
        reporter.report();
        context.logger().info("Theatron Content runtime enabled; signed deployments are the only gameplay authority");
    }

    @Override
    public void onDisable() {
        close(itemProgramHostRegistration);
        itemProgramHostRegistration = null;
        close(worldEffectsRegistration);
        worldEffectsRegistration = null;
        close(worldExplosionsRegistration);
        worldExplosionsRegistration = null;
        close(bedrockBreaksRegistration);
        bedrockBreaksRegistration = null;
        close(regionReadsRegistration);
        regionReadsRegistration = null;
        if (itemExtensions != null) {
            itemExtensions.close();
            itemExtensions = null;
        }
        close(itemListenerRegistration);
        itemListenerRegistration = null;
        close(itemEventsRegistration);
        itemEventsRegistration = null;
        close(itemInteractionsRegistration);
        itemInteractionsRegistration = null;
        close(itemChargesRegistration);
        itemChargesRegistration = null;
        close(itemExperienceRegistration);
        itemExperienceRegistration = null;
        close(itemBleedsRegistration);
        itemBleedsRegistration = null;
        close(itemCombosRegistration);
        itemCombosRegistration = null;
        close(itemThrustsRegistration);
        itemThrustsRegistration = null;
        close(itemExplosivesRegistration);
        itemExplosivesRegistration = null;
        close(itemReadsRegistration);
        itemReadsRegistration = null;
        close(itemCooldownsRegistration);
        itemCooldownsRegistration = null;
        close(itemProjectilesRegistration);
        itemProjectilesRegistration = null;
        close(itemInventoryRegistration);
        itemInventoryRegistration = null;
        close(itemContainersRegistration);
        itemContainersRegistration = null;
        close(itemContainerReadsRegistration);
        itemContainerReadsRegistration = null;
        close(materializerRegistration);
        materializerRegistration = null;
        close(legacyPlaceablesRegistration);
        legacyPlaceablesRegistration = null;
        if (deployments != null) {
            try {
                deployments.close();
            } catch (Exception failure) {
                context.logger().log(Level.WARNING, "Content deployment cleanup failed", failure);
            }
            deployments = null;
        }
        close(furnitureStorageRegistration);
        furnitureStorageRegistration = null;
        close(furnitureBedsRegistration);
        furnitureBedsRegistration = null;
        close(furnitureSeatsRegistration);
        furnitureSeatsRegistration = null;
        close(furnitureInteractionsRegistration);
        furnitureInteractionsRegistration = null;
        close(furnitureEventsRegistration);
        furnitureEventsRegistration = null;
        close(furnitureReadsRegistration);
        furnitureReadsRegistration = null;
        close(customBlockStatesRegistration);
        customBlockStatesRegistration = null;
        close(customBlockEventsRegistration);
        customBlockEventsRegistration = null;
        close(customBlockReadsRegistration);
        customBlockReadsRegistration = null;
        close(blockStatusRegistration);
        blockStatusRegistration = null;
        close(furnitureStatusRegistration);
        furnitureStatusRegistration = null;
        close(blockListenerRegistration);
        blockListenerRegistration = null;
        close(blockLightListenerRegistration);
        blockLightListenerRegistration = null;
        close(blockSupportListenerRegistration);
        blockSupportListenerRegistration = null;
        close(furnitureListenerRegistration);
        furnitureListenerRegistration = null;
        close(furnitureSeatListenerRegistration);
        furnitureSeatListenerRegistration = null;
        close(furnitureBedListenerRegistration);
        furnitureBedListenerRegistration = null;
        close(furnitureStorageListenerRegistration);
        furnitureStorageListenerRegistration = null;
        // Before the blocks: furniture draws from the block runtime's budget, which closes with it.
        if (furniture != null) {
            furniture.close();
            furniture = null;
        }
        // After the furniture: every sleeper was shown rising first.
        if (bedPresentation != null) {
            try {
                bedPresentation.close();
            } catch (RuntimeException | LinkageError failure) {
                context.logger().log(Level.WARNING, "Furniture bed presentation cleanup failed", failure);
            }
            bedPresentation = null;
        }
        if (blocks != null) {
            blocks.close();
            blocks = null;
        }
        if (blockJournal != null) {
            drainBlocks(blockJournal, Bukkit.isStopping(), context.logger());
            blockJournal = null;
        }
        if (furnitureJournal != null) {
            drainFurniture(furnitureJournal, Bukkit.isStopping(), context.logger());
            furnitureJournal = null;
        }
        if (backpacks != null) {
            drainBackpacks(backpacks, Bukkit.isStopping(), context.logger());
            backpacks = null;
        }
        close(backpackStatusRegistration);
        backpackStatusRegistration = null;
        close(capabilitiesFrameRegistration);
        capabilitiesFrameRegistration = null;
        close(gameplayEventSinkRegistration);
        gameplayEventSinkRegistration = null;
        close(giveCommandRegistration);
        giveCommandRegistration = null;
        ContentItemCatalogListener.closeAll();
        close(itemCatalogListenerRegistration);
        itemCatalogListenerRegistration = null;
        itemCatalogCommandRegistrations.forEach(ContentModule::close);
        itemCatalogCommandRegistrations = List.of();
        close(capabilityRegistration);
        capabilityRegistration = null;
        if (active != null) {
            active.close();
            active = null;
        }
        context.logger().info("Theatron content module disabled");
    }

    /**
     * onDisable runs on the primary thread, and a module quarantined or unloaded while the server keeps
     * running must not stall the tick, so only a stopping server waits. Durable I/O is the kernel's and
     * keeps running either way, so a write not waited for is still in flight, not failed.
     */
    static void drainBackpacks(FileContentBackpackStateStore store, boolean stopping, java.util.logging.Logger logger) {
        FileContentBackpackStateStore.DrainResult drain = store.drainForShutdown(stopping ? BACKPACK_DRAIN : Duration.ZERO);
        if (drain.clean()) {
            logger.info("Backpack storage drained cleanly");
            return;
        }
        // Never reported as clean while writes remain.
        String writes = drain.outstanding().size() + " backpack write(s) " + drain.outstanding();
        if (!drain.timedOut()) {
            logger.severe("Backpack storage drain UNSUCCESSFUL (writes kept failing): " + writes
                + " did not reach disk. Those backpacks keep their last saved contents; one whose dirty"
                + " marker is still on disk is quarantined at the next start.");
        } else if (stopping) {
            logger.severe("Backpack storage drain UNSUCCESSFUL (timed out after " + BACKPACK_DRAIN.toSeconds()
                + "s): " + writes + " had not reached disk. The kernel's durable I/O shutdown may still land"
                + " them; one that never lands leaves its backpack at its last saved contents, and a dirty"
                + " marker still on disk quarantines it at the next start.");
        } else {
            logger.warning("Backpack storage not drained: " + writes + " still in flight on durable I/O,"
                + " not awaited because the server is not stopping.");
        }
    }

    /**
     * Like the backpack drain: only a stopping server waits. A write not waited for is still in flight on durable
     * I/O; a placement it described that never became durable is quarantined at the next start, never replayed.
     */
    static void drainBlocks(FileContentBlockJournal journal, boolean stopping, java.util.logging.Logger logger) {
        FileContentBlockJournal.DrainResult drain = journal.drainForShutdown(stopping ? BLOCK_DRAIN : Duration.ZERO);
        if (drain.clean()) {
            logger.info("Custom block journal drained cleanly");
            return;
        }
        String chunks = drain.outstanding().size() + " chunk(s) " + drain.outstanding();
        if (drain.timedOut() && !stopping) {
            logger.warning("Custom block journal not drained: " + chunks + " still in flight on durable I/O,"
                + " not awaited because the server is not stopping.");
        } else {
            logger.severe("Custom block journal drain UNSUCCESSFUL" + (drain.timedOut()
                ? " (timed out after " + BLOCK_DRAIN.toSeconds() + "s)" : " (writes kept failing)") + ": " + chunks
                + " did not reach disk. Their last durable records stand; an operation still pending there is"
                + " quarantined at the next start.");
        }
    }

    /** The same rule for the furniture journal: a stopping server waits up to the same bound; a pending placement that never
     * became durable is found interrupted at the next start, never replayed. */
    static void drainFurniture(FileContentFurnitureJournal journal, boolean stopping, java.util.logging.Logger logger) {
        FileContentFurnitureJournal.DrainResult drain = journal.drainForShutdown(stopping ? BLOCK_DRAIN : Duration.ZERO);
        if (drain.clean()) {
            logger.info("Furniture journal drained cleanly");
            return;
        }
        String chunks = drain.outstanding().size() + " chunk(s) " + drain.outstanding();
        if (drain.timedOut() && !stopping) {
            logger.warning("Furniture journal not drained: " + chunks + " still in flight on durable I/O,"
                + " not awaited because the server is not stopping.");
        } else {
            logger.severe("Furniture journal drain UNSUCCESSFUL" + (drain.timedOut()
                ? " (timed out after " + BLOCK_DRAIN.toSeconds() + "s)" : " (writes kept failing)") + ": " + chunks
                + " did not reach disk. Their last durable records stand; an operation still pending there is"
                + " found interrupted at the next start.");
        }
    }

    private static void close(Registration registration) {
        if (registration != null) registration.close();
    }
}
