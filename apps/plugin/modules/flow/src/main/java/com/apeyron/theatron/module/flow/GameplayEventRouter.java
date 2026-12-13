package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.story.StoryValues;
import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.flow.FlowTriggerRuntime;
import com.apeyron.theatron.api.flow.GameplayEventSink;
import com.apeyron.theatron.api.region.RuntimeRegionRuntime;
import com.apeyron.theatron.api.story.StoryState;
import com.apeyron.theatron.api.quest.QuestRuntime;
import org.bukkit.Location;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Supplier;

/**
 * One normalized ingress for gameplay events consumed by global Flow pages.
 *
 * <p>Adapters hand this class detached primitives only. The router owns duplicate delivery
 * suppression and uses the catalog's event-family index before handing work to the existing
 * bounded GlobalWorkflowExecutor.
 */
final class GameplayEventRouter implements AutoCloseable {
    private final GlobalWorkflowExecutor runner;
    private final MainThread mainThread;
    private final Supplier<StoryState> story;
    private final Supplier<QuestRuntime> quests;
    private final java.util.concurrent.Executor lookupExecutor;
    private final AtomicReference<GameplaySubscriberCatalog> catalog =
        new AtomicReference<>(GameplaySubscriberCatalog.empty());
    private final Set<String> delivered = ConcurrentHashMap.newKeySet();
    private final Map<String, CompletableFuture<Void>> pending = new HashMap<>();
    private final java.util.concurrent.ConcurrentLinkedQueue<String> deliveredOrder = new java.util.concurrent.ConcurrentLinkedQueue<>();
    private static final int MAX_DELIVERED_OCCURRENCES = 8_192;
    private final AtomicReference<Registration> storyRegistration =
        new AtomicReference<>(() -> {});
    private final Set<String> eventContributions = ConcurrentHashMap.newKeySet();
    private final String adapterEpoch = UUID.randomUUID().toString();
    private final java.util.concurrent.atomic.AtomicLong adapterSequence =
        new java.util.concurrent.atomic.AtomicLong();
    private final Map<UUID, Map<String, ObjectiveSnapshot>> objectiveSnapshots = new ConcurrentHashMap<>();

    GameplayEventRouter(GlobalWorkflowExecutor runner, MainThread mainThread, Supplier<StoryState> story) {
        this(runner, mainThread, story, Runnable::run);
    }

    GameplayEventRouter(GlobalWorkflowExecutor runner, MainThread mainThread, Supplier<StoryState> story,
                        java.util.concurrent.Executor lookupExecutor) {
        this(runner, mainThread, story, lookupExecutor, () -> null);
    }

    GameplayEventRouter(GlobalWorkflowExecutor runner, MainThread mainThread, Supplier<StoryState> story,
                        java.util.concurrent.Executor lookupExecutor, Supplier<QuestRuntime> quests) {
        this.runner = runner;
        this.mainThread = mainThread;
        this.story = story == null ? () -> null : story;
        this.quests = quests;
        this.lookupExecutor = lookupExecutor == null ? Runnable::run : lookupExecutor;
    }

    /** Atomically publishes a candidate catalog and rebinds the Story Variable change stream. */
    void publish(GameplaySubscriberCatalog candidate) {
        GameplaySubscriberCatalog next = candidate == null
            ? GameplaySubscriberCatalog.empty() : candidate;
        delivered.clear();
        deliveredOrder.clear();
        objectiveSnapshots.clear();
        catalog.set(next);
        refreshStorySubscription();
    }

    void refreshStorySubscription() {
        Registration previous = storyRegistration.getAndSet(() -> {});
        previous.close();
        StoryState state = story.get();
        GameplaySubscriberCatalog active = catalog.get();
        if (state != null && active.variableSubscriptions()) {
            Registration binding = state.subscribe(active.variableKeys(), change -> emit(
                Occurrence.variableChange(change, active.variableOccurrencePrefix())));
            storyRegistration.set(binding == null ? () -> {} : binding);
        }
    }

    void clear() {
        delivered.clear();
        deliveredOrder.clear();
        objectiveSnapshots.clear();
        catalog.set(GameplaySubscriberCatalog.empty());
        Registration previous = storyRegistration.getAndSet(() -> {});
        previous.close();
    }

    /** Captures an occurrence id once, then dispatches on the server thread. */
    void emit(Occurrence occurrence) {
        if (occurrence == null || occurrence.id().isBlank()) return;
        if (requiresPlayer(occurrence.type()) && occurrence.playerId() == null) return;
        Map<String, Object> normalizedValues = normalizeValues(occurrence.type(), occurrence.values());
        if (normalizedValues == null) return;
        occurrence = new Occurrence(occurrence.id(), occurrence.type(), occurrence.playerId(), occurrence.location(),
            normalizedValues, occurrence.sourceCapability(), occurrence.causationId());
        Occurrence acceptedOccurrence = occurrence;
        if (!markDelivered(occurrence.id())) return;
        GameplaySubscriberCatalog accepted = catalog.get();
        String subject = occurrence.playerId() == null ? "server" : occurrence.playerId().toString();
        CompletableFuture<Void> completion = new CompletableFuture<>();
        CompletableFuture<Void> previous;
        synchronized (pending) {
            previous = pending.put(subject, completion);
        }
        // Conditions for the next occurrence read the previous committed mutation,
        // including the target bound of an expanded Objective.
        (previous == null ? CompletableFuture.<Void>completedFuture(null) : previous)
            .handle((ignored, error) -> null).thenRun(() -> mainThread.execute(() -> {
                if (catalog.get() != accepted) { completion.complete(null); return; }
                try {
                    // Read quest locks after previous occurrence commits. Capturing this before
                    // the queue wait leaves later occurrences blocked by stale objective state.
                    QuestRuntime questRuntime = quests.get();
                    Set<String> blockedProgress = questRuntime == null
                        ? Set.of() : questRuntime.blockedProgressVariables(acceptedOccurrence.playerId());
                    dispatch(acceptedOccurrence, accepted, blockedProgress).whenComplete((ignored, error) -> completion.complete(null));
                } catch (RuntimeException error) {
                    completion.completeExceptionally(error);
                }
            })).exceptionally(error -> { completion.completeExceptionally(error); return null; });
        completion.whenComplete((ignored, error) -> {
            synchronized (pending) { pending.remove(subject, completion); }
        });
    }

    void emit(GameplayEventSink.Occurrence occurrence) {
        if (occurrence == null) return;
        EventType type = EventType.fromEventType(occurrence.eventType());
        if (type == null) return;
        Map<String, Object> values = normalizeValues(type, occurrence.values());
        if (values == null) return;
        // Provider-neutral adapters may call from any thread. Resolve Bukkit world/location only
        // inside the server-thread callback; the API occurrence itself stays primitive.
        mainThread.execute(() -> {
            Location location = toLocation(occurrence.location());
            if (location == null && type == EventType.EXTENSION_EVENT && occurrence.playerUuid() != null) {
                var player = org.bukkit.Bukkit.getPlayer(occurrence.playerUuid());
                if (player != null) location = player.getLocation();
            }
            emit(new Occurrence(occurrence.occurrenceId(), type, occurrence.playerUuid(),
                location, values, occurrence.sourceCapability(), occurrence.causationId()));
        });
    }

    /** Keeps provider ingress aligned with descriptor-declared fields before routing. */
    private static Map<String, Object> normalizeValues(EventType type, Map<String, ?> raw) {
        if (type == EventType.EXTENSION_EVENT) {
            if (!(raw.get("pageDigest") instanceof String digest) || !digest.matches("[a-f0-9]{64}")) return null;
            var fields = new java.util.LinkedHashMap<String, Object>();
            for (var entry : raw.entrySet()) {
                String key = entry.getKey();
                Object value = entry.getValue();
                if (key.equals("pageDigest")) fields.put(key, value);
                else if (key.equals("extension.output") && value instanceof String output && output.matches("[a-z][a-zA-Z0-9_]{0,63}")) {
                    fields.put(key, value);
                } else if (key.matches("extension\\.[0-9]{1,2}") && (value instanceof String || value instanceof Number || value instanceof Boolean)) {
                    fields.put(key, value);
                } else return null;
            }
            return fields.containsKey("extension.output") ? Map.copyOf(fields) : null;
        }
        Set<String> allowed = switch (type) {
            case ITEM_CONSUME, ITEM_DROP, ITEM_CRAFT, ITEM_EQUIP, ITEM_UNEQUIP -> Set.of("itemKey", "amount", "hand", "equipmentSlot", "recipeKey");
            case PLAYER_HIT_ENTITY -> Set.of("entityType", "amount", "weapon");
            case PLAYER_DAMAGED -> Set.of("cause", "attacker", "amount");
            case PROJECTILE_HIT_BLOCK -> Set.of("projectile", "blockKey");
            case PROJECTILE_HIT_ENTITY -> Set.of("projectile", "entityType", "amount");
            case NPC_ATTACKED -> Set.of("npcKey", "attacker", "entityType", "amount");
            case NPC_DIED -> Set.of("npcKey", "killer");
            case QUEST_STARTED, QUEST_COMPLETED, QUEST_STATUS_CHANGED -> Set.of("questKey", "previousStatus", "newStatus", "status");
            case OBJECTIVE_PROGRESSED -> Set.of("questKey", "objectiveKey", "previousProgress", "progress");
            case OBJECTIVE_COMPLETED -> Set.of("questKey", "objectiveKey");
            case BLOCK_BREAK, BLOCK_PLACE -> Set.of("blockKey");
            case BLOCK_INTERACTION -> Set.of("blockKey", "interaction");
            case ENTITY_KILL -> Set.of("entityType");
            case ITEM_PICKUP -> Set.of("itemKey", "amount");
            case NPC_INTERACTION -> Set.of("npcKey");
            case REGION_ENTER, REGION_EXIT -> Set.of("regionKey");
            case VARIABLE_CHANGE -> Set.of("variableKey", "previousValue", "newValue");
            case PLAYER_DEATH -> Set.of("cause", "killer");
            case PLAYER_WORLD_CHANGE, PLAYER_TELEPORT -> Set.of("fromWorld", "toWorld", "cause");
            case PLAYER_KILL_PLAYER -> Set.of("victim", "weapon");
            case PLAYER_GAMEMODE_CHANGE -> Set.of("previousGameMode", "newGameMode");
            case PLAYER_HELD_SLOT_CHANGE -> Set.of("previousSlot", "newSlot", "itemKey");
            default -> Set.of();
        };
        Set<String> required = switch (type) {
            case BLOCK_BREAK, BLOCK_PLACE -> Set.of("blockKey");
            case BLOCK_INTERACTION -> Set.of("blockKey", "interaction");
            case ENTITY_KILL -> Set.of("entityType");
            case ITEM_PICKUP -> Set.of("itemKey", "amount");
            case NPC_INTERACTION -> Set.of("npcKey");
            case REGION_ENTER, REGION_EXIT -> Set.of("regionKey");
            case VARIABLE_CHANGE -> Set.of("variableKey", "newValue");
            case PLAYER_WORLD_CHANGE -> Set.of("fromWorld", "toWorld");
            case PLAYER_HELD_SLOT_CHANGE -> Set.of("previousSlot", "newSlot");
            case ITEM_CONSUME, ITEM_DROP, ITEM_CRAFT, ITEM_EQUIP, ITEM_UNEQUIP -> Set.of("itemKey", "amount");
            case PLAYER_HIT_ENTITY -> Set.of("entityType");
            case PLAYER_DAMAGED -> Set.of();
            case PROJECTILE_HIT_BLOCK -> Set.of("blockKey");
            case PROJECTILE_HIT_ENTITY -> Set.of("projectile", "entityType");
            case NPC_ATTACKED, NPC_DIED -> Set.of("npcKey");
            case QUEST_STARTED, QUEST_COMPLETED, QUEST_STATUS_CHANGED -> Set.of("questKey");
            case OBJECTIVE_PROGRESSED, OBJECTIVE_COMPLETED -> Set.of("questKey", "objectiveKey");
            case PLAYER_GAMEMODE_CHANGE -> Set.of("newGameMode");
            default -> Set.of();
        };
        Map<String, Object> normalized = new LinkedHashMap<>();
        for (var entry : (raw == null ? Map.<String, Object>of() : raw).entrySet()) {
            if (!allowed.contains(entry.getKey())) return null;
            Object value = entry.getValue();
            if (!(value instanceof String || value instanceof Number || value instanceof Boolean)) return null;
            if (value instanceof Number number && !Double.isFinite(number.doubleValue())) return null;
            if (numericValue(type, entry.getKey()) && !(value instanceof Number)) return null;
            boolean storyValue = type == EventType.VARIABLE_CHANGE
                && Set.of("previousValue", "newValue").contains(entry.getKey());
            if (!numericValue(type, entry.getKey()) && !storyValue && !(value instanceof String)) return null;
            if (value instanceof String text && text.length() > 4096) return null;
            if (integerValue(type, entry.getKey()) && (!(value instanceof Number number)
                || number.doubleValue() != Math.rint(number.doubleValue()) || !Double.isFinite(number.doubleValue()))) return null;
            if (numericValue(type, entry.getKey()) && value instanceof Number number
                && (number.doubleValue() < 0 || number.doubleValue() > 1_000_000)) return null;
            if (semanticKey(entry.getKey()) && !value.toString().matches("[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}")) return null;
            if (Set.of("killer", "victim").contains(entry.getKey()) && !validUuid(value)) return null;
            normalized.put(entry.getKey(), value);
        }
        if (!normalized.keySet().containsAll(required)) return null;
        return Map.copyOf(normalized);
    }

    private static boolean numericValue(EventType type, String key) {
        return switch (type) {
            case ITEM_CONSUME, ITEM_DROP, ITEM_CRAFT, ITEM_EQUIP, ITEM_UNEQUIP, ITEM_PICKUP -> "amount".equals(key);
            case PLAYER_HIT_ENTITY, PLAYER_DAMAGED, PROJECTILE_HIT_ENTITY, NPC_ATTACKED -> "amount".equals(key);
            case OBJECTIVE_PROGRESSED -> "previousProgress".equals(key) || "progress".equals(key);
            default -> false;
        };
    }

    private static boolean semanticKey(String key) {
        return Set.of("itemKey", "blockKey", "recipeKey", "npcKey", "regionKey", "questKey", "objectiveKey",
            "entityType", "projectile", "weapon", "attacker").contains(key);
    }

    private static boolean validUuid(Object value) {
        if (!(value instanceof String text)) return false;
        try { java.util.UUID.fromString(text); return true; }
        catch (IllegalArgumentException ignored) { return false; }
    }

    private static boolean integerValue(EventType type, String key) {
        return switch (type) {
            case ITEM_CONSUME, ITEM_DROP, ITEM_CRAFT, ITEM_EQUIP, ITEM_UNEQUIP, ITEM_PICKUP,
                 PLAYER_HELD_SLOT_CHANGE -> Set.of("amount", "previousSlot", "newSlot").contains(key);
            default -> false;
        };
    }

    private static boolean requiresPlayer(EventType type) {
        return !Set.of(EventType.VARIABLE_CHANGE, EventType.QUEST_STARTED, EventType.QUEST_COMPLETED,
            EventType.QUEST_STATUS_CHANGED, EventType.NPC_ATTACKED, EventType.NPC_DIED, EventType.EXTENSION_EVENT).contains(type);
    }

    private static Location toLocation(GameplayEventSink.Position position) {
        if (position == null || position.worldKey() == null) return null;
        org.bukkit.World world = org.bukkit.Bukkit.getWorld(position.worldKey());
        return world == null ? null : new Location(world, position.x(), position.y(), position.z(), position.yaw(), position.pitch());
    }

    private static Location toLocation(com.apeyron.theatron.api.region.RegionProvider.Position position) {
        if (position == null || position.world() == null) return null;
        org.bukkit.World world = org.bukkit.Bukkit.getWorld(position.world());
        return world == null ? null : new Location(world, position.x(), position.y(), position.z());
    }

    Registration registerContribution(String moduleId, String eventType) {
        if (moduleId == null || moduleId.isBlank() || EventType.fromEventType(eventType) == null) {
            throw new IllegalArgumentException("Unsupported Flow event contribution");
        }
        String key = moduleId + ":" + eventType;
        if (!eventContributions.add(key)) throw new IllegalStateException("Flow event contribution already registered: " + key);
        return () -> eventContributions.remove(key);
    }

    private boolean markDelivered(String id) {
        if (!delivered.add(id)) return false;
        deliveredOrder.add(id);
        while (deliveredOrder.size() > MAX_DELIVERED_OCCURRENCES) {
            String evicted = deliveredOrder.poll();
            if (evicted != null) delivered.remove(evicted);
        }
        return true;
    }

    int subscriberCount() {
        return catalog.get().size();
    }

    GameplaySubscriberCatalog activeCatalog() {
        return catalog.get();
    }

    void npcInteraction(FlowTriggerRuntime.NpcInteraction interaction) {
        if (interaction == null) return;
        emit(Occurrence.npcInteraction(interaction, null));
    }

    void regionMembership(RuntimeRegionRuntime.MembershipTransition transition) {
        if (transition == null || !transition.isGameplay()) return;
        // Membership callbacks may be provider-owned; resolve Bukkit world only on server thread.
        mainThread.execute(() -> {
            Location location = toLocation(transition.position());
            for (String key : transition.entered().stream().sorted().toList()) {
                emit(Occurrence.region(transition, EventType.REGION_ENTER, key, location,
                    adapterEpoch + ":" + adapterSequence.incrementAndGet()));
            }
            for (String key : transition.exited().stream().sorted().toList()) {
                emit(Occurrence.region(transition, EventType.REGION_EXIT, key, location,
                    adapterEpoch + ":" + adapterSequence.incrementAndGet()));
            }
        });
    }

    void questProjection(QuestRuntime.ProjectionUpdate update) {
        if (update == null || update.playerId() == null) return;
        // Quest providers may publish projections from their own worker. Keep every Bukkit
        // lookup inside the main-thread boundary before taking the immutable snapshot.
        mainThread.execute(() -> questProjectionOnMain(update));
    }

    private void questProjectionOnMain(QuestRuntime.ProjectionUpdate update) {
        org.bukkit.entity.Player player = org.bukkit.Bukkit.getPlayer(update.playerId());
        Location location = player == null ? null : player.getLocation();
        for (QuestRuntime.Transition transition : update.transitions()) {
            Map<String, Object> values = new LinkedHashMap<>();
            values.put("questKey", transition.questKey());
            values.put("previousStatus", transition.from().name().toLowerCase(java.util.Locale.ROOT));
            values.put("newStatus", transition.to().name().toLowerCase(java.util.Locale.ROOT));
            values.put("status", values.get("newStatus"));
            String base = "quest-status:" + update.playerId() + ":" + transition.questKey() + ":" + update.projection().revision();
            emit(new Occurrence(base + ":status", EventType.QUEST_STATUS_CHANGED, update.playerId(), location, values));
            if (transition.from() != QuestRuntime.Status.ACTIVE && transition.to() == QuestRuntime.Status.ACTIVE) {
                emit(new Occurrence(base + ":started", EventType.QUEST_STARTED, update.playerId(), location, values));
            }
            // quest.completed is emitted only by Quest's durable one-shot completion latch.
            // Projection status transitions must never fabricate a replayable completion event.
        }
        if (!update.objectiveTransitions().isEmpty()) {
            for (QuestRuntime.ObjectiveTransition transition : update.objectiveTransitions()) {
                String base = "objective:" + update.playerId() + ":" + transition.questKey() + ":"
                    + transition.objectiveKey() + ":" + update.projection().revision();
                if (transition.previousProgress() != transition.progress()) {
                    Map<String, Object> values = new LinkedHashMap<>();
                    values.put("questKey", transition.questKey());
                    values.put("objectiveKey", transition.objectiveKey());
                    values.put("previousProgress", transition.previousProgress());
                    values.put("progress", transition.progress());
                    emit(new Occurrence(base + ":progressed", EventType.OBJECTIVE_PROGRESSED,
                        update.playerId(), location, values));
                }
                if (!transition.previousCompleted() && transition.completed()) {
                    emit(new Occurrence(base + ":completed", EventType.OBJECTIVE_COMPLETED,
                        update.playerId(), location, Map.of("questKey", transition.questKey(), "objectiveKey", transition.objectiveKey())));
                }
            }
            objectiveSnapshots.remove(update.playerId());
            return;
        }
        // Compatibility path for older Quest providers that only publish tracked sidebar lines.
        QuestRuntime.TrackedQuest tracked = update.projection().trackedQuest().orElse(null);
        if (tracked == null) { objectiveSnapshots.remove(update.playerId()); return; }
        Map<String, ObjectiveSnapshot> previous = objectiveSnapshots.get(update.playerId());
        Map<String, ObjectiveSnapshot> current = new LinkedHashMap<>();
        for (QuestRuntime.ObjectiveLine objective : tracked.objectives()) {
            ObjectiveSnapshot snapshot = new ObjectiveSnapshot(objective.current(), objective.target(), objective.completed());
            current.put(objective.key(), snapshot);
            ObjectiveSnapshot before = previous == null ? null : previous.get(objective.key());
            if (before != null && before.current() != snapshot.current()) {
                Map<String, Object> values = new LinkedHashMap<>();
                values.put("questKey", tracked.key()); values.put("objectiveKey", objective.key()); values.put("previousProgress", before.current()); values.put("progress", snapshot.current());
                emit(new Occurrence("objective-progressed:" + update.playerId() + ":" + tracked.key() + ":" + objective.key() + ":" + tracked.revision(), EventType.OBJECTIVE_PROGRESSED, update.playerId(), location, values));
            }
            if (before != null && !before.completed() && snapshot.completed()) {
                emit(new Occurrence("objective-completed:" + update.playerId() + ":" + tracked.key() + ":" + objective.key() + ":" + tracked.revision(), EventType.OBJECTIVE_COMPLETED, update.playerId(), location, Map.of("questKey", tracked.key(), "objectiveKey", objective.key())));
            }
        }
        objectiveSnapshots.put(update.playerId(), Map.copyOf(current));
    }

    private CompletableFuture<Void> dispatch(Occurrence occurrence, GameplaySubscriberCatalog accepted, Set<String> blockedProgress) {
        // Subscriber index lookup is pure and stays off Paper's main thread. Bukkit player
        // resolution and Flow execution are scheduled back onto the main thread per match.
        return CompletableFuture.supplyAsync(() -> accepted.match(occurrence), lookupExecutor)
            .thenCompose(subscribers -> {
                CompletableFuture<Void> chain = CompletableFuture.completedFuture(null);
                for (GameplaySubscriberCatalog.Subscriber subscriber : subscribers) {
                    chain = chain.thenCompose(ignored -> runSubscriber(occurrence, subscriber, accepted, blockedProgress));
                }
                return chain;
            });
    }

    private CompletableFuture<Void> runSubscriber(Occurrence occurrence, GameplaySubscriberCatalog.Subscriber subscriber,
                                                  GameplaySubscriberCatalog accepted, Set<String> blockedProgress) {
        CompletableFuture<Void> completion = new CompletableFuture<>();
        mainThread.execute(() -> {
            if (catalog.get() != accepted) {
                completion.complete(null);
                return;
            }
            try {
                GlobalWorkflow flow = subscriber.flow();
                runner.run(flow, occurrence, blockedProgress).whenComplete((ignored, error) -> {
                    if (error != null) completion.completeExceptionally(error); else completion.complete(null);
                });
            } catch (RuntimeException error) {
                completion.completeExceptionally(error);
            }
        });
        return completion;
    }

    @Override
    public void close() {
        clear();
        eventContributions.clear();
        runner.cancelAll();
    }

    enum EventType {
        PLAYER_JOIN("event.player-join"),
        PLAYER_RESPAWN("event.player-respawn"),
        BLOCK_BREAK("event.block-break"),
        BLOCK_PLACE("event.block-place"),
        BLOCK_INTERACTION("event.block-interaction"),
        ENTITY_KILL("event.entity-kill"),
        ITEM_PICKUP("event.item-pickup"),
        NPC_INTERACTION("event.npc-interaction"),
        REGION_ENTER("event.region-enter"),
        REGION_EXIT("event.region-exit"),
        VARIABLE_CHANGE("event.variable-changed"),
        PLAYER_QUIT("event.player-quit"),
        PLAYER_DEATH("event.player-death"),
        PLAYER_WORLD_CHANGE("event.player-world-change"),
        PLAYER_TELEPORT("event.player-teleport"),
        PLAYER_KILL_PLAYER("event.player-kill-player"),
        PLAYER_GAMEMODE_CHANGE("event.player-gamemode-change"),
        PLAYER_HELD_SLOT_CHANGE("event.player-held-slot-change"),
        ITEM_CONSUME("event.item-consume"),
        ITEM_DROP("event.item-drop"),
        ITEM_CRAFT("event.item-craft"),
        ITEM_EQUIP("event.item-equip"),
        ITEM_UNEQUIP("event.item-unequip"),
        PLAYER_HIT_ENTITY("event.player-hit-entity"),
        PLAYER_DAMAGED("event.player-damaged"),
        PROJECTILE_HIT_BLOCK("event.projectile-hit-block"),
        PROJECTILE_HIT_ENTITY("event.projectile-hit-entity"),
        QUEST_STARTED("event.quest-started"),
        QUEST_COMPLETED("event.quest-completed"),
        QUEST_STATUS_CHANGED("event.quest-status-changed"),
        OBJECTIVE_PROGRESSED("event.objective-progressed"),
        OBJECTIVE_COMPLETED("event.objective-completed"),
        NPC_ATTACKED("event.npc-attacked"),
        NPC_DIED("event.npc-died"),
        EXTENSION_EVENT("extension.entry"),
        ;

        // P0 lifecycle, item/combat and semantic families. Wire names remain stable even when
        // Paper/Citizens providers change.

        private final String nodeType;

        EventType(String nodeType) { this.nodeType = nodeType; }
        String nodeType() { return nodeType; }

        static EventType fromNodeType(String nodeType) {
            for (EventType type : values()) if (type.nodeType.equals(nodeType)) return type;
            return null;
        }

        static EventType fromEventType(String eventType) {
            if (eventType == null) return null;
            return switch (eventType) {
                case "player.join" -> PLAYER_JOIN;
                case "player.respawn" -> PLAYER_RESPAWN;
                case "block.break" -> BLOCK_BREAK;
                case "block.place" -> BLOCK_PLACE;
                case "block.interact" -> BLOCK_INTERACTION;
                case "entity.kill" -> ENTITY_KILL;
                case "item.pickup" -> ITEM_PICKUP;
                case "npc.interaction" -> NPC_INTERACTION;
                case "region.enter" -> REGION_ENTER;
                case "region.exit" -> REGION_EXIT;
                case "story.variable-changed" -> VARIABLE_CHANGE;
                case "player.quit" -> PLAYER_QUIT;
                case "player.death" -> PLAYER_DEATH;
                case "player.world-change" -> PLAYER_WORLD_CHANGE;
                case "player.teleport" -> PLAYER_TELEPORT;
                case "player.kill-player" -> PLAYER_KILL_PLAYER;
                case "player.gamemode-change" -> PLAYER_GAMEMODE_CHANGE;
                case "player.held-slot-change" -> PLAYER_HELD_SLOT_CHANGE;
                case "item.consume" -> ITEM_CONSUME;
                case "item.drop" -> ITEM_DROP;
                case "item.craft" -> ITEM_CRAFT;
                case "item.equip" -> ITEM_EQUIP;
                case "item.unequip" -> ITEM_UNEQUIP;
                case "player.hit-entity" -> PLAYER_HIT_ENTITY;
                case "player.damaged" -> PLAYER_DAMAGED;
                case "projectile.hit-block" -> PROJECTILE_HIT_BLOCK;
                case "projectile.hit-entity" -> PROJECTILE_HIT_ENTITY;
                case "quest.started" -> QUEST_STARTED;
                case "quest.completed" -> QUEST_COMPLETED;
                case "quest.status-changed" -> QUEST_STATUS_CHANGED;
                case "objective.progressed" -> OBJECTIVE_PROGRESSED;
                case "objective.completed" -> OBJECTIVE_COMPLETED;
                case "npc.attacked" -> NPC_ATTACKED;
                case "npc.died" -> NPC_DIED;
                case GameplayEventSink.EXTENSION_EVENT -> EXTENSION_EVENT;
                default -> null;
            };
        }
    }

    /** Immutable event-time values exposed through Flow data placeholders. */
    record Occurrence(
        String id,
        EventType type,
        UUID playerId,
        Location location,
        Map<String, Object> values,
        String sourceCapability,
        String causationId
    ) {
        Occurrence {
            if (id == null || id.isBlank()) throw new IllegalArgumentException("gameplay occurrence id is required");
            if (type == null) throw new IllegalArgumentException("gameplay occurrence type is required");
            location = location == null ? null : location.clone();
            values = Map.copyOf(values == null ? Map.of() : new LinkedHashMap<>(values));
            sourceCapability = sourceCapability == null || sourceCapability.isBlank() ? "theatron:flow-events" : sourceCapability;
            causationId = causationId == null || causationId.isBlank() ? id : causationId;
        }

        Occurrence(String id, EventType type, UUID playerId, Map<String, ?> values) {
            this(id, type, playerId, null, copyValues(values), "", "");
        }

        Occurrence(String id, EventType type, UUID playerId, Location location, Map<String, ?> values) {
            this(id, type, playerId, location, copyValues(values), "", "");
        }

        private static Map<String, Object> copyValues(Map<String, ?> values) {
            if (values == null || values.isEmpty()) return Map.of();
            Map<String, Object> copy = new LinkedHashMap<>();
            values.forEach(copy::put);
            return copy;
        }

        static Occurrence of(String id, EventType type, UUID playerId, Location location) {
            return new Occurrence(id, type, playerId, location, Map.of());
        }

        static Occurrence npcInteraction(FlowTriggerRuntime.NpcInteraction interaction, Location location) {
            return new Occurrence(interaction.occurrenceId(), EventType.NPC_INTERACTION,
                interaction.playerId(), location, Map.of("npcKey", interaction.npcKey()));
        }

        static Occurrence region(RuntimeRegionRuntime.MembershipTransition transition, EventType type,
                                 String regionKey, Location location, String sequence) {
            return new Occurrence(
                type.nodeType() + ":" + transition.playerId() + ":" + regionKey + ":" + sequence,
                type,
                transition.playerId(),
                location,
                Map.of("regionKey", regionKey));
        }

        static Occurrence variableChange(StoryState.CommittedChange change, String prefix) {
            String subject = change.playerId() == null ? "server" : change.playerId().toString();
            Map<String, Object> values = new LinkedHashMap<>();
            values.put("variableKey", change.variableKey());
            if (change.previousValue() != null) values.put("previousValue", valueText(change.previousValue()));
            values.put("newValue", valueText(change.value()));
            return new Occurrence(prefix + ":" + subject + ":" + change.variableKey() + ":" + change.revision(),
                EventType.VARIABLE_CHANGE, change.playerId(), null, values);
        }

        private static Object valueText(StoryValues.Value value) {
            return switch (value) {
                case StoryValues.BooleanValue item -> item.value();
                case StoryValues.IntegerValue item -> item.value();
                case StoryValues.DecimalValue item -> new java.math.BigDecimal(item.value());
                case StoryValues.EnumValue item -> item.value();
            };
        }
    }

    private record ObjectiveSnapshot(long current, long target, boolean completed) {}
}
