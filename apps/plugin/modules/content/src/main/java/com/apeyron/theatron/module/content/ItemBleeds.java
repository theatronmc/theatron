package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityCausation;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.content.ItemBleedContract;
import com.apeyron.theatron.api.world.WorldEntityEffectsContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectInvocation;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import org.bukkit.Bukkit;
import org.bukkit.entity.LivingEntity;
import org.bukkit.entity.Player;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.IntSupplier;
import java.util.function.Supplier;

/**
 * Bleeds started by Items ({@code theatron:item-bleeds}). Content owns them because it knows the
 * attacker's lifecycle and the generation that holds the Item; World owns the damage.
 *
 * <p>One bleed per source Item, attacker and victim. Another start refreshes the remaining ticks and
 * keeps the rhythm, so hits faster than the interval cannot postpone the next tick. The first tick
 * lands one interval after the start, outside the invulnerability window the triggering hit opened.
 * Each tick is World's confirmed, attributed damage inside the causation frame that started the
 * bleed, so protection and cancellation are decided afresh every tick, and a bleed's own damage can
 * neither start nor refresh a bleed. A tick is the ability's damage, not the attacker's hit: Item
 * programs never observe it ({@link #ticking}). A bleed outlives the program that started it and ends,
 * with no further tick, once the Extension scope that started or last refreshed it is retired. One module
 * task runs only while a bleed exists. Server thread only.
 */
final class ItemBleeds {
    static final int MAX_ACTIVE = 256;
    static final int MAX_PER_ATTACKER = 16;

    private final ActiveContentRuntime content;
    private final IntSupplier tick;
    private final Consumer<Throwable> failure;
    private final Map<Key, Bleed> active = new LinkedHashMap<>();
    private WorldEntityEffectsContract world;
    private MainThread main;
    private Registration task;

    private record Key(UUID attacker, String item, UUID victim) {}
    private static final class Bleed {
        ItemBleedContract.Request request;
        Optional<AbilityCausation> origin;
        /** The Extension scope of the start or refresh that set this bleed: live while its generation and binding are. */
        BooleanSupplier scope;
        int remaining;
        int next;

        Bleed(ItemBleedContract.Request request, Optional<AbilityCausation> origin, BooleanSupplier scope, int remaining, int next) {
            this.request = request; this.origin = origin; this.scope = scope; this.remaining = remaining; this.next = next;
        }
    }
    /** The bleed whose damage call is on the stack: the hit it raises is the bleed's, not the attacker's. */
    private Bleed ticking;

    ItemBleeds(ActiveContentRuntime content, IntSupplier tick, Consumer<Throwable> failure) {
        this.content = Objects.requireNonNull(content, "content");
        this.tick = Objects.requireNonNull(tick, "tick");
        this.failure = Objects.requireNonNull(failure, "failure");
    }

    /** The damage provider came or went. Losing it ends every bleed: none may outlive its damage path. */
    void bind(WorldEntityEffectsContract provider, MainThread thread) {
        if (provider == null) retireAll();
        this.world = provider;
        this.main = thread;
    }

    ItemBleedContract.Bled start(ItemBleedContract.Request request) {
        // Admission clears the generating ability but keeps the lineage: a bleed tick's hit, observed by an Item
        // program, still descends from the bleed. Hits other abilities generated may start one.
        if (AbilityCausation.current().filter(frame -> frame.descendsFrom(request.ability())).isPresent())
            return refused(AbilityOutcome.DENIED, "Bleed damage cannot start or refresh a bleed");
        if (world == null || main == null) return refused(AbilityOutcome.FAILED, "No damage provider is available");
        Player attacker = Bukkit.getPlayer(request.playerId());
        if (attacker == null || !attacker.isOnline() || attacker.isDead())
            return refused(AbilityOutcome.STALE, "The attacker is unavailable");
        if (!content.itemKeys().contains(request.item().key()))
            return refused(AbilityOutcome.STALE, "The active plan no longer holds the source Item");
        if (!(Bukkit.getEntity(request.victimId()) instanceof LivingEntity victim) || !victim.isValid() || victim.isDead()
            || victim.getUniqueId().equals(attacker.getUniqueId()))
            return refused(AbilityOutcome.NO_ELIGIBLE_TARGET, "The victim is not another living entity");
        var key = new Key(request.playerId(), request.item().key(), request.victimId());
        Bleed running = active.get(key);
        if (running == null && (active.size() >= MAX_ACTIVE
            || active.keySet().stream().filter(other -> other.attacker().equals(request.playerId())).count() >= MAX_PER_ATTACKER))
            return refused(AbilityOutcome.DENIED, "Bleed capacity is exhausted");
        EffectInvocation.requireActive();
        // The bleed outlives the call that starts it, never the Extension that made the call.
        BooleanSupplier scope = EffectInvocation.captureScope();
        int hits = request.durationTicks() / request.intervalTicks();
        if (running != null) {
            running.request = request;
            running.origin = AbilityCausation.current();
            running.scope = scope;
            running.remaining = hits;
            return new ItemBleedContract.Bled(AbilityOutcome.APPLIED, true, "refreshed");
        }
        active.put(key, new Bleed(request, AbilityCausation.current(), scope, hits, tick.getAsInt() + request.intervalTicks()));
        if (task == null) task = main.repeating(1, 1, this::pulse);
        return new ItemBleedContract.Bled(AbilityOutcome.APPLIED, false, "started");
    }

    /** Deals every tick that is due; runs from the module task. */
    void pulse() {
        int now = tick.getAsInt();
        for (var entry : List.copyOf(active.entrySet())) {
            Bleed bleed = entry.getValue();
            if (active.get(entry.getKey()) != bleed || now - bleed.next < 0) continue;
            try {
                if (!hit(bleed) && active.get(entry.getKey()) == bleed) active.remove(entry.getKey());
            } catch (RuntimeException error) {
                active.remove(entry.getKey());
                report(error);
            }
        }
        stopIfIdle();
    }

    /**
     * One tick of damage. False once the bleed is over: finished, or its attacker, victim, provider or the
     * Extension scope that set it gone.
     */
    private boolean hit(Bleed bleed) {
        var request = bleed.request;
        Player attacker = Bukkit.getPlayer(request.playerId());
        if (world == null || attacker == null || !attacker.isOnline() || attacker.isDead()) return false;
        if (!(Bukkit.getEntity(request.victimId()) instanceof LivingEntity victim) || !victim.isValid() || victim.isDead())
            return false;
        // Asked immediately before the damage: a retired Extension's bleed ends with no further tick.
        if (!bleed.scope.getAsBoolean()) return false;
        var damage = new WorldEntityEffectsContract.Damage(request.playerId(), request.victimId(), request.damage(),
            request.ability());
        WorldEntityEffectsContract provider = world;
        Supplier<EffectOperation<WorldEntityEffectsContract.Damaged>> call = () -> provider.damage(damage);
        EffectOperation<WorldEntityEffectsContract.Damaged> operation;
        Bleed enclosing = ticking;
        ticking = bleed;
        try { operation = bleed.origin.map(frame -> AbilityCausation.within(frame, call)).orElseGet(call); }
        finally { ticking = enclosing; }
        bleed.remaining--;
        bleed.next += request.intervalTicks();
        var result = operation.getCompletion().toCompletableFuture().getNow(null);
        // A cancelled or absorbed tick still spends its turn; the cap, a vanished attacker or a
        // failing provider end the bleed.
        if (result != null && (result.outcome() == AbilityOutcome.DENIED || result.outcome() == AbilityOutcome.STALE
            || result.outcome() == AbilityOutcome.FAILED)) return false;
        return bleed.remaining > 0;
    }

    /** Logout, death or world change of the attacker ends the bleeds it started. */
    void retireAttacker(UUID attacker) {
        active.keySet().removeIf(key -> key.attacker().equals(attacker));
        stopIfIdle();
    }

    /** A victim that died or left is no longer bleeding. */
    void retireVictim(UUID victim) {
        active.keySet().removeIf(key -> key.victim().equals(victim));
        stopIfIdle();
    }

    /** Publication retires the generation that started every running bleed. */
    void retireAll() {
        active.clear();
        stopIfIdle();
    }

    void close() {
        retireAll();
        world = null;
        main = null;
    }

    int activeCount() { return active.size(); }

    /**
     * Whether a hit by {@code attacker} on {@code victim} is raised by a bleed's own damage call, now on the
     * stack. World raises the hit synchronously inside that call, so the marker names exactly the bleed's
     * damage, whatever ability id or causation frame it carries.
     */
    boolean ticking(UUID attacker, UUID victim) {
        return ticking != null && ticking.request.playerId().equals(attacker) && ticking.request.victimId().equals(victim);
    }

    private void stopIfIdle() {
        if (!active.isEmpty() || task == null) return;
        Registration running = task;
        task = null;
        try { running.close(); }
        catch (RuntimeException error) { report(error); }
    }

    private void report(Throwable error) {
        try { failure.accept(error); }
        catch (RuntimeException ignored) { /* Diagnostics cannot stop a bleed from ending. */ }
    }

    private static ItemBleedContract.Bled refused(AbilityOutcome outcome, String detail) {
        return new ItemBleedContract.Bled(outcome, false, detail);
    }
}
