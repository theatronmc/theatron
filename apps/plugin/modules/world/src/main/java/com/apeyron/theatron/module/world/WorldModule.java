package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.TheatronModule;
import com.apeyron.theatron.api.world.WorldMapCatalog;
import org.bukkit.Bukkit;
import org.bukkit.World;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.world.WorldLoadEvent;
import org.bukkit.event.world.WorldUnloadEvent;
import org.bukkit.event.world.SpawnChangeEvent;

/** Entry point for the world module jar. */
public final class WorldModule implements TheatronModule {
    private ModuleContext context;
    private PointRuntime runtime;
    private WorldEffectsRuntime effects;
    private WorldEntityEffectsRuntime entityEffects;
    private WorldLightningRuntime lightning;
    private WorldEntityStrikesRuntime strikes;
    private WorldReadRuntime reads;
    private WorldBlockOperationsRuntime blockOperations;
    private com.apeyron.theatron.api.Registration blockOperationsStatus;
    private WorldExplosionsRuntime explosions;
    private WorldCatalogPublisher catalog;

    @Override
    public void onLoad(ModuleContext context) {
        this.context = context;
    }

    @Override
    public void onEnable() {
        effects = new WorldEffectsRuntime(Bukkit::getWorld, Bukkit::isPrimaryThread);
        context.capabilities().provide(com.apeyron.theatron.api.world.WorldEffectsContract.CAPABILITY, effects);
        entityEffects = new WorldEntityEffectsRuntime(Bukkit::getPlayer, Bukkit::getEntity, Bukkit::isPrimaryThread);
        // Confirmed damage correlates each call with the damage event Paper raises inside it.
        context.listeners().register(entityEffects);
        context.capabilities().provide(com.apeyron.theatron.api.world.WorldEntityEffectsContract.CAPABILITY, entityEffects);
        lightning = new WorldLightningRuntime(Bukkit::getPlayer, Bukkit::isPrimaryThread,
            () -> java.util.concurrent.ThreadLocalRandom.current().nextDouble());
        context.capabilities().provide(com.apeyron.theatron.api.world.WorldLightningContract.CAPABILITY, lightning);
        // Shaped strikes damage each target through that same confirmed path and share one selection.
        strikes = new WorldEntityStrikesRuntime(Bukkit::getPlayer, entityEffects, Bukkit::isPrimaryThread);
        context.capabilities().provide(com.apeyron.theatron.api.world.WorldEntityStrikesContract.CAPABILITY, strikes);
        context.capabilities().provide(com.apeyron.theatron.api.world.WorldEntityDashStrikesContract.CAPABILITY, strikes);
        context.capabilities().provide(com.apeyron.theatron.api.world.WorldEntityFilteredStrikesContract.CAPABILITY, strikes);
        context.capabilities().provide(com.apeyron.theatron.api.world.WorldEntityTargetsContract.CAPABILITY, strikes);
        reads = new WorldReadRuntime(Bukkit::getPlayer, Bukkit::isPrimaryThread);
        context.capabilities().provide(com.apeyron.theatron.api.world.WorldReadContract.CAPABILITY, reads);
        // Every tick of bulk work reports to the read-only operator view `block-operations status`.
        var operations = new WorldBlockOperationsStatus();
        blockOperations = new WorldBlockOperationsRuntime(context.mainThread(), Bukkit::getPlayer, Bukkit::getWorld,
            Bukkit::isPrimaryThread, System::nanoTime, org.bukkit.block.Block::isPreferredTool, operations);
        blockOperationsStatus = context.commands().contribute(operations.command());
        // Logout and world change cancel a player's bulk job, so the runtime listens for both.
        context.listeners().register(blockOperations);
        context.capabilities().provide(com.apeyron.theatron.api.world.WorldBlockOperationsContract.CAPABILITY, blockOperations);
        // An Item projectile's impact: confirmed damage, and terrain as a job on the same block budget.
        explosions = new WorldExplosionsRuntime(Bukkit::getPlayer, Bukkit::getWorld, Bukkit::getEntity, entityEffects,
            blockOperations, Bukkit::isPrimaryThread);
        context.capabilities().provide(com.apeyron.theatron.api.world.WorldExplosionContract.CAPABILITY, explosions);
        // Module-only: Content's bedrock-enabled tools break bedrock on the same seam; Extensions never see it.
        context.capabilities().provide(com.apeyron.theatron.api.world.WorldBedrockBreakContract.CAPABILITY, blockOperations);
        catalog = new WorldCatalogPublisher(context::send);
        Bukkit.getWorlds().forEach(this::loaded);
        context.listeners().register(new Listener() {
            @EventHandler(priority = EventPriority.MONITOR)
            public void load(WorldLoadEvent event) { loaded(event.getWorld()); catalog.publish(); }
            @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
            public void unload(WorldUnloadEvent event) { catalog.unloaded(event.getWorld().getName()); catalog.publish(); }
            @EventHandler(priority = EventPriority.MONITOR)
            public void spawn(SpawnChangeEvent event) { loaded(event.getWorld()); catalog.publish(); }
        });
        context.capabilities().watch(WorldMapCatalog.CAPABILITY,
            maps -> context.mainThread().execute(() -> { catalog.maps(maps); catalog.publish(); }),
            () -> context.mainThread().execute(() -> { catalog.maps(null); catalog.publish(); }));
        context.frames().on("link.ready", ignored -> context.mainThread().execute(catalog::resync));
        context.mainThread().repeating(20, 20, catalog::publish);
        catalog.publish();
        runtime = new PointRuntime(context.logger(),
            new PointStore(new java.io.File(context.dataFolder(), "points.json"), context.logger()));
        context.capabilities().provide(com.apeyron.theatron.api.world.WorldPointRuntime.CAPABILITY, runtime);
        context.runtimeMaterializers().register(new WorldPointMaterializer(runtime, context.mainThread()));
        context.mainThread().repeating(PointRuntime.TICK_PERIOD, PointRuntime.TICK_PERIOD, runtime::tick);
        context.logger().info("Theatron module enabled: world");
    }

    private void loaded(World world) {
        var spawn = world.getSpawnLocation();
        catalog.loaded(world.getName(), spawn.getX(), spawn.getZ());
    }

    @Override
    public void onDisable() {
        if (effects != null) effects.close();
        if (strikes != null) strikes.close();
        if (entityEffects != null) entityEffects.close();
        if (lightning != null) lightning.close();
        if (reads != null) reads.close();
        if (explosions != null) explosions.close();
        if (blockOperations != null) blockOperations.close();
        if (blockOperationsStatus != null) blockOperationsStatus.close();
        blockOperationsStatus = null;
        if (catalog != null) catalog.close();
        context.logger().info("Theatron module disabled: world");
    }
}
