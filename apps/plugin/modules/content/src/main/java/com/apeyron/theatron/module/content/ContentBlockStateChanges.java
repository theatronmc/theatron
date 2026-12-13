package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.content.CustomBlockStateContract;
import com.apeyron.theatron.api.content.ItemReadContract;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.extensions.sdk.runtime.EffectInvocation;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import org.bukkit.Bukkit;
import org.bukkit.GameMode;
import org.bukkit.World;
import org.bukkit.block.Block;
import org.bukkit.block.data.BlockData;
import org.bukkit.entity.Player;
import org.bukkit.event.entity.EntityChangeBlockEvent;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.function.BooleanSupplier;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * Custom block state changes: {@code theatron:custom-block-states} for Extensions, and an interaction binding's transition once its
 * click was reported, on one path. Server thread only. Admission, at once: a governed instance of the Item at the expected state
 * revision, a state to move to, a journal that can record it; every cell's record then becomes {@code changing} together. Commit,
 * once that snapshot is durable, at its turn in the shared budget: everything is checked again, protection decides on one
 * {@code EntityChangeBlockEvent} for the root as the player, and the native state, light and records change together with one
 * {@code STATE_CHANGED}; anything else restores every record. A door's or slab's states move only its light.
 */
final class ContentBlockStateChanges implements CustomBlockStateContract {
    private final ContentBlockRuntime blocks;
    private final ContentBlockLights lights;
    private final ContentBlockEvents events;
    private final ActiveContentRuntime content;
    private final BooleanSupplier serverThread;
    private final Logger logger;
    private final Map<UUID, Change> changes = new HashMap<>();
    private final ContentBlockBudget budget;
    /** Changes whose changing records are durable, waiting for their commit's turn in the shared budget. */
    private final ArrayDeque<Change> committable = new ArrayDeque<>();
    private final ContentBlockBudget.Lane lane = new ContentBlockBudget.Lane(ContentBlockBudget.Kind.STATES) {
        @Override boolean ready(long window) { return !committable.isEmpty(); }

        @Override boolean pending() { return !committable.isEmpty(); }

        @Override int run(long window) {
            Change change = committable.poll();
            if (change == null || changes.get(change.root().instanceId()) != change) return 0;
            try {
                commit(change);
            } catch (RuntimeException failure) {
                logger.log(Level.WARNING, "A custom block state change failed", failure);
                if (changes.get(change.root().instanceId()) == change)
                    end(change, change.before(), Changed.refused(AbilityOutcome.FAILED, "The server failed during the change"));
            }
            return 1;
        }
    };
    private boolean closed;

    /** One change: every cell's record before and while it changes, root first (the same lists the runtime holds). */
    private record Change(List<ContentBlockInstance> before, List<ContentBlockInstance> changing, ContentBlockProfile profile,
                          ContentBlockStates.State target, int level, List<BlockPosition> candidates, UUID playerId,
                          Optional<String> binding, ActiveContentRuntime.Generation generation, BooleanSupplier live,
                          CompletableFuture<Changed> result) {
        ContentBlockInstance root() { return before.get(0); }
    }

    ContentBlockStateChanges(ContentBlockRuntime blocks, ContentBlockLights lights, ContentBlockEvents events, ActiveContentRuntime content,
                             BooleanSupplier serverThread, Logger logger) {
        this.blocks = Objects.requireNonNull(blocks, "blocks");
        this.lights = Objects.requireNonNull(lights, "lights");
        this.events = Objects.requireNonNull(events, "events");
        this.content = Objects.requireNonNull(content, "content");
        this.serverThread = Objects.requireNonNull(serverThread, "serverThread");
        this.logger = Objects.requireNonNull(logger, "logger");
        this.budget = blocks.budget();
        budget.add(lane);
    }

    @Override public EffectOperation<Changed> change(Request request) {
        Objects.requireNonNull(request, "request");
        if (!serverThread.getAsBoolean()) throw new IllegalStateException("Custom block contracts require the server thread");
        CompletableFuture<Changed> result = new CompletableFuture<>();
        try {
            admit(request.playerId(), request.root(), request.item(), request.expectedRevision(),
                new ContentBlockStates.Transition(request.mode(), request.state(), request.other()), Optional.empty(),
                EffectInvocation.capture(), result);
        } catch (RuntimeException failure) {
            logger.log(Level.WARNING, "A custom block state change failed before it was recorded", failure);
            result.complete(Changed.refused(AbilityOutcome.FAILED, "The server failed before the change was recorded"));
        }
        return new EffectOperation<>(UUID.randomUUID(), result);
    }

    /** A click reported for {@code bindingId} whose transition asks for a change: a request's path, at the revision the click saw. */
    void transition(ContentBlockInstance instance, UUID playerId, String bindingId, ContentBlockStates.Transition transition) {
        try {
            admit(playerId, instance.root(), new RuntimeResourceReference(ItemReadContract.ITEM_KIND, instance.itemKey()),
                instance.stateRevision(), transition, Optional.of(bindingId), () -> true, new CompletableFuture<>());
        } catch (RuntimeException failure) {
            logger.log(Level.WARNING, "A custom block's transition failed before it was recorded", failure);
        }
    }

    /** Test seam and health: changes recorded and not yet committed or refused. */
    int pending() { return changes.size(); }

    private void admit(UUID playerId, BlockPosition root, RuntimeResourceReference item, long expected,
                       ContentBlockStates.Transition transition, Optional<String> binding, BooleanSupplier live,
                       CompletableFuture<Changed> result) {
        if (closed) {
            result.complete(Changed.refused(AbilityOutcome.CANCELLED, "Custom blocks are closed"));
            return;
        }
        Player player = Bukkit.getPlayer(playerId);
        if (player == null || !player.isOnline() || player.isDead()) {
            result.complete(Changed.refused(AbilityOutcome.STALE, "The player is not online"));
            return;
        }
        if (player.getGameMode() == GameMode.SPECTATOR) {
            result.complete(Changed.refused(AbilityOutcome.DENIED, "A spectator changes no block"));
            return;
        }
        var governed = blocks.governed(root).orElse(null);
        List<ContentBlockInstance> cells = governed == null ? null : blocks.cellsOf(governed.instance());
        if (governed == null || cells == null || !governed.instance().root().equals(root) || !ItemReadContract.ITEM_KIND.equals(item.kind())
            || !governed.instance().itemKey().equals(item.key())) {
            result.complete(Changed.refused(AbilityOutcome.NO_ELIGIBLE_TARGET, "No custom block of this Item has this root now"));
            return;
        }
        ContentBlockInstance instance = governed.instance();
        ContentBlockProfile profile = governed.profile();
        if (instance.stateRevision() != expected) {
            result.complete(Changed.refused(AbilityOutcome.STALE, "The block's state revision is " + instance.stateRevision() + ", not "
                + expected));
            return;
        }
        var target = ContentBlockStates.target(profile.states(), instance.state(), transition).orElse(null);
        if (target == null) {
            result.complete(Changed.refused(AbilityOutcome.NO_ELIGIBLE_TARGET, instance.state().map(state -> "Nothing to change from state "
                + state).orElse("The block's profile has no states")));
            return;
        }
        if (!blocks.recordable(instance)) {
            result.complete(Changed.refused(AbilityOutcome.INSUFFICIENT_RESOURCE, "The journal cannot record the change now"));
            return;
        }
        World world = Objects.requireNonNull(Bukkit.getWorld(root.worldId()), "world");
        int level = ContentBlockStates.light(profile, Optional.of(target.id()));
        // Every cell its light may take once the change lands: those it has, then new ones beside any of its cells, at most six.
        List<BlockPosition> intent = new ArrayList<>(instance.light().cells());
        List<BlockPosition> candidates = new ArrayList<>();
        if (level > 0) {
            for (BlockPosition cell : lights.candidates(blocks(world, cells))) {
                if (intent.size() >= ContentBlockInstance.Light.MAX_CELLS) break;
                if (intent.contains(cell)) continue;
                intent.add(cell);
                candidates.add(cell);
            }
        }
        List<ContentBlockInstance> changing = new ArrayList<>(cells.size());
        for (ContentBlockInstance cell : cells) {
            changing.add(cell == instance
                ? cell.changing(ContentBlockInstance.Light.of(Math.max(level, instance.light().level()), intent))
                : cell.changing(ContentBlockInstance.Light.NONE));
        }
        Change change = new Change(List.copyOf(cells), List.copyOf(changing), profile, target, level, List.copyOf(candidates), playerId,
            binding, content.generation(), live, result);
        changes.put(instance.instanceId(), change);
        if (!blocks.beginChange(change.before(), change.changing(), error -> durable(change, error))) {
            changes.remove(instance.instanceId(), change);
            result.complete(Changed.refused(AbilityOutcome.STALE, "The block changed before its state change was recorded"));
        }
    }

    /** The changing records are durable: the commit is scheduled work, rechecking everything at its turn. */
    private void durable(Change change, Throwable error) {
        if (changes.get(change.root().instanceId()) != change) return;
        if (error != null) {
            end(change, change.before(), Changed.refused(AbilityOutcome.FAILED, "The pending change could not be recorded"));
            return;
        }
        committable.add(change);
        budget.offer(lane);
    }

    private void commit(Change change) {
        BlockPosition at = change.root().position();
        if (content.generation() != change.generation()) {
            end(change, change.before(), Changed.refused(AbilityOutcome.STALE, "A publication replaced the block's profile first"));
            return;
        }
        if (!change.live().getAsBoolean()) {
            end(change, change.before(), Changed.refused(AbilityOutcome.CANCELLED, "The execution that asked has ended"));
            return;
        }
        Player player = Bukkit.getPlayer(change.playerId());
        if (player == null || !player.isOnline() || player.isDead()) {
            end(change, change.before(), Changed.refused(AbilityOutcome.STALE, "The player left before the change committed"));
            return;
        }
        if (player.getGameMode() == GameMode.SPECTATOR) {
            end(change, change.before(), Changed.refused(AbilityOutcome.DENIED, "A spectator changes no block"));
            return;
        }
        World world = Bukkit.getWorld(at.worldId());
        if (world == null || !world.isChunkLoaded(at.x() >> 4, at.z() >> 4) || !blocks.current(change.changing())) {
            end(change, change.before(), Changed.refused(AbilityOutcome.STALE, "The block is no longer loaded"));
            return;
        }
        List<Block> cells = blocks(world, change.before());
        if (!holds(change, cells)) {
            end(change, change.before(), Changed.refused(AbilityOutcome.STALE, "The cell no longer holds the block placed"));
            return;
        }
        Block block = cells.get(0);
        BlockData data = ContentBlockStates.data(block.getBlockData(), change.target());
        // Protection first, as the player, once for the root; the guard lets the instance's own cells' events through.
        boolean allowed = blocks.committing(change.before().stream().map(ContentBlockInstance::position).toList(), () -> {
            EntityChangeBlockEvent ask = new EntityChangeBlockEvent(player, block, data);
            Bukkit.getPluginManager().callEvent(ask);
            return !ask.isCancelled();
        });
        if (!allowed) {
            end(change, change.before(), Changed.refused(AbilityOutcome.DENIED, "Protection refused the change"));
            return;
        }
        // A listener may have changed a cell during the event: the change applies only to the block it was asked for.
        if (!holds(change, cells)) {
            end(change, change.before(), Changed.refused(AbilityOutcome.STALE, "The cell changed while protection decided"));
            return;
        }
        // Only a single cell's state overrides a native property; a door's or slab's change moves its light alone.
        if (!data.getAsString().equals(block.getBlockData().getAsString())) block.setBlockData(data, true);
        ContentBlockInstance.Light light = lights.update(player, block, change.root().light(), change.level(), change.candidates());
        List<ContentBlockInstance> committed = new ArrayList<>(cells.size());
        for (ContentBlockInstance cell : change.before()) {
            committed.add(cell.changed(change.target().id(),
                ContentBlockStates.fingerprint(change.profile(), cell.fingerprint(), change.target()),
                cell == change.root() ? light : ContentBlockInstance.Light.NONE));
        }
        ContentBlockInstance root = committed.get(0);
        String previous = change.root().state().orElseThrow();
        end(change, List.copyOf(committed), new Changed(AbilityOutcome.APPLIED, Optional.of(ContentBlockEvents.instanceReference(root)),
            Optional.of(change.target().id()), "Changed from " + previous + " to " + change.target().id()));
        // One STATE_CHANGED per committed change, once the world changed and the records committed, named by the root.
        events.stateChanged(root, change.playerId(), previous, change.target().id(), change.binding(), change.generation());
    }

    /** Whether every cell still holds the block its record placed, under the profile that governed the change. */
    private static boolean holds(Change change, List<Block> cells) {
        for (int index = 0; index < cells.size(); index++) {
            if (!ContentBlockShapes.holds(change.profile(), change.before().get(index).fingerprint(), cells.get(index).getBlockData()))
                return false;
        }
        return true;
    }

    private static List<Block> blocks(World world, List<ContentBlockInstance> cells) {
        return cells.stream().map(cell -> world.getBlockAt(cell.position().x(), cell.position().y(), cell.position().z())).toList();
    }

    private void end(Change change, List<ContentBlockInstance> records, Changed outcome) {
        changes.remove(change.root().instanceId(), change);
        blocks.endChange(change.changing(), records);
        change.result().complete(outcome);
    }

    /** Content stops: a change recorded but not committed is restored as it was, and reported cancelled. */
    void close() {
        closed = true;
        committable.clear();
        for (Change change : List.copyOf(changes.values())) {
            end(change, change.before(), Changed.refused(AbilityOutcome.CANCELLED, "Content stopped before the change committed"));
        }
    }
}
