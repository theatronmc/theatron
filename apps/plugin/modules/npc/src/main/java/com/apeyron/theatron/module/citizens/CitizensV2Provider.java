package com.apeyron.theatron.module.citizens;

import com.apeyron.theatron.api.conversation.ConversationProvider;
import com.apeyron.theatron.api.flow.FlowTriggerRuntime;
import com.apeyron.theatron.api.npc.NpcActivityLifecycle;
import com.apeyron.theatron.api.npc.NpcEffectsContract;
import com.apeyron.theatron.api.flow.GameplayEventSink;
import com.apeyron.theatron.api.gesture.NpcRenderTargetResult;
import com.apeyron.theatron.api.gesture.RenderTarget;
import com.apeyron.theatron.api.npc.NpcProvider;
import com.apeyron.theatron.api.paper.PlayerRenderCapture;
import com.google.gson.*;
import net.citizensnpcs.api.CitizensAPI;
import net.citizensnpcs.api.npc.*;
import net.citizensnpcs.api.util.YamlStorage;
import net.citizensnpcs.api.trait.trait.Equipment;
import net.citizensnpcs.api.event.*;
import net.citizensnpcs.trait.*;
import net.citizensnpcs.trait.versioned.*;
import org.bukkit.*;
import org.bukkit.entity.Entity;
import org.bukkit.entity.EntityType;
import org.bukkit.entity.LivingEntity;
import org.bukkit.entity.Player;
import org.bukkit.entity.Projectile;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.entity.EntityDamageByEntityEvent;
import org.bukkit.event.entity.EntityDamageEvent.DamageCause;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.event.player.PlayerChangedWorldEvent;
import org.bukkit.inventory.ItemStack;
import org.bukkit.plugin.Plugin;
import org.bukkit.scoreboard.Scoreboard;
import org.bukkit.scoreboard.Team;
import java.io.File;
import java.lang.reflect.Field;
import java.util.*;
import java.util.concurrent.ThreadLocalRandom;
import java.util.function.Supplier;

/** Citizens adapter for the portable v2 port. Only this module imports Citizens. */
final class CitizensV2Provider implements NpcProvider, NpcActivityLifecycle, NpcEffectsContract, Listener,
    CitizensRenderTargetSource {
    private static final String REGISTRY = "theatron-v2";
    private static final String EXTERNAL_ID = "theatron.v2-placement";
    private static final String ENTITY_TYPE = "theatron.entity-type";
    private static final String LOGICAL_OWNER = "theatron.logical-owner";
    private static final String SKIN_CACHE_KEY = "theatron.skin.cache-key";
    private static final String BASE_YAW = "theatron.base-orientation.yaw";
    private static final String BASE_PITCH = "theatron.base-orientation.pitch";
    private static final List<String> ADVANCED_ORIENTATION_KEYS = List.of(
        "theatron:npc.orientation.body",
        "theatron:npc.orientation.head-yaw",
        "theatron:npc.orientation.head-pitch",
        "theatron:npc.orientation.look-target");
    private static NPCDataStore sharedStore;
    private final Plugin plugin;
    private final NPCRegistry registry;
    private final NPCDataStore store;
    private final String version;
    private final ConversationProvider conversations;
    private final java.util.function.Supplier<FlowTriggerRuntime> flowTriggers;
    private final Supplier<GameplayEventSink> gameplayEvents;
    private final Supplier<com.apeyron.theatron.api.world.WorldPointRuntime> worldPoints;
    private final CitizensShutdownState shutdown;
    private final Map<String, Wander> wanderers = new HashMap<>();
    private final Map<String, Patrol> patrols = new HashMap<>();
    private final Map<String, UUID> combatTargets = new HashMap<>();
    private final Map<String, Goal> goals = new HashMap<>();
    private final Map<String, Location> homes = new HashMap<>();
    /** Monotonic per-key epoch invalidating delayed lifecycle work after replacement/removal. */
    private final Map<String, Long> deploymentEpochs = new HashMap<>();
    /** Citizens emits a despawn after death; only that one is allowed to keep a respawn callback. */
    private final Set<String> deathRespawns = new HashSet<>();
    /** Placement base direction is restored only when no legacy orientation capability owns it. */
    private final Set<String> advancedOrientations = new HashSet<>();
    private final Map<String, Long> expiresAt = new HashMap<>();
    private final Map<String, NavigationState> navigationStates = new HashMap<>();
    private final Map<String, UUID> flowFollowers = new HashMap<>();
    /** NPCs walking to a place a Flow sent them to; a hunt does not interrupt that walk. */
    private final Set<String> flowWalks = new HashSet<>();
    private final Map<String, UUID> flowCombatTargets = new HashMap<>();
    private final Map<String, Double> flowCombatDistances = new HashMap<>();
    private final NpcProximityTracker proximity = new NpcProximityTracker();
    private final Map<String, Deployment> ownedDeployments = new HashMap<>();
    private java.util.function.Consumer<String> renderTargetInvalidator = ignored -> { };
    private final CitizensRenderTargetLifecycle renderTargetLifecycle =
        new CitizensRenderTargetLifecycle(key -> renderTargetInvalidator.accept(key));
    private static final Set<EntityType> HAND_ANIMATION_TYPES = Set.of(
        EntityType.PLAYER, EntityType.VILLAGER, EntityType.WANDERING_TRADER,
        EntityType.ZOMBIE, EntityType.HUSK, EntityType.DROWNED, EntityType.SKELETON,
        EntityType.STRAY, EntityType.WITHER_SKELETON, EntityType.PIGLIN,
        EntityType.PIGLIN_BRUTE, EntityType.ZOMBIFIED_PIGLIN, EntityType.VINDICATOR,
        EntityType.EVOKER, EntityType.ILLUSIONER, EntityType.WITCH
    );
    private static final Set<EntityType> SLEEP_ANIMATION_TYPES = Set.of(
        EntityType.PLAYER, EntityType.VILLAGER, EntityType.FOX
    );

    @Override
    public List<LivePosition> livePositions() {
        List<LivePosition> positions = new ArrayList<>();
        for (NPC npc : registry) {
            if (!npc.isSpawned() || npc.getEntity() == null) continue;
            Location location = npc.getEntity().getLocation();
            if (location.getWorld() == null) continue;
            double health = npc.getEntity() instanceof LivingEntity living ? living.getHealth() : 0;
            double maxHealth = npc.getEntity() instanceof LivingEntity living
                && living.getAttribute(org.bukkit.attribute.Attribute.MAX_HEALTH) != null
                ? living.getAttribute(org.bukkit.attribute.Attribute.MAX_HEALTH).getValue() : health;
            int armor = npc.getEntity() instanceof LivingEntity living
                && living.getAttribute(org.bukkit.attribute.Attribute.ARMOR) != null
                ? (int) Math.round(living.getAttribute(org.bukkit.attribute.Attribute.ARMOR).getValue()) : 0;
            positions.add(new LivePosition(
                externalId(npc), npc.getName(), location.getWorld().getName(),
                location.getBlockX(), location.getBlockY(), location.getBlockZ(), location.getYaw(),
                null, health, maxHealth, armor, null));
        }
        return List.copyOf(positions);
    }

    void setRenderTargetInvalidator(java.util.function.Consumer<String> invalidator) {
        renderTargetInvalidator = invalidator == null ? ignored -> { } : invalidator;
    }

    void invalidateRenderTarget(NPC npc) {
        String key = externalId(npc);
        if (key != null) renderTargetInvalidator.accept(key);
    }

    @Override
    public Capture capture(String placementKey) {
        NPC npc = find(placementKey);
        if (npc == null) return Capture.unavailable(NpcRenderTargetResult.Status.MISSING,
            "NPC placement does not exist");
        if (!npc.isSpawned() || npc.getEntity() == null) {
            return Capture.unavailable(NpcRenderTargetResult.Status.UNSPAWNED,
                "NPC placement is not spawned");
        }
        Entity entity = npc.getEntity();
        if (entity.getType() != EntityType.PLAYER || !(entity instanceof Player player)) {
            return Capture.unavailable(NpcRenderTargetResult.Status.NON_PLAYER,
                "NPC placement is not a player NPC");
        }
        if (!entity.isValid() || !entity.isInWorld() || !registry.isNPC(entity)
            || registry.getNPC(entity) != npc) {
            return Capture.unavailable(NpcRenderTargetResult.Status.STALE,
                "Citizens entity identity is stale");
        }
        Location location = entity.getLocation();
        World world = location.getWorld();
        if (world == null) return Capture.unavailable(NpcRenderTargetResult.Status.STALE,
            "Citizens entity has no live world");

        RenderTarget.VisibleMetadata metadata = PlayerRenderCapture.metadata(
            player, visibleSkinLayers(npc));
        return Capture.available(new TargetState(
            npc.getUniqueId(), entity.getEntityId(), entity.getUniqueId(),
            new RenderTarget.WorldIdentity(world.getUID(), world.getKey().toString()),
            new RenderTarget.Transform(location.getX(), location.getY(), location.getZ(),
                location.getYaw(), location.getPitch()),
            new RenderTarget.BodyOrientation(player.getBodyYaw(), location.getYaw(), location.getPitch()),
            metadata, PlayerRenderCapture.equipment(player), citizensSkin(npc)));
    }

    /** Citizens keeps the NPC's signed texture on its skin trait, preset and Mojang account alike (ADR-0112). */
    private static Optional<RenderTarget.SkinTexture> citizensSkin(NPC npc) {
        SkinTrait skin = npc.getTraitNullable(SkinTrait.class);
        return skin == null ? Optional.empty() : RenderTarget.SkinTexture.fromProperty(skin.getTexture());
    }

    private static Set<RenderTarget.SkinLayer> visibleSkinLayers(NPC npc) {
        SkinLayers layers = npc.getTraitNullable(SkinLayers.class);
        EnumSet<RenderTarget.SkinLayer> visible = EnumSet.noneOf(RenderTarget.SkinLayer.class);
        for (RenderTarget.SkinLayer layer : RenderTarget.SkinLayer.values()) {
            if (layers == null || layers.isVisible(SkinLayers.Layer.valueOf(layer.name()))) visible.add(layer);
        }
        return visible;
    }

    /** Complete six-slot kits, replayed after Citizens respawns a player NPC for a skin refresh. */
    private final Map<String, JsonObject> desiredEquipment = new HashMap<>();
    /** Effective player scale, including the absent-property reset, replayed after every spawn. */
    private final DesiredPlayerScales desiredPlayerScales = new DesiredPlayerScales();

    /** Properties accepted by applyProperties or by the two structural configurators below. */
    private static final Set<String> PROPERTY_KEYS = Set.of(
        "theatron:npc.identity.owner", "theatron:npc.navigation.wander", "theatron:npc.navigation.speed",
        "theatron:npc.look-close.enabled", "theatron:npc.animation.entity-pose",
        "theatron:npc.animation.sneak",
        "theatron:npc.skin.account", "theatron:npc.equipment.armor", "theatron:npc.equipment.hands",
        "theatron:npc.equipment.inventory", "theatron:npc.appearance.glow",
        "theatron:npc.appearance.nameplate", "theatron:npc.appearance.hologram",
        "theatron:npc.physics.gravity", "theatron:npc.physics.collisions", "theatron:npc.physics.health",
        "theatron:npc.orientation.body", "theatron:npc.orientation.head-yaw",
        "theatron:npc.orientation.head-pitch", "theatron:npc.animation.swing-main",
        "theatron:npc.animation.swing-offhand", "theatron:npc.animation.damage",
        "theatron:npc.animation.critical", "theatron:npc.animation.magic-critical",
        "theatron:npc.animation.eat-use", "theatron:npc.animation.sit",
        "theatron:npc.animation.sleep", "theatron:npc.animation.elytra",
        "theatron:npc.animation.use-main", "theatron:npc.animation.use-offhand",
        "theatron:npc.animation.sequence", "theatron:npc.armor-stand.head",
        "theatron:npc.armor-stand.body", "theatron:npc.armor-stand.arms",
        "theatron:npc.armor-stand.legs", "theatron:npc.navigation.minimum-distance",
        "theatron:npc.navigation.speed-modifier", "theatron:npc.navigation.stop-distance",
        "theatron:npc.navigation.path-range", "theatron:npc.navigation.path-distance-margin",
        "theatron:npc.navigation.pathfinder", "theatron:npc.navigation.water",
        "theatron:npc.navigation.fall-distance", "theatron:npc.navigation.stuck-ticks",
        "theatron:npc.navigation.teleport-margin", "theatron:npc.navigation.attack-range",
        "theatron:npc.navigation.attack-delay", "theatron:npc.navigation.parameters.default",
        "theatron:npc.navigation.parameters.local", "theatron:npc.orientation.look-target",
        "theatron:npc.orientation.transition", "theatron:npc.orientation.max-yaw-per-tick",
        "theatron:npc.orientation.max-pitch-per-tick", "theatron:npc.orientation.horizontal-limit",
        "theatron:npc.orientation.vertical-limit", "theatron:npc.orientation.head-body-relation",
        "theatron:npc.look-close.range", "theatron:npc.look-close.line-of-sight",
        "theatron:npc.look-close.target-policy", "theatron:npc.look-close.random-look",
        "theatron:npc.look-close.random-yaw-pitch", "theatron:npc.look-close.pause-during-navigation",
        "theatron:npc.look-close.include-npcs", "theatron:npc.skin.signed-texture",
        "theatron:npc.skin.update-source", "theatron:npc.skin.copy-player", "theatron:npc.skin.slim",
        "theatron:npc.appearance.cosmetics", "theatron:npc.appearance.effects",
        "theatron:npc.appearance.bossbar", "theatron:npc.appearance.sounds",
        "theatron:npc.appearance.disguise", "theatron:npc.appearance.hitbox",
        "theatron:npc.appearance.scale", "theatron:npc.display.scale",
        "theatron:npc.display.brightness", "theatron:npc.display.billboard",
        "theatron:npc.display.interpolation", "theatron:npc.display.view-distance",
        "theatron:npc.physics.fluid-push", "theatron:npc.physics.knockback",
        "theatron:npc.physics.vulnerability", "theatron:npc.physics.targetability",
        "theatron:npc.physics.attributes", "theatron:npc.physics.hitbox",
        "theatron:npc.physics.forcefield", "theatron:npc.physics.pickup-drop",
        "theatron:npc.physics.mount", "theatron:npc.physics.controllable",
        "theatron:npc.physics.chunk-loading",
        "theatron:npc.physics.environment", "theatron:npc.entity.allay.dance",
        "theatron:npc.entity.armadillo.state", "theatron:npc.entity.axolotl.variant",
        "theatron:npc.entity.axolotl.play-dead", "theatron:npc.entity.bat.state",
        "theatron:npc.entity.bee.nectar-stinger-anger", "theatron:npc.entity.camel.pose",
        "theatron:npc.entity.cat-ocelot.variant-sit-collar", "theatron:npc.entity.chicken-cow-pig.variants",
        "theatron:npc.entity.creeper.powered", "theatron:npc.entity.ender-dragon.phase",
        "theatron:npc.entity.enderman.anger-carried-block", "theatron:npc.entity.fox.states",
        "theatron:npc.entity.frog.variant", "theatron:npc.entity.goat.horns",
        "theatron:npc.entity.horse.properties", "theatron:npc.entity.llama.properties",
        "theatron:npc.entity.panda.genes-states", "theatron:npc.entity.parrot-rabbit.variants",
        "theatron:npc.entity.phantom-slime.size", "theatron:npc.entity.piglin.dance",
        "theatron:npc.entity.polar-bear.standing", "theatron:npc.entity.pufferfish.puff",
        "theatron:npc.entity.sheep.color-sheared", "theatron:npc.entity.shulker.peek-color",
        "theatron:npc.entity.sniffer.state", "theatron:npc.entity.snow-golem.pumpkin-snow",
        "theatron:npc.entity.spellcaster.spell", "theatron:npc.entity.tropical-fish.pattern",
        "theatron:npc.entity.vex.charging", "theatron:npc.entity.villager.properties",
        "theatron:npc.entity.warden.states", "theatron:npc.entity.wither.defence",
        "theatron:npc.entity.wolf.states", "theatron:npc.entity.armor-stand.properties",
        "theatron:npc.entity.boat.properties", "theatron:npc.entity.minecart.properties",
        "theatron:npc.entity.painting.properties", "theatron:npc.entity.item-frame.properties",
        "theatron:npc.entity.area-effect-cloud.properties", "theatron:npc.entity.end-crystal.properties",
        "theatron:npc.entity.display.properties", "theatron:npc.identity.registry",
        "theatron:npc.identity.metadata", "theatron:npc.lifecycle.ttl", "theatron:npc.lifecycle.anchor",
        "theatron:npc.lifecycle.template", "theatron:npc.lifecycle.activation-range",
        "theatron:npc.lifecycle.tracking-range", "theatron:npc.lifecycle.chunk-policy",
        "theatron:npc.navigation.waypoints", "theatron:npc.navigation.doors",
        "theatron:npc.navigation.stuck-action", "theatron:npc.navigation.aggressive",
        "theatron:npc.navigation.attack-strategy", "theatron:npc.navigation.target-mapper",
        "theatron:npc.navigation.look-at", "theatron:npc.navigation.block-examiners",
        "theatron:npc.navigation.debug", "theatron:npc.navigation.flocking.alignment",
        "theatron:npc.navigation.flocking.cohesion", "theatron:npc.navigation.flocking.separation",
        "theatron:npc.orientation.per-viewer", "theatron:npc.skin.layers",
        "theatron:npc.skin.conditional", "theatron:npc.appearance.hover-name",
        "theatron:npc.display.rotation", "theatron:npc.physics.respawn",
        "theatron:npc.physics.leash", "theatron:npc.combat.aggressive",
        "theatron:npc.combat.range-delay", "theatron:npc.combat.strategy",
        "theatron:npc.combat.vulnerability-targetability", "theatron:npc.combat.targets",
        "theatron:npc.combat.ignore", "theatron:npc.combat.avoid", "theatron:npc.combat.guard",
        "theatron:npc.combat.groups", "theatron:npc.combat.melee-ranged",
        "theatron:npc.combat.respawn", "theatron:npc.combat.target-sharing",
        "theatron:npc.combat.weapons-behaviour", "theatron:npc.visibility.show-hide",
        "theatron:npc.visibility.uuid", "theatron:npc.visibility.permission",
        "theatron:npc.visibility.group", "theatron:npc.visibility.distance",
        "theatron:npc.visibility.allowlist", "theatron:npc.visibility.denylist",
        "theatron:npc.visibility.tab-list", "theatron:npc.visibility.tracking-range",
        "theatron:npc.visibility.activation-range", "theatron:npc.visibility.per-viewer-presentation",
        "theatron:npc.combat.target"
    );

    CitizensV2Provider(
        Plugin plugin, File dataFolder, ConversationProvider conversations,
        Supplier<FlowTriggerRuntime> flowTriggers, Supplier<GameplayEventSink> gameplayEvents,
        Supplier<com.apeyron.theatron.api.world.WorldPointRuntime> worldPoints
    ) {
        if (!CitizensAPI.hasImplementation()) throw new IllegalStateException("Citizens has no implementation");
        this.worldPoints = Objects.requireNonNull(worldPoints);
        this.plugin = plugin;
        this.conversations = conversations;
        this.flowTriggers = flowTriggers;
        this.gameplayEvents = gameplayEvents == null ? () -> null : gameplayEvents;
        this.shutdown = new CitizensShutdownState(() ->
            plugin.getServer().getPluginManager().isPluginEnabled("Citizens")
                && CitizensAPI.hasImplementation());
        NPCRegistry found = CitizensAPI.getNamedNPCRegistry(REGISTRY);
        if (found == null) {
            sharedStore = SimpleNPCDataStore.create(new YamlStorage(new File(dataFolder, "npcs-v2.yml")));
            found = CitizensAPI.createNamedNPCRegistry(REGISTRY, sharedStore);
            sharedStore.loadInto(found);
        } else if (sharedStore == null) {
            sharedStore = SimpleNPCDataStore.create(new YamlStorage(new File(dataFolder, "npcs-v2.yml")));
        }
        registry = found;
        store = sharedStore;
        version = Objects.requireNonNull(plugin.getServer().getPluginManager().getPlugin("Citizens"))
            .getPluginMeta().getVersion();
    }

    @Override public String describe() { return "Citizens " + version + " / NPC Definition v2"; }

    @Override
    public ApplyResult replace(Deployment deployment) {
        return replaceOwned("deployment", deployment);
    }

    @Override
    public synchronized ApplyResult replaceOwned(String owner, Deployment deployment) {
        if (deployment.definitions().isEmpty() && deployment.placements().isEmpty()) ownedDeployments.remove(owner);
        else ownedDeployments.put(owner, deployment);
        return replaceMerged(mergeOwnedDeployments());
    }

    @Override
    public synchronized boolean ownedDeploymentReady(String owner) {
        Deployment deployment = ownedDeployments.get(owner);
        if (deployment == null) return false;
        Map<String, Definition> definitions = new HashMap<>();
        deployment.definitions().forEach(definition -> definitions.put(definition.id(), definition));
        for (Placement placement : deployment.placements()) {
            Definition definition = definitions.get(placement.definitionKey());
            if (definition == null) return false;
            Map<String, PropertyValue> properties = mergedProperties(definition, placement);
            String account = text(properties, "theatron:npc.skin.account").orElse("").trim();
            JsonObject signed = object(properties, "theatron:npc.skin.signed-texture").orElse(null);
            boolean hasSkin = !account.isBlank() || signed != null;
            if (!hasSkin) continue;
            NPC npc = find(placement.key());
            if (npc == null || !npc.hasTrait(SkinTrait.class)) return false;
            String signedValue = signed == null ? "" : string(signed, "value", string(signed, "texture", ""));
            String signedIdentity = signed == null ? "" : string(signed, "cacheKey", "");
            String expectedIdentity = skinIdentity(account, signedValue, signedIdentity);
            String texture = npc.getTrait(SkinTrait.class).getTexture();
            if (!skinMaterializationReady(
                expectedIdentity, signed != null, npc.data().get(SKIN_CACHE_KEY), texture)) return false;
        }
        return true;
    }

    @Override
    public synchronized java.util.Optional<Deployment> ownedDeployment(String owner) {
        return java.util.Optional.ofNullable(ownedDeployments.get(owner));
    }

    static Map<String, PropertyValue> mergedProperties(Definition definition, Placement placement) {
        Map<String, PropertyValue> properties = new HashMap<>(definition.properties());
        properties.putAll(placement.overrides());
        return properties;
    }

    private Deployment mergeOwnedDeployments() {
        List<Definition> definitions = new ArrayList<>();
        List<Placement> placements = new ArrayList<>();
        ownedDeployments.entrySet().stream().sorted(Map.Entry.comparingByKey()).forEach(entry -> {
            definitions.addAll(entry.getValue().definitions());
            placements.addAll(entry.getValue().placements());
        });
        return new Deployment(List.copyOf(definitions), List.copyOf(placements));
    }

    private ApplyResult replaceMerged(Deployment deployment) {
        cleanupTransientActions();
        conversations.clearAll();
        Map<String, Definition> definitions = new HashMap<>();
        deployment.definitions().forEach(definition -> definitions.put(definition.id(), definition));
        Set<String> desired = new HashSet<>();
        List<String> warnings = new ArrayList<>();
        int created = 0, updated = 0, removed = 0;
        for (Placement placement : deployment.placements()) {
            Definition definition = definitions.get(placement.definitionKey());
            if (definition == null) { warnings.add("Missing definition " + placement.definitionKey()); continue; }
            EntityType type = entityType(definition.entityType());
            // Bukkit cannot spawn a real Player through World#spawnEntity, so PLAYER reports
            // isSpawnable=false. Citizens is precisely the provider that can create a player
            // NPC, and all Studio characters default to minecraft:player.
            if (type == null || !CitizensEntityTypes.supports(type)) {
                warnings.add(CitizensEntityTypes.rejectionReason(type, definition.entityType())
                    + " (placement " + placement.key() + ")");
                continue;
            }
            desired.add(placement.key());
            NPC npc = find(placement.key());
            if (npc == null) {
                npc = registry.createNPC(type, definition.name());
                npc.data().setPersistent(EXTERNAL_ID, placement.key());
                created++;
            } else {
                updated++;
                if (!npc.getName().equals(definition.name())) npc.setName(definition.name());
                String previousType = dataString(npc, ENTITY_TYPE);
                // A pre-marker NPC may have been created by an older build. Its live Bukkit
                // entity is authoritative: do NOT force a pending-respawn merely because our
                // new metadata key is absent. That needless player-NPC respawn can disconnect
                // clients during an otherwise unchanged whole-set upload.
                boolean typeChanged = npc.isSpawned()
                    ? npc.getEntity().getType() != type
                    : previousType != null && !definition.entityType().equals(previousType);
                // On a spawned NPC Citizens handles this as an immediate pending-respawn. The
                // structural marker keeps the comparison reliable while unspawned and after boot.
                if (typeChanged) {
                    invalidateRenderTarget(npc);
                    npc.setBukkitEntityType(type);
                }
            }
            npc.data().setPersistent(ENTITY_TYPE, definition.entityType());
            Map<String, PropertyValue> properties = mergedProperties(definition, placement);
            apply(npc, definition, placement, properties, warnings);
            store.store(npc);
        }
        List<NPC> stale = new ArrayList<>();
        for (NPC npc : registry) {
            String id = externalId(npc);
            if (id != null && !desired.contains(id)) stale.add(npc);
        }
        for (NPC npc : stale) { discard(npc); removed++; }
        store.saveToDisk();
        return new ApplyResult(created, updated, removed, List.copyOf(warnings));
    }

    /** Called by the operator bridge; it owns only the v2 named Citizens registry. */
    boolean remove(String placementKey) {
        NPC npc = find(placementKey);
        if (npc == null) return false;
        discard(npc);
        store.saveToDisk();
        return true;
    }

    /** Clear every v2 NPC, including NPCs restored from an older deployment snapshot. */
    int removeAll() {
        List<NPC> all = new ArrayList<>();
        for (NPC npc : registry) all.add(npc);
        for (NPC npc : all) discard(npc);
        store.saveToDisk();
        return all.size();
    }

    /** Stop every live behavior while preserving the registry for the next activated restore. */
    synchronized void suspend() {
        CitizensShutdownState.Decision decision = shutdown.begin();
        if (decision == CitizensShutdownState.Decision.ALREADY_CLOSED) return;
        if (decision == CitizensShutdownState.Decision.ACTIVE_PROVIDER) {
            cleanupTransientActions();
            for (NPC npc : registry) {
                npc.getNavigator().cancelNavigation();
                if (npc.isSpawned()) npc.despawn();
            }
        }
        conversations.clearAll();
        wanderers.clear();
        patrols.clear();
        combatTargets.clear();
        goals.clear();
        homes.clear();
        deathRespawns.clear();
        advancedOrientations.clear();
        expiresAt.clear();
        navigationStates.clear();
        flowFollowers.clear();
        flowCombatTargets.clear();
        flowCombatDistances.clear();
        proximity.clear();
        desiredEquipment.clear();
        desiredPlayerScales.clear();
    }

    private void discard(NPC npc) {
        invalidateRenderTarget(npc);
        String key = externalId(npc);
        if (key != null) {
            conversations.clearAll();
            wanderers.remove(key); patrols.remove(key); combatTargets.remove(key);
            goals.remove(key); homes.remove(key); deploymentEpochs.merge(key, 1L, Long::sum); deathRespawns.remove(key);
            advancedOrientations.remove(key); expiresAt.remove(key); navigationStates.remove(key);
            desiredEquipment.remove(key);
            desiredPlayerScales.remove(key);
            flowFollowers.remove(key); flowCombatTargets.remove(key); flowCombatDistances.remove(key);
            flowWalks.remove(key);
        }
        clearGlow(npc);
        store.clearData(npc);
        npc.destroy();
    }

    private void apply(NPC npc, Definition definition, Placement placement,
                       Map<String, PropertyValue> properties, List<String> warnings) {
        deploymentEpochs.merge(placement.key(), 1L, Long::sum);
        deathRespawns.remove(placement.key());
        desiredPlayerScales.retain(placement.key(), properties);
        World world = Bukkit.getWorld(placement.worldKey());
        if (world == null) { warnings.add("World not loaded: " + placement.worldKey()); return; }
        var p = placement.position();
        double y = p.y() != null ? p.y() : world.getHighestBlockYAt((int) Math.floor(p.x()), (int) Math.floor(p.z())) + 1;
        Location target = new Location(world, p.x(), y, p.z(), p.yaw(), p.pitch());
        homes.put(placement.key(), target.clone());
        boolean advanced = hasAdvancedOrientation(properties);
        if (advanced) advancedOrientations.add(placement.key());
        else advancedOrientations.remove(placement.key());
        for (String orientationKey : ADVANCED_ORIENTATION_KEYS) {
            if (!properties.containsKey(orientationKey)) npc.data().remove(capabilityMarker(orientationKey));
        }
        npc.data().setPersistent(BASE_YAW, Float.toString(target.getYaw()));
        npc.data().setPersistent(BASE_PITCH, Float.toString(target.getPitch()));
        if ("temporary".equals(definition.lifecycleMode()) && definition.ttlSeconds() != null)
            expiresAt.put(placement.key(), System.currentTimeMillis() + definition.ttlSeconds() * 1_000L);
        else expiresAt.remove(placement.key());
        if ("unspawned".equals(definition.lifecycleMode())) {
            if (npc.isSpawned()) npc.despawn();
            return;
        }
        applySkinBeforeSpawn(npc, properties);
        if (npc.isSpawned()) npc.teleport(target, org.bukkit.event.player.PlayerTeleportEvent.TeleportCause.PLUGIN);
        else npc.spawn(target);
        npc.getOrAddTrait(net.citizensnpcs.trait.CurrentLocation.class).setLocation(target);

        applyProperties(npc, properties, warnings);
        configureGoal(placement.key(), npc, definition, properties);
        configureWander(npc, placement, properties);
        configurePatrol(npc, placement, properties);
    }

    private static boolean hasAdvancedOrientation(Map<String, PropertyValue> properties) {
        return ADVANCED_ORIENTATION_KEYS.stream().anyMatch(properties::containsKey);
    }

    /** Restore the authored yaw/pitch at the NPC's current location, never its authored position. */
    private void restoreBaseOrientation(String key, NPC npc) {
        if (isAdvancedOrientation(key, npc) || !npc.isSpawned() || npc.getEntity() == null) return;
        Location base = homes.get(key);
        Location current = npc.getEntity().getLocation();
        if (current.getWorld() == null) return;
        if (base != null) {
            current.setYaw(base.getYaw());
            current.setPitch(base.getPitch());
        } else {
            Float yaw = dataFloat(npc, BASE_YAW);
            Float pitch = dataFloat(npc, BASE_PITCH);
            if (yaw == null || pitch == null) return;
            current.setYaw(yaw);
            current.setPitch(pitch);
        }
        npc.teleport(current, org.bukkit.event.player.PlayerTeleportEvent.TeleportCause.PLUGIN);
    }

    private boolean canRestoreBaseOrientation(String key, NPC npc) {
        if (isAdvancedOrientation(key, npc) || npc.getNavigator().isNavigating()
            || flowFollowers.containsKey(key) || flowCombatTargets.containsKey(key)) return false;
        if (npc.hasTrait(LookClose.class)) {
            LookClose lookClose = npc.getTrait(LookClose.class);
            if (lookClose.getTarget() != null || lookClose.isRandomLook()) return false;
        }
        return true;
    }

    private boolean isAdvancedOrientation(String key, NPC npc) {
        if (advancedOrientations.contains(key)) return true;
        return ADVANCED_ORIENTATION_KEYS.stream().anyMatch(orientationKey -> hasCapabilityMarker(npc, orientationKey));
    }

    private static boolean hasCapabilityMarker(NPC npc, String key) {
        return npc.data().has(capabilityMarker(key));
    }

    private static String capabilityMarker(String key) {
        return "theatron.v2.capability." + key.replace(':', '_');
    }

    private void applyProperties(NPC npc, Map<String, PropertyValue> properties, List<String> warnings) {
        for (String key : properties.keySet()) if (!PROPERTY_KEYS.contains(key))
            warnings.add("Capability " + key + " is not executable by Citizens " + version + " and was not applied");
        for (var entry : properties.entrySet()) if (PROPERTY_KEYS.contains(entry.getKey()))
            npc.data().setPersistent("theatron.v2.capability." + entry.getKey().replace(':', '_'),
                entry.getValue().value() == null ? "true" : entry.getValue().value().toString());
        applyLifecycleProperties(npc, properties);
        String owner = text(properties, "theatron:npc.identity.owner").orElse("none").trim();
        if (owner.isBlank() || "none".equalsIgnoreCase(owner)) npc.data().remove(LOGICAL_OWNER);
        else if (owner.length() <= 128) npc.data().setPersistent(LOGICAL_OWNER, owner);
        else warnings.add("Logical owner is longer than 128 characters and was not applied");
        decimal(properties, "theatron:npc.navigation.speed").ifPresent(value ->
            npc.getNavigator().getDefaultParameters().speedModifier(Math.max(0.1f, Math.min(10f, value.floatValue()))));
        configureNavigator(npc, properties);
        bool(properties, "theatron:npc.look-close.enabled").ifPresent(value -> {
            LookClose trait = npc.getOrAddTrait(LookClose.class); trait.lookClose(value); trait.setLinkedBody(value);
        });
        configureLookClose(npc, properties);
        if (!properties.containsKey("theatron:npc.look-close.pause-during-navigation"))
            npc.getOrAddTrait(LookClose.class).setDisableWhileNavigating(true);
        text(properties, "theatron:npc.animation.entity-pose").ifPresent(value -> applyPose(npc, value));
        // EntityPoseTrait translates this into the correct entity metadata packet on modern
        // Paper/Citizens builds, including Paper 1.21+. False is deliberately an explicit
        // standing pose, so a later Flow node can reliably raise the NPC again.
        bool(properties, "theatron:npc.animation.sneak").ifPresent(value ->
            applyPose(npc, value ? "crouching" : "standing"));
        applyEquipmentProperties(npc, properties, warnings);
        list(properties, "theatron:npc.equipment.inventory").ifPresent(value -> applyInventory(npc, value, warnings));
        JsonObject glow = object(properties, "theatron:npc.appearance.glow").orElse(null);
        if (glow == null) clearGlow(npc); else applyGlow(npc, glow, warnings);
        object(properties, "theatron:npc.appearance.nameplate").ifPresent(value -> {
            boolean visible = !value.has("visible") || value.get("visible").getAsBoolean();
            npc.data().setPersistent(NPC.Metadata.NAMEPLATE_VISIBLE.getKey(), visible ? "true" : "false");
            if (value.has("lines") && value.get("lines").isJsonArray()) applyHologram(npc, value.getAsJsonArray("lines"));
        });
        list(properties, "theatron:npc.appearance.hologram").ifPresent(value -> applyHologram(npc, value));
        bool(properties, "theatron:npc.physics.gravity").ifPresent(value -> { if (npc.getEntity() != null) npc.getEntity().setGravity(value); });
        decimal(properties, "theatron:npc.physics.health").ifPresent(value -> {
            if (npc.getEntity() instanceof LivingEntity living) living.setHealth(Math.max(0.1, Math.min(value, living.getMaxHealth())));
        });
        object(properties, "theatron:npc.orientation.body").ifPresent(value -> {
            if (!npc.isSpawned()) return;
            Location location = npc.getEntity().getLocation();
            float yaw = value.has("yaw") ? value.get("yaw").getAsFloat() : location.getYaw();
            float pitch = value.has("pitch") ? value.get("pitch").getAsFloat() : location.getPitch();
            location.setYaw(yaw); location.setPitch(pitch); npc.teleport(location,
                org.bukkit.event.player.PlayerTeleportEvent.TeleportCause.PLUGIN);
        });
        decimal(properties, "theatron:npc.orientation.head-yaw").ifPresent(yaw -> face(npc, yaw.floatValue(), null));
        decimal(properties, "theatron:npc.orientation.head-pitch").ifPresent(pitch -> face(npc, null, pitch.floatValue()));
        object(properties, "theatron:npc.orientation.look-target").ifPresent(value -> faceTarget(npc, value));
        if (flag(properties, "theatron:npc.animation.swing-main")) {
            if (npc.getEntity() instanceof LivingEntity living) living.swingMainHand();
        }
        if (flag(properties, "theatron:npc.animation.swing-offhand")) {
            if (npc.getEntity() instanceof LivingEntity living) living.swingOffHand();
        }
        if (flag(properties, "theatron:npc.animation.damage")) {
            if (npc.getEntity() instanceof LivingEntity living) living.playHurtAnimation(0);
        }
        applyAnimationProperties(npc, properties);
        applyAppearanceProperties(npc, properties);
        applyPhysicsProperties(npc, properties);
        applyEntityProperties(npc, properties);
        applyAdvancedNavigation(npc, properties);
        applyCombatProperties(npc, properties);
        applyVisibilityProperties(npc, properties);
    }

    private static void configureNavigator(NPC npc, Map<String, PropertyValue> properties) {
        var parameters = npc.getNavigator().getDefaultParameters();
        decimal(properties, "theatron:npc.navigation.minimum-distance").ifPresent(parameters::distanceMargin);
        decimal(properties, "theatron:npc.navigation.stop-distance").ifPresent(parameters::distanceMargin);
        decimal(properties, "theatron:npc.navigation.speed-modifier").ifPresent(value -> parameters.speedModifier(clamp(value.floatValue(), 0.05f, 10f)));
        decimal(properties, "theatron:npc.navigation.path-range").ifPresent(value -> parameters.range(clamp(value.floatValue(), 1f, 256f)));
        decimal(properties, "theatron:npc.navigation.path-distance-margin").ifPresent(parameters::pathDistanceMargin);
        bool(properties, "theatron:npc.navigation.water").ifPresent(value -> parameters.avoidWater(!value));
        decimal(properties, "theatron:npc.navigation.fall-distance").ifPresent(value -> parameters.fallDistance(Math.max(0, value.intValue())));
        decimal(properties, "theatron:npc.navigation.stuck-ticks").ifPresent(value -> parameters.stationaryTicks(Math.max(1, value.intValue())));
        decimal(properties, "theatron:npc.navigation.teleport-margin").ifPresent(parameters::destinationTeleportMargin);
        decimal(properties, "theatron:npc.navigation.attack-range").ifPresent(parameters::attackRange);
        decimal(properties, "theatron:npc.navigation.attack-delay").ifPresent(value -> parameters.attackDelayTicks(Math.max(0, value.intValue())));
        text(properties, "theatron:npc.navigation.pathfinder").ifPresent(value -> parameters.pathfinderType(switch (unkey(value)) {
            case "minecraft", "native" -> net.citizensnpcs.api.ai.PathfinderType.MINECRAFT;
            // Citizens 2.0.37 has no separate async enum; retain the requested value in the
            // definition, but execute it through the certified Citizens pathfinder.
            case "citizens_async", "async" -> net.citizensnpcs.api.ai.PathfinderType.CITIZENS;
            case "plugin" -> net.citizensnpcs.api.ai.PathfinderType.PLUGIN;
            default -> net.citizensnpcs.api.ai.PathfinderType.CITIZENS;
        }));
        object(properties, "theatron:npc.navigation.parameters.default").ifPresent(value -> applyNavigatorObject(parameters, value));
        object(properties, "theatron:npc.navigation.parameters.local").ifPresent(value -> applyNavigatorObject(parameters, value));
    }

    private static void applyNavigatorObject(net.citizensnpcs.api.ai.NavigatorParameters parameters, JsonObject value) {
        if (value.has("speed")) parameters.speedModifier(clamp(value.get("speed").getAsFloat(), 0.05f, 10f));
        if (value.has("range")) parameters.range(clamp(value.get("range").getAsFloat(), 1f, 256f));
        if (value.has("stopDistance")) parameters.distanceMargin(Math.max(0, value.get("stopDistance").getAsDouble()));
        if (value.has("pathDistanceMargin")) parameters.pathDistanceMargin(Math.max(0, value.get("pathDistanceMargin").getAsDouble()));
        if (value.has("avoidWater")) parameters.avoidWater(value.get("avoidWater").getAsBoolean());
        if (value.has("fallDistance")) parameters.fallDistance(Math.max(0, value.get("fallDistance").getAsInt()));
        if (value.has("stuckTicks")) parameters.stationaryTicks(Math.max(1, value.get("stuckTicks").getAsInt()));
        if (value.has("teleportMargin")) parameters.destinationTeleportMargin(Math.max(0, value.get("teleportMargin").getAsDouble()));
        if (value.has("attackRange")) parameters.attackRange(Math.max(0, value.get("attackRange").getAsDouble()));
        if (value.has("attackDelay")) parameters.attackDelayTicks(Math.max(0, value.get("attackDelay").getAsInt()));
        if (value.has("debug")) parameters.debug(value.get("debug").getAsBoolean());
    }

    private static void configureLookClose(NPC npc, Map<String, PropertyValue> properties) {
        LookClose trait = npc.getOrAddTrait(LookClose.class);
        decimal(properties, "theatron:npc.look-close.range").ifPresent(value -> trait.setRange(Math.max(0, value)));
        bool(properties, "theatron:npc.look-close.line-of-sight").ifPresent(trait::setRealisticLooking);
        bool(properties, "theatron:npc.look-close.pause-during-navigation").ifPresent(trait::setDisableWhileNavigating);
        bool(properties, "theatron:npc.look-close.include-npcs").ifPresent(trait::setTargetNPCs);
        object(properties, "theatron:npc.look-close.target-policy").ifPresent(value -> {
            if (value.has("range")) trait.setRange(Math.max(0, value.get("range").getAsDouble()));
            if (value.has("switchTicks")) trait.setRandomlySwitchTargets(value.get("switchTicks").getAsInt() > 0);
            if (value.has("permission")) npc.data().setPersistent("theatron.look-close.permission",
                value.get("permission").getAsString());
        });
        object(properties, "theatron:npc.look-close.random-look").ifPresent(value -> {
            trait.setRandomLook(!value.has("enabled") || value.get("enabled").getAsBoolean());
            if (value.has("intervalTicks")) trait.setRandomLookDelay(Math.max(1, value.get("intervalTicks").getAsInt()));
        });
        object(properties, "theatron:npc.look-close.random-yaw-pitch").ifPresent(value -> {
            trait.setRandomLookYawRange(floatAt(value, "minYaw", -90), floatAt(value, "maxYaw", 90));
            trait.setRandomLookPitchRange(floatAt(value, "minPitch", -30), floatAt(value, "maxPitch", 30));
        });
    }

    private static void applyAnimationProperties(NPC npc, Map<String, PropertyValue> properties) {
        if (!(npc.getEntity() instanceof LivingEntity living)) return;
        if (flag(properties, "theatron:npc.animation.critical")) living.getWorld().spawnParticle(Particle.CRIT, living.getLocation().add(0, 1, 0), 12, .25, .3, .25, .1);
        if (flag(properties, "theatron:npc.animation.magic-critical")) living.getWorld().spawnParticle(Particle.WITCH, living.getLocation().add(0, 1, 0), 12, .25, .3, .25, .1);
        if (flag(properties, "theatron:npc.animation.sit")) npc.getOrAddTrait(SitTrait.class).setSitting(living.getLocation());
        if (flag(properties, "theatron:npc.animation.sleep")) npc.getOrAddTrait(SleepTrait.class).setSleeping(living.getLocation());
        bool(properties, "theatron:npc.animation.elytra").ifPresent(living::setGliding);
        bool(properties, "theatron:npc.animation.use-main").filter(Boolean::booleanValue).ifPresent(ignored -> living.swingMainHand());
        bool(properties, "theatron:npc.animation.use-offhand").filter(Boolean::booleanValue).ifPresent(ignored -> living.swingOffHand());
        object(properties, "theatron:npc.animation.eat-use").ifPresent(value -> {
            if ("offhand".equalsIgnoreCase(string(value, "hand", "main"))) living.swingOffHand(); else living.swingMainHand();
            living.getWorld().spawnParticle(Particle.ITEM, living.getEyeLocation(), 4, .1, .1, .1, new ItemStack(Material.BREAD));
        });
        applyArmorStandPose(npc, properties);
    }

    private static void applyArmorStandPose(NPC npc, Map<String, PropertyValue> properties) {
        if (!(npc.getEntity() instanceof org.bukkit.entity.ArmorStand stand)) return;
        object(properties, "theatron:npc.armor-stand.head").ifPresent(value -> stand.setHeadPose(euler(value)));
        object(properties, "theatron:npc.armor-stand.body").ifPresent(value -> stand.setBodyPose(euler(value)));
        object(properties, "theatron:npc.armor-stand.arms").ifPresent(value -> {
            stand.setRightArmPose(euler(value));
            if (value.has("left")) stand.setLeftArmPose(euler(value.getAsJsonObject("left")));
        });
        object(properties, "theatron:npc.armor-stand.legs").ifPresent(value -> {
            stand.setRightLegPose(euler(value));
            if (value.has("left")) stand.setLeftLegPose(euler(value.getAsJsonObject("left")));
        });
    }

    private static org.bukkit.util.EulerAngle euler(JsonObject value) {
        return new org.bukkit.util.EulerAngle(Math.toRadians(number(value, "x", number(value, "pitch", 0)).doubleValue()),
            Math.toRadians(number(value, "y", number(value, "yaw", 0)).doubleValue()),
            Math.toRadians(number(value, "z", number(value, "roll", 0)).doubleValue()));
    }

    private static float clamp(float value, float min, float max) { return Math.max(min, Math.min(max, value)); }
    private static float floatAt(JsonObject value, String key, float fallback) { return value.has(key) ? value.get(key).getAsFloat() : fallback; }
    private static String unkey(String value) { return value.substring(value.indexOf(':') + 1).toLowerCase(Locale.ROOT); }

    private static void applyAppearanceProperties(NPC npc, Map<String, PropertyValue> properties) {
        SkinTrait skin = npc.getOrAddTrait(SkinTrait.class);
        bool(properties, "theatron:npc.skin.update-source").ifPresent(skin::setShouldUpdateSkins);
        bool(properties, "theatron:npc.skin.slim").ifPresent(value -> npc.data().setPersistent("theatron.skin.slim", value));
        object(properties, "theatron:npc.skin.copy-player").ifPresent(value -> {
            Player player = Bukkit.getPlayerExact(string(value, "player", ""));
            if (player != null) skin.setSkinPersistent(player);
        });
        list(properties, "theatron:npc.appearance.cosmetics").ifPresent(value -> {
            JsonObject equipment = new JsonObject();
            for (JsonElement entry : value) if (entry.isJsonObject()) {
                JsonObject cosmetic = entry.getAsJsonObject();
                if (!cosmetic.has("item") || (cosmetic.has("visible") && !cosmetic.get("visible").getAsBoolean())) continue;
                String slot = string(cosmetic, "slot", "head");
                equipment.add(slot.equals("mainhand") ? "hand" : slot.equals("offhand") ? "offhand" : slot, cosmetic.get("item"));
            }
            applyEquipment(npc, equipment);
        });
        list(properties, "theatron:npc.appearance.effects").ifPresent(value -> applyEffects(npc, value));
        object(properties, "theatron:npc.appearance.bossbar").ifPresent(value -> {
            BossBarTrait trait = npc.getOrAddTrait(BossBarTrait.class);
            trait.setTitle(string(value, "title", npc.getName()));
            trait.setRange(Math.max(1, number(value, "range", 32).intValue()));
            trait.setVisible(!value.has("visible") || value.get("visible").getAsBoolean());
            trait.setProgressProvider(() -> Math.max(0, Math.min(1, number(value, "progress", 1).doubleValue())));
        });
        object(properties, "theatron:npc.appearance.sounds").ifPresent(value -> playConfiguredSound(npc, value));
        object(properties, "theatron:npc.appearance.disguise").ifPresent(value -> {
            EntityType type = entityType(string(value, "type", ""));
            if (type != null) npc.data().setPersistent("theatron.appearance.disguise", type.getKey().toString());
        });
        object(properties, "theatron:npc.appearance.hitbox").ifPresent(value -> configureBounds(npc, value));
        applyPlayerScale(npc, properties);
        configureDisplay(npc, properties);
    }

    /** Paper player scale is independent from Citizens' custom BoundingBoxTrait. */
    private static void applyPlayerScale(NPC npc, Map<String, PropertyValue> properties) {
        if (!npc.isSpawned() || !(npc.getEntity() instanceof Player player)) return;
        org.bukkit.attribute.AttributeInstance attribute = player.getAttribute(org.bukkit.attribute.Attribute.SCALE);
        if (attribute != null) attribute.setBaseValue(playerScale(properties));
    }

    /** Reads the one canonical member while safely resetting absent or legacy-invalid values. */
    private static double playerScale(Map<String, PropertyValue> properties) {
        JsonObject value = object(properties, "theatron:npc.appearance.scale").orElse(null);
        if (value == null || !value.has("scale") || !value.get("scale").isJsonPrimitive()) return 1;
        try {
            double scale = value.get("scale").getAsDouble();
            return Double.isFinite(scale) && scale >= 0.0625 && scale <= 16 ? scale : 1;
        } catch (RuntimeException ignored) {
            return 1;
        }
    }

    static final class DesiredPlayerScales {
        private final Map<String, Double> scales = new HashMap<>();

        void retain(String key, Map<String, PropertyValue> properties) {
            scales.put(key, playerScale(properties));
        }

        void replay(String key, Object rawNpc) {
            Double scale = scales.get(key);
            if (scale != null && rawNpc instanceof NPC npc) applyPlayerScale(npc, Map.of(
                "theatron:npc.appearance.scale", scaleProperty(scale)));
        }

        void remove(String key) { scales.remove(key); }
        void clear() { scales.clear(); }
        boolean isEmpty() { return scales.isEmpty(); }

        private static PropertyValue scaleProperty(double scale) {
            JsonObject value = new JsonObject();
            value.addProperty("scale", scale);
            return new PropertyValue("object", value);
        }
    }

    /** Apply skin identity before first spawn; repeat syncs are a no-op for identical content. */
    private static void applySkinBeforeSpawn(NPC npc, Map<String, PropertyValue> properties) {
        SkinTrait skin = npc.getOrAddTrait(SkinTrait.class);
        JsonObject signed = object(properties, "theatron:npc.skin.signed-texture").orElse(null);
        String account = text(properties, "theatron:npc.skin.account").orElse("").trim();
        String texture = signed == null ? "" : string(signed, "value", string(signed, "texture", ""));
        String signature = signed == null ? "" : string(signed, "signature", "");
        String signedIdentity = signed == null ? "" : string(signed, "cacheKey", "");
        applySkin(new SkinOperations() {
            @Override public Object currentIdentity() { return npc.data().get(SKIN_CACHE_KEY); }
            @Override public void clearTexture() { skin.clearTexture(); }
            @Override public void applySigned(String identity, String signed, String value) {
                skin.setShouldUpdateSkins(false);
                skin.setSkinPersistent(identity, signed, value);
            }
            @Override public void applyMojang(String username) {
                skin.setShouldUpdateSkins(true);
                skin.setSkinName(username, true);
            }
            @Override public void persistIdentity(String identity) {
                npc.data().setPersistent(SKIN_CACHE_KEY, identity);
            }
        }, account, texture, signature, signedIdentity);
    }

    static void applySkin(
        SkinOperations operations,
        String account,
        String texture,
        String signature,
        String signedIdentity
    ) {
        String desired = skinIdentity(account, texture, signedIdentity);
        if (desired.equals(operations.currentIdentity())) return;
        operations.clearTexture();
        if (!texture.isBlank()) operations.applySigned(desired, signature, texture);
        else if (!"none".equals(desired)) operations.applyMojang(account);
        operations.persistIdentity(desired);
    }

    static String skinIdentity(String account, String texture, String signedIdentity) {
        if (!texture.isBlank()) {
            return "signed:" + (signedIdentity.isBlank() ? Integer.toHexString(texture.hashCode()) : signedIdentity);
        }
        return account.matches("[A-Za-z0-9_]{3,16}")
            ? "mojang:" + account.toLowerCase(Locale.ROOT)
            : "none";
    }

    static boolean skinMaterializationReady(
        String expectedIdentity,
        boolean signedTexture,
        Object currentIdentity,
        String resolvedTexture
    ) {
        if (!expectedIdentity.equals(currentIdentity)) return false;
        return !signedTexture || (resolvedTexture != null && !resolvedTexture.isBlank());
    }

    interface SkinOperations {
        Object currentIdentity();
        void clearTexture();
        void applySigned(String identity, String signature, String texture);
        void applyMojang(String account);
        void persistIdentity(String identity);
    }

    private static void applyEffects(NPC npc, JsonArray effects) {
        if (!(npc.getEntity() instanceof LivingEntity living)) return;
        for (JsonElement entry : effects) if (entry.isJsonObject()) {
            JsonObject value = entry.getAsJsonObject();
            String raw = unkey(string(value, "effect", "minecraft:speed")).toUpperCase(Locale.ROOT);
            org.bukkit.potion.PotionEffectType type = org.bukkit.potion.PotionEffectType.getByName(raw);
            if (type == null) continue;
            living.addPotionEffect(new org.bukkit.potion.PotionEffect(type, Math.max(1, number(value, "durationTicks", 100).intValue()),
                Math.max(0, number(value, "amplifier", 0).intValue()), false, !value.has("particles") || value.get("particles").getAsBoolean()));
        }
    }

    private static void playConfiguredSound(NPC npc, JsonObject value) {
        if (!npc.isSpawned()) return;
        String raw = string(value, "ambient", "");
        if (raw.isBlank()) return;
        try { npc.getEntity().getWorld().playSound(npc.getEntity().getLocation(), Sound.valueOf(unkey(raw).toUpperCase(Locale.ROOT)), 1f, 1f); }
        catch (IllegalArgumentException ignored) { }
    }

    private static void configureBounds(NPC npc, JsonObject value) {
        BoundingBoxTrait trait = npc.getOrAddTrait(BoundingBoxTrait.class);
        if (value.has("scale")) trait.setScale(Math.max(.01f, value.get("scale").getAsFloat()));
        if (value.has("width")) trait.setWidth(Math.max(.01f, value.get("width").getAsFloat()));
        if (value.has("height")) trait.setHeight(Math.max(.01f, value.get("height").getAsFloat()));
        if (value.has("offsetX") || value.has("offsetY") || value.has("offsetZ")) {
            npc.data().setPersistent("theatron.appearance.hitbox-offset", value.toString());
        }
    }

    private static void configureDisplay(NPC npc, Map<String, PropertyValue> properties) {
        if (!(npc.getEntity() instanceof org.bukkit.entity.Display display)) return;
        object(properties, "theatron:npc.display.scale").ifPresent(value -> {
            org.bukkit.util.Transformation current = display.getTransformation();
            display.setTransformation(new org.bukkit.util.Transformation(
                current.getTranslation(),
                current.getLeftRotation(),
                new org.joml.Vector3f(floatAt(value, "x", 1), floatAt(value, "y", 1), floatAt(value, "z", 1)),
                current.getRightRotation()));
        });
        object(properties, "theatron:npc.display.brightness").ifPresent(value -> display.setBrightness(new org.bukkit.entity.Display.Brightness(
            Math.max(0, Math.min(15, number(value, "blockLight", 15).intValue())), Math.max(0, Math.min(15, number(value, "skyLight", 15).intValue())))));
        text(properties, "theatron:npc.display.billboard").ifPresent(value -> {
            try { npc.getOrAddTrait(DisplayTrait.class).setBillboard(org.bukkit.entity.Display.Billboard.valueOf(unkey(value).toUpperCase(Locale.ROOT))); }
            catch (IllegalArgumentException ignored) { }
        });
        object(properties, "theatron:npc.display.interpolation").ifPresent(value -> {
            DisplayTrait trait = npc.getOrAddTrait(DisplayTrait.class);
            trait.setInterpolationDelay(Math.max(0, number(value, "delayTicks", 0).intValue()));
            trait.setInterpolationDuration(Math.max(0, number(value, "durationTicks", 0).intValue()));
        });
        decimal(properties, "theatron:npc.display.view-distance").ifPresent(value -> npc.getOrAddTrait(DisplayTrait.class).setViewRange(Math.max(.1f, value.floatValue())));
    }

    private static void applyPhysicsProperties(NPC npc, Map<String, PropertyValue> properties) {
        if (!(npc.getEntity() instanceof LivingEntity living)) return;
        bool(properties, "theatron:npc.physics.vulnerability").ifPresent(value -> npc.setProtected(!value));
        object(properties, "theatron:npc.physics.vulnerability").ifPresent(value -> {
            boolean invulnerable = value.has("invulnerable") && value.get("invulnerable").getAsBoolean();
            npc.setProtected(invulnerable); living.setInvulnerable(invulnerable);
        });
        var collisions = bool(properties, "theatron:npc.physics.collisions");
        if (collisions.isPresent()) {
            boolean collidable = collisions.get();
            npc.data().setPersistent(NPC.Metadata.COLLIDABLE, collidable);
            living.setCollidable(collidable);
        } else {
            npc.data().remove(NPC.Metadata.COLLIDABLE);
            living.setCollidable(!npc.isProtected());
        }
        bool(properties, "theatron:npc.physics.targetability").ifPresent(value -> npc.getOrAddTrait(TargetableTrait.class).setTargetable(value));
        object(properties, "theatron:npc.physics.attributes").ifPresent(value -> {
            AttributeTrait trait = npc.getOrAddTrait(AttributeTrait.class);
            setAttribute(trait, org.bukkit.attribute.Attribute.MAX_HEALTH, value, "maxHealth");
            setAttribute(trait, org.bukkit.attribute.Attribute.MOVEMENT_SPEED, value, "movementSpeed");
            setAttribute(trait, org.bukkit.attribute.Attribute.ATTACK_DAMAGE, value, "attackDamage");
        });
        object(properties, "theatron:npc.physics.hitbox").ifPresent(value -> configureBounds(npc, value));
        object(properties, "theatron:npc.physics.forcefield").ifPresent(value -> {
            if (value.has("enabled") && !value.get("enabled").getAsBoolean()) return;
            ForcefieldTrait trait = npc.getOrAddTrait(ForcefieldTrait.class);
            trait.setWidth(number(value, "radius", 2).doubleValue()); trait.setHeight(number(value, "height", 2).doubleValue());
            trait.setStrength(number(value, "strength", .4).doubleValue());
        });
        object(properties, "theatron:npc.physics.pickup-drop").ifPresent(value -> living.setCanPickupItems(value.has("pickup") && value.get("pickup").getAsBoolean()));
        object(properties, "theatron:npc.physics.mount").ifPresent(value -> {
            Entity vehicle = resolveEntity(npc, null, string(value, "vehicle", ""));
            if (vehicle != null) vehicle.addPassenger(living);
        });
        bool(properties, "theatron:npc.physics.controllable").ifPresent(value -> setControllable(npc, value));
        object(properties, "theatron:npc.physics.chunk-loading").ifPresent(value -> {
            if (value.has("keepLoaded")) npc.data().setPersistent("theatron.physics.keep-loaded",
                value.get("keepLoaded").getAsBoolean());
        });
        object(properties, "theatron:npc.physics.environment").ifPresent(value -> {
            if (value.has("particles") && value.get("particles").getAsBoolean()) living.getWorld().spawnParticle(Particle.HAPPY_VILLAGER, living.getLocation().add(0, 1, 0), 3);
        });
    }

    private static void setAttribute(AttributeTrait trait, org.bukkit.attribute.Attribute attribute, JsonObject value, String key) {
        if (value.has(key)) trait.setAttributeValue(attribute, Math.max(0, value.get(key).getAsDouble()));
    }

    private static void setControllable(NPC npc, boolean enabled) {
        Controllable trait = npc.getOrAddTrait(Controllable.class);
        try {
            Field field = Controllable.class.getDeclaredField("enabled");
            field.setAccessible(true);
            field.setBoolean(trait, enabled);
        } catch (ReflectiveOperationException ignored) {
            if (enabled) npc.addTrait(Controllable.class);
        }
    }

    /** Species settings use Citizens' versioned traits, so they survive despawn and work on Paper 1.21+. */
    private static void applyEntityProperties(NPC npc, Map<String, PropertyValue> properties) {
        bool(properties, "theatron:npc.entity.allay.dance").ifPresent(value -> npc.getOrAddTrait(AllayTrait.class).setDancing(value));
        text(properties, "theatron:npc.entity.armadillo.state").ifPresent(value -> {
            ArmadilloTrait.ArmadilloState state = enumValue(ArmadilloTrait.ArmadilloState.class, value);
            if (state != null) npc.getOrAddTrait(ArmadilloTrait.class).setState(state);
        });
        text(properties, "theatron:npc.entity.axolotl.variant").ifPresent(value -> {
            org.bukkit.entity.Axolotl.Variant variant = enumValue(org.bukkit.entity.Axolotl.Variant.class, value);
            if (variant != null) npc.getOrAddTrait(AxolotlTrait.class).setVariant(variant);
        });
        bool(properties, "theatron:npc.entity.axolotl.play-dead").ifPresent(value -> npc.getOrAddTrait(AxolotlTrait.class).setPlayingDead(value));
        text(properties, "theatron:npc.entity.bat.state").ifPresent(value -> npc.getOrAddTrait(BatTrait.class).setAwake(!"hanging".equals(unkey(value))));
        object(properties, "theatron:npc.entity.bee.nectar-stinger-anger").ifPresent(value -> {
            BeeTrait trait = npc.getOrAddTrait(BeeTrait.class); setBoolean(value, "nectar", trait::setNectar); setBoolean(value, "stung", trait::setStung);
            if (value.has("angerTicks")) trait.setAnger(Math.max(0, value.get("angerTicks").getAsInt()));
        });
        text(properties, "theatron:npc.entity.camel.pose").ifPresent(value -> {
            CamelTrait.CamelPose pose = enumValue(CamelTrait.CamelPose.class, value);
            if (pose != null) npc.getOrAddTrait(CamelTrait.class).setPose(pose);
        });
        object(properties, "theatron:npc.entity.cat-ocelot.variant-sit-collar").ifPresent(value -> {
            CatTrait trait = npc.getOrAddTrait(CatTrait.class); setBoolean(value, "sitting", trait::setSitting);
            DyeColor color = dye(value, "collarColor"); if (color != null) trait.setCollarColor(color);
            if (value.has("variant")) {
                org.bukkit.entity.Cat.Type variant = Registry.CAT_VARIANT.get(key(value.get("variant").getAsString()));
                if (variant != null) trait.setType(variant);
            }
        });
        object(properties, "theatron:npc.entity.chicken-cow-pig.variants").ifPresent(value -> applyFarmVariant(npc, value));
        bool(properties, "theatron:npc.entity.creeper.powered").ifPresent(value -> { if (npc.getEntity() instanceof org.bukkit.entity.Creeper creeper) creeper.setPowered(value); });
        object(properties, "theatron:npc.entity.ender-dragon.phase").ifPresent(value -> {
            if (value.has("phase")) { org.bukkit.entity.EnderDragon.Phase phase = enumValue(org.bukkit.entity.EnderDragon.Phase.class, value.get("phase").getAsString()); if (phase != null) npc.getOrAddTrait(EnderDragonTrait.class).setPhase(phase); }
        });
        object(properties, "theatron:npc.entity.fox.states").ifPresent(value -> {
            FoxTrait trait = npc.getOrAddTrait(FoxTrait.class); setBoolean(value, "sitting", trait::setSitting); setBoolean(value, "sleeping", trait::setSleeping); setBoolean(value, "crouching", trait::setCrouching);
            if (value.has("variant")) { org.bukkit.entity.Fox.Type type = enumValue(org.bukkit.entity.Fox.Type.class, value.get("variant").getAsString()); if (type != null) trait.setType(type); }
        });
        text(properties, "theatron:npc.entity.frog.variant").ifPresent(value -> { org.bukkit.entity.Frog.Variant variant = Registry.FROG_VARIANT.get(key(value)); if (variant != null) npc.getOrAddTrait(FrogTrait.class).setVariant(variant); });
        object(properties, "theatron:npc.entity.goat.horns").ifPresent(value -> { GoatTrait trait = npc.getOrAddTrait(GoatTrait.class); setBoolean(value, "leftHorn", trait::setLeftHorn); setBoolean(value, "rightHorn", trait::setRightHorn); });
        object(properties, "theatron:npc.entity.llama.properties").ifPresent(value -> { LlamaTrait trait = npc.getOrAddTrait(LlamaTrait.class); if (value.has("strength")) trait.setStrength(Math.max(1, Math.min(5, value.get("strength").getAsInt()))); org.bukkit.entity.Llama.Color color = enumValue(org.bukkit.entity.Llama.Color.class, string(value, "color", "")); if (color != null) trait.setColor(color); });
        object(properties, "theatron:npc.entity.panda.genes-states").ifPresent(value -> { PandaTrait trait = npc.getOrAddTrait(PandaTrait.class); setBoolean(value, "sitting", trait::setSitting); setBoolean(value, "rolling", trait::setRolling); if (value.has("mainGene")) { org.bukkit.entity.Panda.Gene gene = enumValue(org.bukkit.entity.Panda.Gene.class, value.get("mainGene").getAsString()); if (gene != null) trait.setMainGene(gene); } if (value.has("hiddenGene")) { org.bukkit.entity.Panda.Gene gene = enumValue(org.bukkit.entity.Panda.Gene.class, value.get("hiddenGene").getAsString()); if (gene != null) trait.setHiddenGene(gene); } });
        object(properties, "theatron:npc.entity.parrot-rabbit.variants").ifPresent(value -> applyPetVariant(npc, value));
        decimal(properties, "theatron:npc.entity.phantom-slime.size").ifPresent(value -> { if (npc.getEntity() instanceof org.bukkit.entity.Phantom) npc.getOrAddTrait(PhantomTrait.class).setSize(Math.max(0, value.intValue())); else if (npc.getEntity() instanceof org.bukkit.entity.Slime slime) slime.setSize(Math.max(1, value.intValue())); });
        bool(properties, "theatron:npc.entity.piglin.dance").ifPresent(value -> npc.getOrAddTrait(PiglinTrait.class).setDancing(value));
        bool(properties, "theatron:npc.entity.polar-bear.standing").ifPresent(value -> npc.getOrAddTrait(PolarBearTrait.class).setRearing(value));
        decimal(properties, "theatron:npc.entity.pufferfish.puff").ifPresent(value -> npc.getOrAddTrait(PufferFishTrait.class).setPuffState(Math.max(0, Math.min(2, value.intValue()))));
        object(properties, "theatron:npc.entity.sheep.color-sheared").ifPresent(value -> { SheepTrait trait = npc.getOrAddTrait(SheepTrait.class); DyeColor color = dye(value, "color"); if (color != null) trait.setColor(color); setBoolean(value, "sheared", trait::setSheared); });
        object(properties, "theatron:npc.entity.shulker.peek-color").ifPresent(value -> { ShulkerTrait trait = npc.getOrAddTrait(ShulkerTrait.class); if (value.has("peek")) trait.setPeek(Math.max(0, Math.min(100, value.get("peek").getAsInt()))); DyeColor color = dye(value, "color"); if (color != null) trait.setColor(color); });
        text(properties, "theatron:npc.entity.sniffer.state").ifPresent(value -> { SnifferTrait.SnifferState state = enumValue(SnifferTrait.SnifferState.class, value); if (state != null) npc.getOrAddTrait(SnifferTrait.class).setState(state); });
        object(properties, "theatron:npc.entity.snow-golem.pumpkin-snow").ifPresent(value -> { SnowmanTrait trait = npc.getOrAddTrait(SnowmanTrait.class); if (value.has("pumpkin")) trait.setDerp(!value.get("pumpkin").getAsBoolean()); setBoolean(value, "snowTrail", trait::setFormSnow); });
        text(properties, "theatron:npc.entity.spellcaster.spell").ifPresent(value -> { org.bukkit.entity.Spellcaster.Spell spell = enumValue(org.bukkit.entity.Spellcaster.Spell.class, value); if (spell != null) npc.getOrAddTrait(SpellcasterTrait.class).setSpell(spell); });
        object(properties, "theatron:npc.entity.tropical-fish.pattern").ifPresent(value -> { TropicalFishTrait trait = npc.getOrAddTrait(TropicalFishTrait.class); DyeColor body = dye(value, "bodyColor"); if (body != null) trait.setBodyColor(body); DyeColor patternColor = dye(value, "patternColor"); if (patternColor != null) trait.setPatternColor(patternColor); if (value.has("pattern")) { org.bukkit.entity.TropicalFish.Pattern pattern = enumValue(org.bukkit.entity.TropicalFish.Pattern.class, value.get("pattern").getAsString()); if (pattern != null) trait.setPattern(pattern); } });
        bool(properties, "theatron:npc.entity.vex.charging").ifPresent(value -> { if (npc.getEntity() instanceof org.bukkit.entity.Vex vex) vex.setCharging(value); });
        object(properties, "theatron:npc.entity.villager.properties").ifPresent(value -> { VillagerTrait trait = npc.getOrAddTrait(VillagerTrait.class); if (value.has("level")) trait.setLevel(Math.max(1, Math.min(5, value.get("level").getAsInt()))); if (value.has("type")) { org.bukkit.entity.Villager.Type type = Registry.VILLAGER_TYPE.get(key(value.get("type").getAsString())); if (type != null) trait.setType(type); } });
        object(properties, "theatron:npc.entity.wither.defence").ifPresent(value -> { WitherTrait trait = npc.getOrAddTrait(WitherTrait.class); if (value.has("invulnerableTicks")) trait.setInvulnerableTicks(Math.max(0, value.get("invulnerableTicks").getAsInt())); setBoolean(value, "shielded", trait::setBlocksArrows); });
        object(properties, "theatron:npc.entity.armor-stand.properties").ifPresent(value -> { ArmorStandTrait trait = npc.getOrAddTrait(ArmorStandTrait.class); setBoolean(value, "small", trait::setSmall); setBoolean(value, "arms", trait::setHasArms); setBoolean(value, "basePlate", trait::setHasBaseplate); setBoolean(value, "marker", trait::setMarker); });
        object(properties, "theatron:npc.entity.item-frame.properties").ifPresent(value -> applyFrame(npc, value));
        object(properties, "theatron:npc.entity.end-crystal.properties").ifPresent(value -> setBoolean(value, "showBottom", npc.getOrAddTrait(EnderCrystalTrait.class)::setShowBase));
        object(properties, "theatron:npc.entity.display.properties").ifPresent(value -> { if (value.has("viewRange")) npc.getOrAddTrait(DisplayTrait.class).setViewRange(Math.max(.1f, value.get("viewRange").getAsFloat())); });
    }

    private static void applyFarmVariant(NPC npc, JsonObject value) {
        // Chicken/Cow variants were introduced after Paper 1.21.4. Pig's portable part is
        // still meaningful on every 1.21 server and the requested variant remains in metadata.
        if (npc.getEntity() instanceof org.bukkit.entity.Pig pig && value.has("saddled")) pig.setSaddle(value.get("saddled").getAsBoolean());
        npc.data().setPersistent("theatron.entity.farm-variant", value.toString());
    }

    private static void applyPetVariant(NPC npc, JsonObject value) {
        if (npc.getEntity() instanceof org.bukkit.entity.Parrot) { org.bukkit.entity.Parrot.Variant variant = enumValue(org.bukkit.entity.Parrot.Variant.class, string(value, "variant", "")); if (variant != null) npc.getOrAddTrait(ParrotTrait.class).setVariant(variant); }
        else if (npc.getEntity() instanceof org.bukkit.entity.Rabbit rabbit && value.has("variant")) { org.bukkit.entity.Rabbit.Type type = enumValue(org.bukkit.entity.Rabbit.Type.class, value.get("variant").getAsString()); if (type != null) rabbit.setRabbitType(type); }
    }

    private static void applyFrame(NPC npc, JsonObject value) {
        ItemFrameTrait trait = npc.getOrAddTrait(ItemFrameTrait.class);
        if (value.has("item")) { Material material = Material.matchMaterial(value.get("item").getAsString()); if (material != null && material.isItem()) trait.setItem(new ItemStack(material)); }
        if (value.has("rotation")) trait.setRotation(org.bukkit.Rotation.values()[Math.max(0, Math.min(org.bukkit.Rotation.values().length - 1, value.get("rotation").getAsInt()))]);
        setBoolean(value, "fixed", trait::setFixed); setBoolean(value, "visible", trait::setVisible);
    }

    private static DyeColor dye(JsonObject value, String key) { return value.has(key) ? enumValue(DyeColor.class, value.get(key).getAsString()) : null; }
    private static NamespacedKey key(String raw) { return NamespacedKey.fromString(raw.contains(":") ? raw : "minecraft:" + raw); }
    private static void setBoolean(JsonObject value, String key, java.util.function.Consumer<Boolean> setter) { if (value.has(key)) setter.accept(value.get(key).getAsBoolean()); }
    private static <E extends Enum<E>> E enumValue(Class<E> type, String raw) {
        if (raw == null || raw.isBlank()) return null;
        try { return Enum.valueOf(type, unkey(raw).replace('-', '_').toUpperCase(Locale.ROOT)); }
        catch (IllegalArgumentException ignored) { return null; }
    }

    private void applyLifecycleProperties(NPC npc, Map<String, PropertyValue> properties) {
        object(properties, "theatron:npc.identity.metadata").ifPresent(value -> value.entrySet().forEach(entry ->
            npc.data().setPersistent("theatron.metadata." + entry.getKey(), entry.getValue().toString())));
        text(properties, "theatron:npc.identity.registry").ifPresent(value -> npc.data().setPersistent("theatron.registry", value));
        text(properties, "theatron:npc.lifecycle.anchor").ifPresent(value -> npc.data().setPersistent("theatron.anchor", value));
        text(properties, "theatron:npc.lifecycle.template").ifPresent(value -> npc.data().setPersistent("theatron.template", value));
        decimal(properties, "theatron:npc.lifecycle.ttl").ifPresent(value -> {
            String id = externalId(npc); if (id != null) expiresAt.put(id, System.currentTimeMillis() + Math.max(0, value.longValue()) * 1_000L);
        });
        text(properties, "theatron:npc.lifecycle.chunk-policy").ifPresent(value -> {
            npc.data().setPersistent("theatron.lifecycle.chunk-policy", value);
        });
    }

    private static void applyAdvancedNavigation(NPC npc, Map<String, PropertyValue> properties) {
        var parameters = npc.getNavigator().getDefaultParameters();
        bool(properties, "theatron:npc.navigation.doors").ifPresent(value -> npc.data().setPersistent("theatron.navigation.doors", value));
        text(properties, "theatron:npc.navigation.stuck-action").ifPresent(value -> npc.data().setPersistent("theatron.navigation.stuck-action", value));
        bool(properties, "theatron:npc.navigation.aggressive").ifPresent(value -> npc.data().setPersistent("theatron.navigation.aggressive", value));
        text(properties, "theatron:npc.navigation.attack-strategy").ifPresent(value -> npc.data().setPersistent("theatron.navigation.attack-strategy", value));
        object(properties, "theatron:npc.navigation.target-mapper").ifPresent(value -> parameters.entityTargetLocationMapper(target -> target.getLocation().add(
            number(value, "offsetX", 0).doubleValue(), number(value, "offsetY", 0).doubleValue(), number(value, "offsetZ", 0).doubleValue())));
        object(properties, "theatron:npc.navigation.look-at").ifPresent(value -> {
            if (value.has("enabled") && !value.get("enabled").getAsBoolean()) parameters.lookAtFunction(null);
        });
        object(properties, "theatron:npc.navigation.debug").ifPresent(value -> parameters.debug(!value.has("path") || value.get("path").getAsBoolean()));
    }

    private void applyCombatProperties(NPC npc, Map<String, PropertyValue> properties) {
        String key = externalId(npc); if (key == null) return;
        Goal previous = goals.getOrDefault(key, new Goal("passive", List.of(), 16, false, 5));
        boolean aggressive = bool(properties, "theatron:npc.combat.aggressive").orElse("hunt".equals(previous.stance()));
        JsonObject timing = object(properties, "theatron:npc.combat.range-delay").orElse(null);
        double range = timing == null ? previous.range() : Math.max(0, number(timing, "range", previous.range()).doubleValue());
        object(properties, "theatron:npc.combat.vulnerability-targetability").ifPresent(value -> {
            if (value.has("vulnerable")) npc.setProtected(!value.get("vulnerable").getAsBoolean());
            if (value.has("targetable")) npc.getOrAddTrait(TargetableTrait.class).setTargetable(value.get("targetable").getAsBoolean());
        });
        goals.put(key, new Goal(aggressive ? "hunt" : previous.stance(), previous.targets(), range, previous.respawn(), previous.respawnSeconds()));
    }

    private void applyVisibilityProperties(NPC npc, Map<String, PropertyValue> properties) {
        if (!npc.isSpawned()) return;
        object(properties, "theatron:npc.visibility.show-hide").ifPresent(value -> setViewerVisibility(npc, string(value, "viewer", ""), !value.has("visible") || value.get("visible").getAsBoolean()));
        list(properties, "theatron:npc.visibility.allowlist").ifPresent(value -> value.forEach(entry -> setViewerVisibility(npc, entry.getAsString(), true)));
        list(properties, "theatron:npc.visibility.denylist").ifPresent(value -> value.forEach(entry -> setViewerVisibility(npc, entry.getAsString(), false)));
        list(properties, "theatron:npc.visibility.uuid").ifPresent(value -> value.forEach(entry -> setViewerVisibility(npc, entry.getAsString(), true)));
        list(properties, "theatron:npc.visibility.permission").ifPresent(value -> {
            for (JsonElement entry : value) {
                String permission = entry.isJsonObject() ? string(entry.getAsJsonObject(), "value", "") : entry.getAsString();
                for (Player player : npc.getEntity().getWorld().getPlayers()) if (!permission.isBlank()) {
                    if (player.hasPermission(permission)) player.showEntity(plugin, npc.getEntity()); else player.hideEntity(plugin, npc.getEntity());
                }
            }
        });
    }

    private void setViewerVisibility(NPC npc, String viewer, boolean visible) {
        if (viewer == null || viewer.isBlank()) return;
        Player player = Bukkit.getPlayerExact(viewer);
        if (player == null) try { player = Bukkit.getPlayer(UUID.fromString(viewer)); } catch (IllegalArgumentException ignored) { }
        if (player == null) return;
        if (visible) player.showEntity(plugin, npc.getEntity()); else player.hideEntity(plugin, npc.getEntity());
    }

    /**
     * Glow and its colour belong to Citizens: the colour is its own NPC team's ({@link ScoreboardTrait}),
     * the flag its {@code GLOWING} metadata, which it re-applies on every spawn. A second team of ours
     * on the main scoreboard put the same name in two teams; the client then held it in one of them,
     * and removing it from the other was an exception that disconnected the player.
     */
    private void applyGlow(NPC npc, JsonObject value, List<String> warnings) {
        boolean enabled = !value.has("enabled") || value.get("enabled").getAsBoolean();
        if (!enabled) {
            clearGlow(npc);
            return;
        }
        String requested = string(value, "color", "white");
        ChatColor color = glowColor(requested);
        if (color == null) {
            warnings.add("Glow color '" + requested + "' is not one of Minecraft's 16 team colors; using white");
            color = ChatColor.WHITE;
        }
        dropLegacyGlowTeams(Bukkit.getScoreboardManager().getMainScoreboard(), npc);
        ScoreboardTrait scoreboard = npc.getOrAddTrait(ScoreboardTrait.class);
        scoreboard.setColor(color);
        npc.data().setPersistent(NPC.Metadata.GLOWING, true);
        // Citizens' own tick applies the colour to its team; the flag is shown now, not a tick later.
        if (npc.isSpawned() && npc.getEntity() != null) npc.getEntity().setGlowing(true);
    }

    private static void clearGlow(NPC npc) {
        dropLegacyGlowTeams(Bukkit.getScoreboardManager().getMainScoreboard(), npc);
        if (!npc.data().has(NPC.Metadata.GLOWING)) return;
        npc.data().setPersistent(NPC.Metadata.GLOWING, false);
        if (npc.getEntity() != null) npc.getEntity().setGlowing(false);
    }

    /**
     * Earlier releases put glow in a {@code thn<id>} team on the main scoreboard. Those teams are
     * unregistered whole, never emptied entry by entry: removing a team drops its names on the client
     * without checking them, while removing one name the client holds in Citizens' team throws.
     */
    private static void dropLegacyGlowTeams(Scoreboard scoreboard, NPC npc) {
        List<Team> legacy = scoreboard.getTeams().stream().filter(team -> team.getName().startsWith("thn")).toList();
        if (legacy.isEmpty()) return;
        String entry = npc.getEntity() == null ? null : npc.getEntity().getScoreboardEntryName();
        for (Team team : legacy) {
            if (isLegacyGlowTeam(team, glowTeamName(npc), entry)) team.unregister();
        }
    }

    static boolean isLegacyGlowTeam(Team team, String ownName, String entry) {
        if (team == null || !team.getName().startsWith("thn")) return false;
        return team.getName().equals(ownName) || entry != null && !entry.isBlank() && team.hasEntry(entry);
    }

    private static String glowTeamName(NPC npc) {
        return "thn" + Integer.toUnsignedString(npc.getId(), 36);
    }

    static ChatColor glowColor(String value) {
        if (value == null) return ChatColor.WHITE;
        String normalized = value.trim().toUpperCase(Locale.ROOT).replace('-', '_').replace(' ', '_');
        if (normalized.equals("PURPLE")) normalized = "DARK_PURPLE";
        if (normalized.equals("PINK")) normalized = "LIGHT_PURPLE";
        try {
            ChatColor color = ChatColor.valueOf(normalized);
            return color.isColor() ? color : null;
        } catch (IllegalArgumentException ignored) {
            return null;
        }
    }

    private static void face(NPC npc, Float yaw, Float pitch) {
        if (!npc.isSpawned()) return;
        Location location = npc.getEntity().getLocation();
        location.setYaw(yaw == null ? location.getYaw() : yaw);
        location.setPitch(pitch == null ? location.getPitch() : Math.max(-90, Math.min(90, pitch)));
        npc.faceLocation(location.clone().add(location.getDirection()));
    }

    private void faceTarget(NPC npc, JsonObject value) {
        if (!npc.isSpawned()) return;
        String target = string(value, "target", "").trim();
        Location location = null;
        if (value.has("x") && value.has("y") && value.has("z")) {
            World world = Bukkit.getWorld(string(value, "world", npc.getEntity().getWorld().getKey().toString()));
            if (world != null) location = new Location(world, value.get("x").getAsDouble(), value.get("y").getAsDouble(), value.get("z").getAsDouble());
        } else if ("player".equalsIgnoreCase(string(value, "kind", ""))) {
            Player player = Bukkit.getPlayerExact(target); if (player != null) location = player.getEyeLocation();
        } else if ("npc".equalsIgnoreCase(string(value, "kind", ""))) {
            NPC other = find(target); if (other != null && other.isSpawned()) location = other.getEntity().getLocation().add(0, other.getEntity().getHeight() * .85, 0);
        } else if (target.matches("-?\\d+(?:\\.\\d+)?[, ]+-?\\d+(?:\\.\\d+)?[, ]+-?\\d+(?:\\.\\d+)?")) {
            String[] coordinates = target.split("[, ]+");
            location = new Location(npc.getEntity().getWorld(), Double.parseDouble(coordinates[0]), Double.parseDouble(coordinates[1]), Double.parseDouble(coordinates[2]));
        }
        if (location != null) npc.faceLocation(location);
    }

    @EventHandler public void onRightClick(NPCRightClickEvent event) {
        String key = externalId(event.getNPC());
        // The conversation core decides what a click on the NPC a player is talking to means (ADR-0151).
        if (key != null && conversations.interact(event.getClicker(), key)) return;
        fireFlowStart(event.getNPC(), event.getClicker(), FlowTriggerRuntime::npcRightClick);
    }
    /**
     * Every hit on an NPC. Citizens cancels hits on a protected NPC at LOWEST and any plugin may cancel
     * one later, so this reads the final verdict at MONITOR, cancelled or not: a player's swing is a
     * left-click either way, while everything after it needs damage the NPC really took.
     */
    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = false) public void onDamage(EntityDamageByEntityEvent event) {
        NPC npc = registry.isNPC(event.getEntity()) ? registry.getNPC(event.getEntity()) : null;
        if (npc == null) return;
        fireFlowStart(npc, leftClicker(event.getCause(), event.getDamager()), FlowTriggerRuntime::npcLeftClick);
        if (event.isCancelled()) return;
        String key = externalId(npc);
        if (key != null) {
            Map<String, Object> values = new LinkedHashMap<>();
            values.put("npcKey", key);
            values.put("attacker", event.getDamager().getType().getKey() == null
                ? event.getDamager().getType().name().toLowerCase(Locale.ROOT) : event.getDamager().getType().getKey().toString());
            values.put("entityType", event.getEntityType().getKey() == null
                ? event.getEntityType().name().toLowerCase(Locale.ROOT) : event.getEntityType().getKey().toString());
            values.put("amount", event.getFinalDamage());
            Player attacker = event.getDamager() instanceof Player player ? player : null;
            emit("npc.attacked", attacker, event.getEntity().getLocation(), values, "npc");
        }
        fireFlowStart(npc, damagingPlayer(event.getCause(), event.getDamager()), FlowTriggerRuntime::npcDamaged);
        Goal goal = key == null ? null : goals.get(key);
        if (goal != null && "defend".equals(goal.stance()) && isValidTarget(npc, event.getDamager(), goal, false)) {
            combatTargets.put(key, event.getDamager().getUniqueId());
            npc.getNavigator().setTarget(event.getDamager(), true);
        }
    }
    @EventHandler public void onDeath(NPCDeathEvent event) {
        String key = externalId(event.getNPC());
        if (key == null) return;
        Player killer = event.getNPC().getEntity() instanceof LivingEntity living ? living.getKiller() : null;
        Map<String, Object> values = new LinkedHashMap<>();
        values.put("npcKey", key);
        if (killer != null) values.put("killer", killer.getUniqueId().toString());
        emit("npc.died", killer, event.getNPC().getEntity() == null ? null : event.getNPC().getEntity().getLocation(), values, "npc");
        conversations.clearByAnchor(key);
        Goal goal = goals.get(key);
        Location home = homes.get(key);
        long epoch = deploymentEpochs.getOrDefault(key, 0L);
        if (goal != null && goal.respawn() && home != null) {
            deathRespawns.add(key);
            Location respawnHome = home.clone();
            plugin.getServer().getScheduler().runTaskLater(plugin, () -> {
                NPC npc = find(key);
                if (npc != null && !npc.isSpawned()
                    && deploymentEpochs.getOrDefault(key, -1L) == epoch
                    && goals.containsKey(key)) {
                    deathRespawns.remove(key);
                    npc.spawn(respawnHome);
                } else {
                    deathRespawns.remove(key);
                }
            }, goal.respawnSeconds() * 20L);
        }
    }

    @EventHandler public void onNpcLookTarget(NPCLookCloseChangeTargetEvent event) {
        NPC npc = event.getNPC();
        String key = externalId(npc);
        if (event.getNewTarget() == null && key != null && canRestoreBaseOrientation(key, npc)) {
            restoreBaseOrientation(key, npc);
        }
    }
    @EventHandler public void onNpcRemove(NPCRemoveEvent event) {
        invalidateRenderTarget(event.getNPC());
    }
    @EventHandler public void onNpcSpawn(NPCSpawnEvent event) {
        String key = externalId(event.getNPC());
        if (key != null) restoreBaseOrientation(key, event.getNPC());
        replayDesiredPlayerScale(event.getNPC());
        scheduleEquipmentSync(event.getNPC());
    }
    @EventHandler public void onNpcDespawn(NPCDespawnEvent event) {
        String key = externalId(event.getNPC());
        if (key != null && !deathRespawns.remove(key)) deploymentEpochs.merge(key, 1L, Long::sum);
        if (key != null) conversations.clearByAnchor(key);
    }

    @EventHandler(priority = org.bukkit.event.EventPriority.MONITOR, ignoreCancelled = true)
    public void onRenderTargetSpawnCommitted(NPCSpawnEvent event) {
        if (!event.isCancelled()) {
            renderTargetLifecycle.onSpawnCommitted(externalId(event.getNPC()));
        }
    }

    @EventHandler(priority = org.bukkit.event.EventPriority.MONITOR, ignoreCancelled = true)
    public void onRenderTargetDespawnCommitted(NPCDespawnEvent event) {
        if (!event.isCancelled()) {
            renderTargetLifecycle.onDespawnCommitted(externalId(event.getNPC()));
        }
    }

    @EventHandler
    public void onQuit(PlayerQuitEvent event) {
        UUID playerId = event.getPlayer().getUniqueId();
        conversations.clear(event.getPlayer());
        cleanupPlayerActions(playerId);
    }

    @EventHandler public void onWorldChange(PlayerChangedWorldEvent event) {
        cleanupPlayerActions(event.getPlayer().getUniqueId());
    }

    /** One of the Flow runtime's NPC starts, which all share this shape. */
    @FunctionalInterface
    private interface FlowNpcStart {
        void fire(FlowTriggerRuntime runtime, String ownerKey, String ownerLabel, Player player, Location location);
    }

    /** Runs the NPC's Flow start for a player; the runtime is looked up per event because Flow may reload. */
    private void fireFlowStart(NPC npc, Player player, FlowNpcStart start) {
        String key = externalId(npc);
        FlowTriggerRuntime triggers = flowTriggers.get();
        if (triggers != null && key != null && player != null && npc.isSpawned()) {
            start.fire(triggers, key, npc.getName(), player, npc.getEntity().getLocation());
        }
    }

    /** The player who left-clicked: a hit that is their own melee swing, not a sweep, thorns or a projectile. */
    static Player leftClicker(DamageCause cause, Entity damager) {
        return cause == DamageCause.ENTITY_ATTACK && damager instanceof Player player ? player : null;
    }

    /** The player who dealt the damage, directly or with their projectile; nobody for thorns, a mob or an ownerless projectile. */
    static Player damagingPlayer(DamageCause cause, Entity damager) {
        if (cause == DamageCause.THORNS) return null;
        if (damager instanceof Player player) return player;
        return damager instanceof Projectile projectile && projectile.getShooter() instanceof Player shooter ? shooter : null;
    }

    /** Reports players entering the radius of every spawned NPC whose workflow starts on proximity. */
    private void tickProximity() {
        FlowTriggerRuntime triggers = flowTriggers.get();
        Map<String, Integer> radii = triggers == null ? Map.of() : triggers.npcProximityRadii();
        Set<String> observed = new HashSet<>();
        if (!radii.isEmpty()) {
            Map<UUID, Player> online = new HashMap<>();
            Map<UUID, NpcProximityTracker.Position> positions = new HashMap<>();
            for (Player player : plugin.getServer().getOnlinePlayers()) {
                // Dead and spectating players count as outside, so coming back within the radius is an entry.
                if (player.isDead() || player.getGameMode() == GameMode.SPECTATOR) continue;
                online.put(player.getUniqueId(), player);
                positions.put(player.getUniqueId(), proximityPosition(player.getLocation()));
            }
            for (NPC npc : registry) {
                String key = externalId(npc);
                Integer radius = key == null ? null : radii.get(key);
                if (radius == null || !npc.isSpawned() || npc.getEntity() == null) continue;
                observed.add(key);
                Location center = npc.getEntity().getLocation();
                for (UUID entered : proximity.update(key, proximityPosition(center), radius, positions)) {
                    triggers.npcProximity(key, npc.getName(), online.get(entered), center);
                }
            }
        }
        proximity.retain(observed);
    }

    private static NpcProximityTracker.Position proximityPosition(Location location) {
        return new NpcProximityTracker.Position(location.getWorld().getName(), location.getX(), location.getY(), location.getZ());
    }

    private void emit(String eventType, Player player, Location location, Map<String, ?> values, String source) {
        GameplayEventSink sink = gameplayEvents.get();
        if (sink == null) return;
        sink.emit(new GameplayEventSink.Occurrence(
            "npc:" + eventType + ":" + UUID.randomUUID(), eventType,
            player == null ? null : player.getUniqueId(), position(location), values, source, "npc:" + eventType));
    }

    private static GameplayEventSink.Position position(Location location) {
        if (location == null || location.getWorld() == null) return null;
        return new GameplayEventSink.Position(location.getWorld().getName(), location.getX(), location.getY(), location.getZ(), location.getYaw(), location.getPitch());
    }

    private void replayDesiredPlayerScale(NPC npc) {
        String key = externalId(npc);
        if (key == null) return;
        Runnable replay = () -> desiredPlayerScales.replay(key, npc);
        if (Bukkit.isPrimaryThread()) replay.run();
        else plugin.getServer().getScheduler().runTask(plugin, replay);
    }

    private static Entity resolveEntity(NPC npc, Player player, String target) {
        if ("player".equals(target) && player != null) return player;
        if ("nearest-entity".equals(target) && npc.isSpawned()) return npc.getEntity().getNearbyEntities(12, 6, 12).stream().findFirst().orElse(null);
        Player named = Bukkit.getPlayerExact(target); return named;
    }

    private boolean presenceAction(String key, NPC npc, String operation, String name) {
        switch (operation) {
            case "hide" -> { cleanupTransientAction(key, npc); if (npc.isSpawned() && !npc.despawn()) return false; }
            case "rename" -> npc.setName(name.substring(0, Math.min(64, name.length())));
            default -> { if (!npc.isSpawned() && (npc.getStoredLocation() == null || !npc.spawn(npc.getStoredLocation()))) return false; }
        }
        store.saveToDisk();
        return true;
    }

    private boolean movementAction(String key, NPC npc, Player player, String operation, double stopDistance, Location authoredDestination) {
        if ("stop".equals(operation)) { stopMovement(key, npc); return true; }
        if (!npc.isSpawned()) return false;
        if ("follow-player".equals(operation)) {
            if (player == null) return false;
            stopMovement(key, npc);
            FollowTrait trait = npc.getOrAddTrait(FollowTrait.class);
            trait.setFollowingMargin(stopDistance);
            trait.follow(player);
            flowFollowers.put(key, player.getUniqueId());
            return true;
        }
        Location destination = "teleport".equals(operation)
            ? authoredDestination : player == null ? null : player.getLocation();
        if (destination == null) return false;
        stopMovement(key, npc);
        if ("teleport".equals(operation)) {
            npc.teleport(destination, org.bukkit.event.player.PlayerTeleportEvent.TeleportCause.PLUGIN);
            return true;
        } else {
            observeNavigation(key, npc);
            npc.getNavigator().setTarget(destination);
            flowWalks.add(key);
        }
        return true;
    }

    private void stopMovement(String key, NPC npc) {
        flowFollowers.remove(key);
        flowWalks.remove(key);
        if (npc.hasTrait(FollowTrait.class)) npc.removeTrait(FollowTrait.class);
        npc.getNavigator().cancelNavigation();
        if (canRestoreBaseOrientation(key, npc)) restoreBaseOrientation(key, npc);
    }

    private void observeNavigation(String key, NPC npc) {
        if (!npc.isSpawned()) return;
        navigationStates.putIfAbsent(key, new NavigationState(false));
    }

    private static boolean animationAction(NPC npc, String operation) {
        if (!npc.isSpawned() || npc.getEntity() == null) return false;
        if (!isAnimationCompatible(npc.getEntity().getType(), operation)
            || !(npc.getEntity() instanceof LivingEntity living)) {
            throw new IllegalStateException("Animation " + operation + " requires a living NPC");
        }
        switch (operation) {
            case "swing-main" -> living.swingMainHand();
            case "swing-offhand" -> living.swingOffHand();
            case "hurt-reaction" -> living.playHurtAnimation(0);
            case "crouch" -> applyPose(npc, "crouching");
            case "stand", "wake" -> applyPose(npc, "standing");
            case "sleep" -> applyPose(npc, "sleeping");
            case "jump" -> {
                if (!living.isOnGround()) throw new IllegalStateException("NPC cannot jump while airborne");
                living.setVelocity(living.getVelocity().setY(.42));
            }
            default -> throw new IllegalStateException("Unsupported NPC animation: " + operation);
        }
        return true;
    }

    static boolean isAnimationCompatible(EntityType entityType, String operation) {
        if (entityType == null || !entityType.isAlive()) return false;
        return switch (operation) {
            case "hurt-reaction", "jump" -> true;
            case "swing-main", "swing-offhand" -> HAND_ANIMATION_TYPES.contains(entityType);
            case "crouch", "stand" -> entityType == EntityType.PLAYER;
            case "sleep", "wake" -> SLEEP_ANIMATION_TYPES.contains(entityType);
            default -> false;
        };
    }

    private boolean combatAction(String key, NPC npc, Player player, String operation, double chaseDistance) {
        if ("stop".equals(operation)) { stopCombat(key, npc); return true; }
        if (!(npc.getEntity() instanceof LivingEntity) || player == null) return false;
        if (!sameWorldAndWithin(npc.getEntity().getLocation(), player.getLocation(), chaseDistance)) return false;
        stopMovement(key, npc);
        stopCombat(key, npc);
        npc.getNavigator().setTarget(player, true);
        flowCombatTargets.put(key, player.getUniqueId());
        flowCombatDistances.put(key, chaseDistance);
        return true;
    }

    private void stopCombat(String key, NPC npc) {
        flowCombatTargets.remove(key);
        flowCombatDistances.remove(key);
        npc.getNavigator().cancelNavigation();
        if (canRestoreBaseOrientation(key, npc)) restoreBaseOrientation(key, npc);
    }

    private void cleanupTransientAction(String key, NPC npc) {
        stopMovement(key, npc);
        stopCombat(key, npc);
    }

    private void cleanupPlayerActions(UUID playerId) {
        Set<String> keys = new HashSet<>();
        flowFollowers.forEach((key, value) -> { if (playerId.equals(value)) keys.add(key); });
        flowCombatTargets.forEach((key, value) -> { if (playerId.equals(value)) keys.add(key); });
        for (String key : keys) {
            NPC npc = find(key);
            if (npc != null) cleanupTransientAction(key, npc);
            else { flowFollowers.remove(key); flowCombatTargets.remove(key); flowCombatDistances.remove(key); }
        }
    }

    static boolean sameWorldAndWithin(Location first, Location second, double distance) {
        return first != null && second != null && first.getWorld() != null && first.getWorld().equals(second.getWorld())
            && first.distanceSquared(second) <= distance * distance;
    }

    /** Bounded one-second drive; no world scans or I/O, linear in actively observed NPC state. */
    void tick() {
        long now = System.currentTimeMillis();
        tickFlowCombat();
        tickCombat();
        tickExpiry(now);
        tickNavigation();
        tickPatrols(now);
        tickProximity();
        for (var entry : wanderers.entrySet()) {
            Wander wander = entry.getValue();
            if (now < wander.nextMoveAt()) continue;
            NPC npc = find(entry.getKey());
            if (npc == null || !npc.isSpawned() || npc.getNavigator().isNavigating() || combatTargets.containsKey(entry.getKey())) continue;
            double x = random(wander.minX(), wander.maxX());
            double z = random(wander.minZ(), wander.maxZ());
            World world = npc.getEntity().getWorld();
            double y = world.getHighestBlockYAt((int) Math.floor(x), (int) Math.floor(z)) + 1;
            npc.getNavigator().setTarget(new Location(world, x, y, z));
            wanderers.put(entry.getKey(), wander.next(now + wander.pauseMillis()));
        }
    }

    private void tickFlowCombat() {
        for (String key : new ArrayList<>(flowCombatTargets.keySet())) {
            NPC npc = find(key);
            UUID playerId = flowCombatTargets.get(key);
            Entity target = playerId == null ? null : Bukkit.getEntity(playerId);
            double distance = flowCombatDistances.getOrDefault(key, 16D);
            if (npc == null || !npc.isSpawned() || !(target instanceof Player player) || !player.isOnline()
                || !sameWorldAndWithin(npc.getEntity().getLocation(), player.getLocation(), distance)) {
                if (npc != null) stopCombat(key, npc);
                else { flowCombatTargets.remove(key); flowCombatDistances.remove(key); }
            }
        }
    }

    private void tickPatrols(long now) {
        for (var entry : patrols.entrySet()) {
            String key = entry.getKey();
            Patrol patrol = entry.getValue();
            NPC npc = find(key);
            if (npc == null || !npc.isSpawned()) continue;
            if (combatTargets.containsKey(key)) continue;
            if (patrol.moving() && !npc.getNavigator().isNavigating()) {
                patrols.put(key, patrol.next(patrol.index(), now + patrol.pauseMillis(), false));
                continue;
            }
            if (patrol.moving() || now < patrol.nextMoveAt() || npc.getNavigator().isNavigating()) continue;
            int index = Math.max(0, Math.min(patrol.points().size() - 1, patrol.index()));
            npc.getNavigator().setTarget(patrol.points().get(index).clone());
            patrols.put(key, patrol.next((index + 1) % patrol.points().size(), now, true));
        }
    }

    /** Restore authored orientation after navigation ends; observe only active NPCs. */
    private void tickNavigation() {
        Set<String> observed = new HashSet<>(navigationStates.keySet());
        observed.addAll(wanderers.keySet());
        observed.addAll(patrols.keySet());
        observed.addAll(combatTargets.keySet());
        observed.addAll(flowFollowers.keySet());
        observed.addAll(flowCombatTargets.keySet());
        for (String key : observed) {
            NPC npc = find(key);
            if (npc == null || !npc.isSpawned()) { navigationStates.remove(key); continue; }
            boolean navigating = npc.getNavigator().isNavigating();
            if (!navigating) flowWalks.remove(key);
            NavigationState previous = navigationStates.get(key);
            if (previous == null) {
                navigationStates.put(key, new NavigationState(navigating));
                continue;
            }
            if (!navigating && previous.navigating()) {
                if (canRestoreBaseOrientation(key, npc)) restoreBaseOrientation(key, npc);
            }
            navigationStates.put(key, new NavigationState(navigating));
        }
    }

    private void tickExpiry(long now) {
        for (String key : new ArrayList<>(expiresAt.keySet())) {
            if (expiresAt.getOrDefault(key, Long.MAX_VALUE) > now) continue;
            expiresAt.remove(key);
            NPC npc = find(key);
            if (npc != null && npc.isSpawned()) npc.despawn();
        }
    }

    private void tickCombat() {
        for (var entry : goals.entrySet()) {
            Goal goal = entry.getValue();
            NPC npc = find(entry.getKey());
            if (npc == null || !npc.isSpawned()) {
                combatTargets.remove(entry.getKey());
                continue;
            }
            UUID activeId = combatTargets.get(entry.getKey());
            boolean hadActiveTarget = activeId != null;
            Entity active = activeId == null ? null : Bukkit.getEntity(activeId);
            if ("ignore".equals(goal.stance()) || goal.targets().isEmpty()) {
                combatTargets.remove(entry.getKey());
                if (activeId != null) try { npc.getNavigator().cancelNavigation(); } catch (RuntimeException ignored) {}
                if (hadActiveTarget && canRestoreBaseOrientation(entry.getKey(), npc)) {
                    restoreBaseOrientation(entry.getKey(), npc);
                }
                continue;
            }
            if (active != null && isValidTarget(npc, active, goal, "hunt".equals(goal.stance()))) {
                if (!npc.getNavigator().isNavigating()) npc.getNavigator().setTarget(active, true);
                continue;
            }
            combatTargets.remove(entry.getKey());
            if (activeId != null) try { npc.getNavigator().cancelNavigation(); } catch (RuntimeException ignored) {}
            if (!"hunt".equals(goal.stance())) {
                if (hadActiveTarget && canRestoreBaseOrientation(entry.getKey(), npc)) {
                    restoreBaseOrientation(entry.getKey(), npc);
                }
                continue;
            }
            // A patrol or a wander is the guard's routine, not an order: it keeps looking while it
            // walks, and a target interrupts the route (the patrol waits while it fights). A walk a
            // Flow ordered is left alone, so a scripted scene is not broken by a passing mob.
            if (npc.getNavigator().isNavigating() && !mayHuntWhileMoving(
                patrols.containsKey(entry.getKey()) || wanderers.containsKey(entry.getKey()),
                flowWalks.contains(entry.getKey()) || flowFollowers.containsKey(entry.getKey())
                    || flowCombatTargets.containsKey(entry.getKey()))) continue;
            Location at = npc.getEntity().getLocation();
            org.bukkit.entity.Entity target = npc.getEntity().getNearbyEntities(goal.range(), goal.range(), goal.range()).stream()
                .filter(entity -> isValidTarget(npc, entity, goal, true))
                .min(Comparator.comparingDouble(entity -> entity.getLocation().distanceSquared(at))).orElse(null);
            if (target != null) {
                combatTargets.put(entry.getKey(), target.getUniqueId());
                npc.getNavigator().setTarget(target, true);
            } else if (hadActiveTarget && canRestoreBaseOrientation(entry.getKey(), npc)) {
                restoreBaseOrientation(entry.getKey(), npc);
            }
        }
    }

    /** Whether a hunting NPC already moving may look for a target: only on its routine, never on an order. */
    static boolean mayHuntWhileMoving(boolean routineMovement, boolean flowOrderedMovement) {
        return routineMovement && !flowOrderedMovement;
    }

    private void configureGoal(String key, NPC npc, Definition definition, Map<String, PropertyValue> properties) {
        JsonObject value = object(properties, "theatron:npc.combat.target").orElse(null);
        if (value == null) {
            npc.setProtected(true);
            goals.put(key, new Goal("ignore", List.of(), 12, definition.respawnEnabled(), definition.respawnDelaySeconds()));
            return;
        }
        String stance = string(value, "stance", "ignore");
        if (!"ignore".equals(stance) && !"defend".equals(stance) && !"hunt".equals(stance)) stance = "ignore";
        List<String> targets = new ArrayList<>();
        if (value.has("targets") && value.get("targets").isJsonArray())
            value.getAsJsonArray("targets").forEach(item -> { if (item.isJsonPrimitive()) targets.add(item.getAsString()); });
        Goal goal = new Goal(stance, List.copyOf(targets), Math.max(1, Math.min(64,
            number(value, "rangeBlocks", 12).doubleValue())),
            value.has("respawnEnabled") ? value.get("respawnEnabled").getAsBoolean() : definition.respawnEnabled(),
            Math.max(1, Math.min(3600, number(value, "respawnSeconds", definition.respawnDelaySeconds()).longValue())));
        npc.setProtected(!(value.has("vulnerable") && value.get("vulnerable").getAsBoolean()));
        goals.put(key, goal);
    }

    private static boolean matches(org.bukkit.entity.Entity entity, Goal goal) {
        if (!(entity instanceof LivingEntity) || entity.isDead()) return false;
        for (NPCRegistry candidate : CitizensAPI.getNPCRegistries()) if (candidate.isNPC(entity)) return false;
        String type = entity.getType().getKey().getKey();
        for (String selector : goal.targets()) {
            if ("any-hostile".equals(selector) && entity instanceof org.bukkit.entity.Enemy) return true;
            if ("player".equals(selector) && entity instanceof Player) return true;
            if (selector.equalsIgnoreCase(type) || selector.equalsIgnoreCase(entity.getType().getKey().toString())) return true;
        }
        return false;
    }

    private static boolean isValidTarget(NPC npc, org.bukkit.entity.Entity entity, Goal goal, boolean requireLineOfSight) {
        if (!matches(entity, goal) || !npc.isSpawned() || npc.getEntity() == null) return false;
        if (!entity.getWorld().equals(npc.getEntity().getWorld())) return false;
        double range = Math.max(1, goal.range());
        if (entity.getLocation().distanceSquared(npc.getEntity().getLocation()) > range * range) return false;
        return !requireLineOfSight || !(npc.getEntity() instanceof LivingEntity living) || living.hasLineOfSight(entity);
    }

    private record Goal(String stance, List<String> targets, double range, boolean respawn, long respawnSeconds) {}

    private void configureWander(NPC npc, Placement placement, Map<String, PropertyValue> properties) {
        JsonObject value = object(properties, "theatron:npc.navigation.wander").orElse(null);
        if (value == null || (value.has("enabled") && !value.get("enabled").getAsBoolean())) {
            wanderers.remove(placement.key());
            try { npc.getNavigator().cancelNavigation(); } catch (RuntimeException ignored) {}
            return;
        }
        double radius = value.has("radius") ? Math.max(1, Math.min(128, value.get("radius").getAsDouble())) : 8;
        double minX = placement.position().x() - radius, maxX = placement.position().x() + radius;
        double minZ = placement.position().z() - radius, maxZ = placement.position().z() + radius;
        if (value.has("bounds") && value.get("bounds").isJsonObject()) {
            JsonObject bounds = value.getAsJsonObject("bounds");
            minX = bounds.has("minX") ? bounds.get("minX").getAsDouble() : minX;
            maxX = bounds.has("maxX") ? bounds.get("maxX").getAsDouble() : maxX;
            minZ = bounds.has("minZ") ? bounds.get("minZ").getAsDouble() : minZ;
            maxZ = bounds.has("maxZ") ? bounds.get("maxZ").getAsDouble() : maxZ;
        }
        long pause = value.has("pauseSeconds")
            ? Math.max(0, Math.min(120, value.get("pauseSeconds").getAsLong())) * 1_000L : 2_000L;
        wanderers.put(placement.key(), new Wander(Math.min(minX, maxX), Math.max(minX, maxX),
            Math.min(minZ, maxZ), Math.max(minZ, maxZ), pause, 0));
    }
    private static double random(double min, double max) {
        return min >= max ? min : ThreadLocalRandom.current().nextDouble(min, max);
    }
    private record Wander(double minX, double maxX, double minZ, double maxZ, long pauseMillis, long nextMoveAt) {
        Wander next(long at) { return new Wander(minX, maxX, minZ, maxZ, pauseMillis, at); }
    }
    private record Patrol(List<Location> points, int index, long pauseMillis, long nextMoveAt, boolean moving) {
        Patrol next(int nextIndex, long at, boolean nowMoving) {
            return new Patrol(points, nextIndex, pauseMillis, at, nowMoving);
        }
    }
    private record NavigationState(boolean navigating) {}

    private void configurePatrol(NPC npc, Placement placement, Map<String, PropertyValue> properties) {
        JsonArray value = list(properties, "theatron:npc.navigation.waypoints").orElse(null);
        if (value == null || !npc.isSpawned()) {
            patrols.remove(placement.key());
            return;
        }
        World world = npc.getEntity().getWorld();
        List<Location> points = new ArrayList<>();
        long pause = 2_000L;
        for (JsonElement element : value) if (element.isJsonObject() && points.size() < 24) {
            JsonObject point = element.getAsJsonObject();
            double x = number(point, "x", npc.getEntity().getX()).doubleValue();
            double z = number(point, "z", npc.getEntity().getZ()).doubleValue();
            double y = point.has("y") && point.get("y").isJsonPrimitive()
                ? number(point, "y", npc.getEntity().getY()).doubleValue()
                : world.getHighestBlockYAt((int) Math.floor(x), (int) Math.floor(z), HeightMap.MOTION_BLOCKING_NO_LEAVES) + 1;
            pause = Math.max(0, Math.min(120, number(point, "pauseSeconds", pause / 1_000L).longValue())) * 1_000L;
            points.add(new Location(world, x, y, z));
        }
        if (points.size() < 2) {
            patrols.remove(placement.key());
            return;
        }
        wanderers.remove(placement.key());
        patrols.put(placement.key(), new Patrol(List.copyOf(points), 0, pause, 0, false));
    }

    private static void applyPose(NPC npc, String raw) {
        EntityPoseTrait trait = npc.getOrAddTrait(EntityPoseTrait.class);
        String key = raw.substring(raw.indexOf(':') + 1).toLowerCase(Locale.ROOT);
        trait.setPose(switch (key) {
            case "sleep", "sleeping" -> EntityPoseTrait.EntityPose.SLEEPING;
            case "sneak", "crouching" -> EntityPoseTrait.EntityPose.CROUCHING;
            default -> EntityPoseTrait.EntityPose.STANDING;
        });
    }

    /** Apply armor and hands atomically: partial Equipment writes clear every omitted slot. */
    private void applyEquipmentProperties(NPC npc, Map<String, PropertyValue> properties, List<String> warnings) {
        JsonObject complete = combinedEquipment(properties);
        if (complete == null) return;
        String key = externalId(npc);
        if (key != null) desiredEquipment.put(key, complete.deepCopy());
        applyEquipment(npc, complete, warnings);
        scheduleEquipmentSync(npc);
    }

    static JsonObject combinedEquipment(Map<String, PropertyValue> properties) {
        JsonObject armor = object(properties, "theatron:npc.equipment.armor").orElse(null);
        JsonObject hands = object(properties, "theatron:npc.equipment.hands").orElse(null);
        if (armor == null && hands == null) return null;
        JsonObject complete = new JsonObject();
        copySlot(complete, hands, "hand");
        copySlot(complete, hands, "offhand");
        copySlot(complete, armor, "head");
        copySlot(complete, armor, "chest");
        copySlot(complete, armor, "legs");
        copySlot(complete, armor, "feet");
        return complete;
    }

    private static void copySlot(JsonObject target, JsonObject source, String key) {
        target.add(key, source != null && source.has(key) ? source.get(key).deepCopy() : JsonNull.INSTANCE);
    }

    /** Player NPCs respawn while resolving skins; replay and resend their authored kit afterwards. */
    private void scheduleEquipmentSync(NPC npc) {
        String key = externalId(npc);
        if (key == null || !desiredEquipment.containsKey(key)) return;
        for (long delay : new long[] { 1L, 10L, 40L }) {
            plugin.getServer().getScheduler().runTaskLater(plugin, () -> {
                NPC current = find(key);
                JsonObject kit = desiredEquipment.get(key);
                if (current == null || kit == null || !current.isSpawned()) return;
                applyEquipment(current, kit);
                sendEquipmentToViewers(current);
            }, delay);
        }
    }

    private static void sendEquipmentToViewers(NPC npc) {
        if (!(npc.getEntity() instanceof LivingEntity living) || living.getEquipment() == null) return;
        org.bukkit.inventory.EntityEquipment equipment = living.getEquipment();
        Map<org.bukkit.inventory.EquipmentSlot, ItemStack> changes = new EnumMap<>(org.bukkit.inventory.EquipmentSlot.class);
        changes.put(org.bukkit.inventory.EquipmentSlot.HAND, equipment.getItemInMainHand());
        changes.put(org.bukkit.inventory.EquipmentSlot.OFF_HAND, equipment.getItemInOffHand());
        changes.put(org.bukkit.inventory.EquipmentSlot.HEAD, equipment.getHelmet());
        changes.put(org.bukkit.inventory.EquipmentSlot.CHEST, equipment.getChestplate());
        changes.put(org.bukkit.inventory.EquipmentSlot.LEGS, equipment.getLeggings());
        changes.put(org.bukkit.inventory.EquipmentSlot.FEET, equipment.getBoots());
        for (Player viewer : living.getWorld().getPlayers()) viewer.sendEquipmentChange(living, changes);
    }

    private static void applyEquipment(NPC npc, JsonObject value) {
        applyEquipment(npc, value, null);
    }
    private static void applyEquipment(NPC npc, JsonObject value, List<String> warnings) {
        Equipment equipment = npc.getOrAddTrait(Equipment.class);
        set(equipment, Equipment.EquipmentSlot.HAND, value, "hand");
        set(equipment, Equipment.EquipmentSlot.OFF_HAND, value, "offhand");
        set(equipment, Equipment.EquipmentSlot.HELMET, value, "head");
        set(equipment, Equipment.EquipmentSlot.CHESTPLATE, value, "chest");
        set(equipment, Equipment.EquipmentSlot.LEGGINGS, value, "legs");
        set(equipment, Equipment.EquipmentSlot.BOOTS, value, "feet");
        if (npc.getEntity() instanceof LivingEntity living && living.getEquipment() != null) {
            living.getEquipment().setItemInMainHand(item(value, "hand", warnings), true);
            living.getEquipment().setItemInOffHand(item(value, "offhand", warnings), true);
            living.getEquipment().setHelmet(item(value, "head", warnings), true);
            living.getEquipment().setChestplate(item(value, "chest", warnings), true);
            living.getEquipment().setLeggings(item(value, "legs", warnings), true);
            living.getEquipment().setBoots(item(value, "feet", warnings), true);
        }
    }
    private static void set(Equipment equipment, Equipment.EquipmentSlot slot, JsonObject value, String key) {
        if (!value.has(key) || value.get(key).isJsonNull()) { equipment.set(slot, null); return; }
        Material material = Material.matchMaterial(value.get(key).getAsString());
        equipment.set(slot, material == null ? null : new ItemStack(material));
    }
    private static ItemStack item(JsonObject value, String key, List<String> warnings) {
        if (!value.has(key) || value.get(key).isJsonNull()) return null;
        Material material = Material.matchMaterial(value.get(key).getAsString());
        if ((material == null || !material.isItem()) && warnings != null)
            warnings.add("Item " + value.get(key).getAsString() + " for equipment slot " + key + " was not resolved");
        return material == null || !material.isItem() ? null : new ItemStack(material);
    }
    private static void applyInventory(NPC npc, JsonArray value, List<String> warnings) {
        ItemStack[] contents = new ItemStack[36];
        for (JsonElement element : value) {
            if (!element.isJsonObject()) continue;
            JsonObject entry = element.getAsJsonObject();
            int slot = number(entry, "slot", -1).intValue();
            if (slot < 0 || slot >= contents.length) continue;
            Material material = Material.matchMaterial(string(entry, "key", ""));
            if (material == null || !material.isItem()) {
                warnings.add("Item " + string(entry, "key", "") + " for inventory slot " + slot + " was not resolved");
                continue;
            }
            ItemStack stack = new ItemStack(material);
            stack.setAmount(Math.max(1, Math.min(stack.getMaxStackSize(), number(entry, "amount", 1).intValue())));
            contents[slot] = stack;
        }
        npc.getOrAddTrait(net.citizensnpcs.api.trait.trait.Inventory.class).setContents(contents);
    }
    private static void applyHologram(NPC npc, JsonArray value) {
        HologramTrait trait = npc.getOrAddTrait(HologramTrait.class);
        trait.clear();
        for (JsonElement element : value) {
            if (element.isJsonPrimitive()) trait.addLine(element.getAsString());
            else if (element.isJsonObject()) {
                JsonObject line = element.getAsJsonObject();
                trait.addLine(sectionColor(string(line, "color", "white")) + string(line, "text", ""));
            }
        }
    }
    private static String sectionColor(String colorKey) {
        int index = switch (colorKey == null ? "white" : colorKey) {
            case "black" -> 0; case "dark_blue" -> 1; case "dark_green" -> 2; case "dark_aqua" -> 3;
            case "dark_red" -> 4; case "dark_purple" -> 5; case "gold" -> 6; case "gray" -> 7;
            case "dark_gray" -> 8; case "blue" -> 9; case "green" -> 10; case "aqua" -> 11;
            case "red" -> 12; case "light_purple" -> 13; case "yellow" -> 14; default -> 15;
        };
        return "§" + "0123456789abcdef".charAt(index);
    }
    private NPC find(String id) { for (NPC npc : registry) if (id.equals(externalId(npc))) return npc; return null; }

    @Override public com.apeyron.theatron.extensions.sdk.runtime.EffectOperation<NpcEffectsContract.Result> submit(NpcEffectsContract.Request request) {
        if (!org.bukkit.Bukkit.isPrimaryThread() || shutdown.closed()) throw new IllegalStateException("NPC effects require the active server thread");
        java.util.Objects.requireNonNull(request);
        var id = UUID.randomUUID();
        try {
            return new com.apeyron.theatron.extensions.sdk.runtime.EffectOperation<>(id,
                java.util.concurrent.CompletableFuture.completedFuture(applyEffect(request) ? NpcEffectsContract.Result.APPLIED : NpcEffectsContract.Result.REJECTED));
        } catch (RuntimeException failure) {
            return new com.apeyron.theatron.extensions.sdk.runtime.EffectOperation<>(id, java.util.concurrent.CompletableFuture.failedFuture(failure));
        }
    }
    private boolean applyEffect(NpcEffectsContract.Request request) {
        String key = request.npc().key(); NPC npc = find(key);
        if (npc == null) return false;
        Player player = org.bukkit.Bukkit.getPlayer(request.playerId());
        if (player != null && !player.isOnline()) player = null;
        return switch (request) {
            case NpcEffectsContract.Presence effect -> presenceAction(key, npc, effect.operation().name().toLowerCase(java.util.Locale.ROOT), npc.getName());
            case NpcEffectsContract.Rename effect -> presenceAction(key, npc, "rename", effect.name());
            case NpcEffectsContract.Movement effect -> movementAction(key, npc, player, effect.operation().name().toLowerCase(java.util.Locale.ROOT).replace('_', '-'), effect.stopDistance(), null);
            case NpcEffectsContract.Teleport effect -> {
                var p = effect.destination(); var world = org.bukkit.Bukkit.getWorld(p.worldId());
                yield world != null && movementAction(key, npc, player, "teleport", 0, new Location(world, p.x(), p.y(), p.z(), p.yaw(), p.pitch()));
            }
            case NpcEffectsContract.TeleportPoint effect -> {
                var source = worldPoints.get();
                var points = source == null ? List.<com.apeyron.theatron.api.world.WorldPoint>of() : source.snapshot().stream().filter(point -> point.key().equals(effect.point().key())).toList();
                if (points.size() != 1) yield false;
                var point = points.getFirst(); var world = point.world() == null ? null : Bukkit.getWorld(point.world());
                if (world == null) yield false;
                int y = point.y() == null ? world.getHighestBlockYAt(point.x(), point.z()) + 1 : point.y();
                yield movementAction(key, npc, player, "teleport", 0, new Location(world, point.x() + .5, y, point.z() + .5));
            }
            case NpcEffectsContract.Animation effect -> animationAction(npc, effect.operation().name().toLowerCase(java.util.Locale.ROOT).replace('_', '-'));
            case NpcEffectsContract.Combat effect -> combatAction(key, npc, player, effect.attack() ? "attack-player" : "stop", effect.chaseDistance());
        };
    }

    @Override public void cleanupTransientActions() {
        Set<String> keys = new HashSet<>(flowFollowers.keySet());
        keys.addAll(flowCombatTargets.keySet());
        for (String key : keys) {
            NPC npc = find(key);
            if (npc != null) cleanupTransientAction(key, npc);
        }
        flowFollowers.clear();
        flowCombatTargets.clear();
        flowCombatDistances.clear();
    }
    /**
     * Citizens' MetadataStore#get is generic. Passing it directly to String.valueOf makes Java
     * infer the char[] overload at runtime, which crashes for our persistent String values.
     */
    private static String dataString(NPC npc, String key) {
        if (!npc.data().has(key)) return null;
        Object value = npc.data().get(key);
        return value == null ? null : value.toString();
    }

    private static Float dataFloat(NPC npc, String key) {
        String value = dataString(npc, key);
        if (value == null) return null;
        try {
            float parsed = Float.parseFloat(value);
            return Float.isFinite(parsed) ? parsed : null;
        } catch (NumberFormatException ignored) {
            return null;
        }
    }

    private static String externalId(NPC npc) { return dataString(npc, EXTERNAL_ID); }
    private static EntityType entityType(String key) {
        try { return EntityType.valueOf(key.substring(key.indexOf(':') + 1).toUpperCase(Locale.ROOT)); }
        catch (IllegalArgumentException error) { return null; }
    }
    private static Optional<String> text(Map<String, PropertyValue> values, String key) {
        PropertyValue value = values.get(key); return value != null && value.value().isJsonPrimitive()
            ? Optional.of(value.value().getAsString()) : Optional.empty();
    }
    private static Optional<Boolean> bool(Map<String, PropertyValue> values, String key) {
        PropertyValue value = values.get(key); return value != null && value.value().isJsonPrimitive()
            ? Optional.of(value.value().getAsBoolean()) : Optional.empty();
    }
    /** A content `flag` is intentionally represented without a JSON value. */
    private static boolean flag(Map<String, PropertyValue> values, String key) {
        PropertyValue value = values.get(key);
        return value != null && ("flag".equals(value.type()) || (value.value() != null && value.value().isJsonPrimitive() && value.value().getAsBoolean()));
    }
    private static Optional<Double> decimal(Map<String, PropertyValue> values, String key) {
        PropertyValue value = values.get(key); return value != null && value.value().isJsonPrimitive()
            ? Optional.of(value.value().getAsDouble()) : Optional.empty();
    }
    private static Optional<JsonObject> object(Map<String, PropertyValue> values, String key) {
        PropertyValue value = values.get(key); return value != null && value.value().isJsonObject()
            ? Optional.of(value.value().getAsJsonObject()) : Optional.empty();
    }
    private static Optional<JsonArray> list(Map<String, PropertyValue> values, String key) {
        PropertyValue value = values.get(key); return value != null && value.value().isJsonArray()
            ? Optional.of(value.value().getAsJsonArray()) : Optional.empty();
    }
    private static String string(JsonObject value, String key, String fallback) {
        return value.has(key) && value.get(key).isJsonPrimitive() ? value.get(key).getAsString() : fallback;
    }
    private static Number number(JsonObject value, String key, Number fallback) {
        try { return value.has(key) && value.get(key).isJsonPrimitive() ? value.get(key).getAsNumber() : fallback; }
        catch (RuntimeException ignored) { return fallback; }
    }
}
