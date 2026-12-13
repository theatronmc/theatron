package com.apeyron.theatron.module.content;

import org.bukkit.Bukkit;
import org.bukkit.NamespacedKey;
import org.bukkit.Registry;
import org.bukkit.entity.Player;
import org.bukkit.event.entity.EntityPotionEffectEvent;
import org.bukkit.inventory.ItemStack;
import org.bukkit.persistence.PersistentDataContainer;
import org.bukkit.persistence.PersistentDataType;
import org.bukkit.potion.PotionEffect;
import org.bukkit.potion.PotionEffectType;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumMap;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.function.IntSupplier;

/**
 * Potion effects granted by worn or held Items ({@code theatron:equipped-effects}).
 *
 * <p>Paper cannot say who owns a potion effect, and vanilla keeps one instance per type: a weaker
 * effect waits hidden under a stronger, shorter one, while anything weaker or equal arriving under an
 * infinite effect is merged away. So this class claims only what it can recognise — one infinite
 * effect per type, at the strongest amplifier the player's Items currently grant — and remembers every
 * other source's effect that vanilla discarded because of that claim. Releasing a claim strips exactly
 * that infinite entry and writes back the envelope of everything else still running: the hidden chain
 * it found, plus the remembered effects aged by the ticks since they were seen.
 *
 * <p>Claims follow the Item equipment lifecycle; nothing polls. Each claim is also recorded in the
 * player's persistent data, which the server saves in the same file as the effects, so a claim a crash
 * left behind is recognised and stripped at that player's next join. Server thread only.
 */
final class ItemEquippedEffects {
    static final NamespacedKey MARKER = new NamespacedKey("theatron", "equipped_effects");
    /** Other sources' effects remembered per claimed type; the soonest to expire is forgotten first. */
    static final int MAX_REMEMBERED = 8;
    private static final int MAX_CHAIN = 64;
    private static final List<ContentPlan.EquipmentSlot> SLOTS = List.of(
        ContentPlan.EquipmentSlot.MAIN_HAND, ContentPlan.EquipmentSlot.OFF_HAND, ContentPlan.EquipmentSlot.HEAD,
        ContentPlan.EquipmentSlot.CHEST, ContentPlan.EquipmentSlot.LEGS, ContentPlan.EquipmentSlot.FEET);

    private final ActiveContentRuntime content;
    private final IntSupplier tick;
    private final Consumer<Throwable> failure;
    private final Map<UUID, Map<String, Claim>> players = new HashMap<>();
    private boolean mutating;
    private boolean closed;

    ItemEquippedEffects(ActiveContentRuntime content, IntSupplier tick, Consumer<Throwable> failure) {
        this.content = Objects.requireNonNull(content, "content");
        this.tick = Objects.requireNonNull(tick, "tick");
        this.failure = Objects.requireNonNull(failure, "failure");
    }

    /** The effect this module applies for one type: infinite, at the strongest amplifier granted. */
    record Grant(int amplifier, boolean ambient, boolean particles, boolean icon) {}
    private record Remembered(PotionEffect effect, int seenAt) {}
    private static final class Claim {
        Grant applied;
        final List<Remembered> others = new ArrayList<>();
    }

    /** Recomputes one player's grants from the equipment they actually wear and hold now. */
    void sync(Player player) {
        guard(() -> {
            if (closed || !player.isOnline() || player.isDead()) return;
            Map<String, Claim> claims = players.get(player.getUniqueId());
            if (claims == null) {
                clearStale(player);
                claims = new TreeMap<>();
            }
            Map<String, Grant> desired = desired(player, content.snapshot());
            var keys = new TreeSet<>(claims.keySet());
            keys.addAll(desired.keySet());
            for (String key : keys) {
                Grant wanted = desired.get(key);
                Claim claim = claims.computeIfAbsent(key, ignored -> new Claim());
                if (Objects.equals(wanted, claim.applied)) continue;
                PotionEffectType type = type(key);
                if (type == null) continue;
                if (claim.applied != null) release(player, type, claim, true);
                // A refused release still holds the old claim; never stack a second one on it.
                if (wanted != null && claim.applied == null) apply(player, type, claim, wanted);
            }
            settle(player, claims);
        });
    }

    /** Logout, death, world change: strip this player's claims. A dead player gets nothing back. */
    void retire(Player player) {
        guard(() -> {
            Map<String, Claim> claims = players.get(player.getUniqueId());
            if (claims == null) return;
            boolean restore = !player.isDead();
            claims.forEach((key, claim) -> {
                PotionEffectType type = type(key);
                if (claim.applied != null && type != null) release(player, type, claim, restore);
            });
            settle(player, claims);
        });
    }

    /** Logout: retire, then stop tracking. A refused removal leaves its marker for the next join. */
    void forget(Player player) {
        retire(player);
        players.remove(player.getUniqueId());
    }

    /**
     * Another source changed a type this module has claimed. An arrival is remembered, because under an
     * infinite effect vanilla may discard it; a removal took the type's whole chain, ours included.
     */
    void observe(EntityPotionEffectEvent event) {
        guard(() -> {
            if (closed || mutating || !(event.getEntity() instanceof Player player)) return;
            Map<String, Claim> claims = players.get(player.getUniqueId());
            Claim claim = claims == null ? null : claims.get(event.getModifiedType().getKey().toString());
            if (claim == null || claim.applied == null) return;
            switch (event.getAction()) {
                case ADDED, CHANGED -> {
                    // Expiry only promotes an effect already in the chain; nothing new arrived.
                    if (event.getCause() != EntityPotionEffectEvent.Cause.EXPIRATION && event.getNewEffect() != null)
                        remember(claim, event.getNewEffect(), tick.getAsInt());
                }
                case REMOVED, CLEARED -> {
                    // Milk, a totem, death or another plugin: whatever it removed is not ours to restore.
                    claim.applied = null;
                    claim.others.clear();
                    settle(player, claims);
                }
            }
        });
    }

    /** Module closure or quarantine: strip every claim from players still online. */
    void close() {
        if (closed) return;
        try {
            for (UUID playerId : List.copyOf(players.keySet())) {
                Player player = Bukkit.getPlayer(playerId);
                if (player != null) retire(player);
            }
        } finally {
            players.clear();
            closed = true;
        }
    }

    private Map<String, Grant> desired(Player player, ContentPlan plan) {
        Map<ContentPlan.EquipmentSlot, ContentPlan.EquippedEffectsCapability> worn = new EnumMap<>(ContentPlan.EquipmentSlot.class);
        for (ContentPlan.EquipmentSlot slot : SLOTS) {
            ItemStack stack = player.getInventory().getItem(bukkit(slot));
            if (stack == null || stack.getType().isAir() || stack.getAmount() < 1) continue;
            String key = content.itemKey(stack);
            if (key != null) plan.capability(key, ContentPlan.EquippedEffectsCapability.class)
                .ifPresent(capability -> worn.put(slot, capability));
        }
        Map<String, Grant> desired = new TreeMap<>();
        worn.forEach((slot, capability) -> {
            if (!capability.slots().contains(slot)) return;
            if (capability.fullSet().isPresent() && !fullSet(worn, capability.fullSet().get())) return;
            for (ContentPlan.EquippedEffect effect : capability.effects()) {
                // The strongest contribution wins; an equal one keeps the first slot's flags.
                desired.merge(effect.effect(),
                    new Grant(effect.amplifier(), effect.ambient(), effect.particles(), effect.icon()),
                    (held, offered) -> offered.amplifier() > held.amplifier() ? offered : held);
            }
        });
        return desired;
    }

    private static boolean fullSet(Map<ContentPlan.EquipmentSlot, ContentPlan.EquippedEffectsCapability> worn, String set) {
        for (ContentPlan.EquipmentSlot slot : ContentPlan.EquippedEffectsCapability.ARMOR) {
            var piece = worn.get(slot);
            if (piece == null || !piece.fullSet().equals(Optional.of(set))) return false;
        }
        return true;
    }

    private void apply(Player player, PotionEffectType type, Claim claim, Grant grant) {
        List<PotionEffect> before = chain(player.getPotionEffect(type));
        PotionEffect ours = new PotionEffect(type, PotionEffect.INFINITE_DURATION, grant.amplifier(),
            grant.ambient(), grant.particles(), grant.icon());
        mutate(() -> player.addPotionEffect(ours));
        List<PotionEffect> after = new ArrayList<>(chain(player.getPotionEffect(type)));
        // Refused by another plugin, or held off by another source's stronger infinite effect.
        if (!claimed(after, grant.amplifier())) return;
        after.removeLast();
        // Whatever the chain lost in that merge is another source's effect, discarded because of ours.
        int now = tick.getAsInt();
        for (PotionEffect previous : before) {
            int kept = indexOfSame(after, previous);
            if (kept >= 0) after.remove(kept);
            else remember(claim, previous, now);
        }
        claim.applied = grant;
    }

    private void release(Player player, PotionEffectType type, Claim claim, boolean restore) {
        List<PotionEffect> current = chain(player.getPotionEffect(type));
        List<PotionEffect> others = new ArrayList<>(current);
        if (claimed(others, claim.applied.amplifier())) others.removeLast();
        if (restore) {
            int now = tick.getAsInt();
            for (Remembered remembered : claim.others) remaining(remembered, now).ifPresent(others::add);
        }
        List<PotionEffect> target = envelope(others);
        Grant released = claim.applied;
        List<Remembered> remembered = List.copyOf(claim.others);
        claim.applied = null;
        claim.others.clear();
        if (sameChain(target, current)) return;
        boolean[] refused = new boolean[1];
        mutate(() -> {
            player.removePotionEffect(type);
            if (player.hasPotionEffect(type)) refused[0] = true;
            else if (!target.isEmpty()) player.addPotionEffect(link(target));
        });
        if (!refused[0]) return;
        // Keep the claim, its memory and its marker: the next sync retries and the next join cleans up.
        claim.applied = released;
        claim.others.addAll(remembered);
        failure.accept(new IllegalStateException("Removal of an Item effect was refused: "
            + type.getKey() + " on " + player.getUniqueId()));
    }

    private void remember(Claim claim, PotionEffect effect, int now) {
        claim.others.add(new Remembered(plain(effect), now));
        claim.others.removeIf(entry -> remaining(entry, now).isEmpty());
        if (claim.others.size() > MAX_REMEMBERED) claim.others.remove(claim.others.stream()
            .min(Comparator.comparingLong(entry -> remaining(entry, now).map(ItemEquippedEffects::length).orElse(0L)))
            .orElseThrow());
    }

    /** Drops settled claims, then mirrors what remains into the persistent marker. */
    private void settle(Player player, Map<String, Claim> claims) {
        claims.values().removeIf(claim -> claim.applied == null);
        if (claims.isEmpty()) players.remove(player.getUniqueId());
        else players.put(player.getUniqueId(), claims);
        PersistentDataContainer data = player.getPersistentDataContainer();
        List<String> entries = new ArrayList<>();
        claims.forEach((key, claim) -> entries.add(key + "=" + claim.applied.amplifier()));
        if (entries.isEmpty()) data.remove(MARKER);
        else data.set(MARKER, PersistentDataType.STRING, String.join(",", entries));
    }

    /** A crash saved a claim without its release: strip each still-recognisable one, keep the rest. */
    private void clearStale(Player player) {
        PersistentDataContainer data = player.getPersistentDataContainer();
        String marker = data.get(MARKER, PersistentDataType.STRING);
        if (marker == null) return;
        data.remove(MARKER);
        for (String entry : marker.split(",")) {
            int split = entry.lastIndexOf('=');
            if (split < 1) continue;
            PotionEffectType type = type(entry.substring(0, split));
            int amplifier;
            try { amplifier = Integer.parseInt(entry.substring(split + 1)); }
            catch (NumberFormatException malformed) { continue; }
            if (type == null) continue;
            List<PotionEffect> others = new ArrayList<>(chain(player.getPotionEffect(type)));
            if (!claimed(others, amplifier)) continue;
            others.removeLast();
            List<PotionEffect> target = envelope(others);
            mutate(() -> {
                player.removePotionEffect(type);
                if (!target.isEmpty() && !player.hasPotionEffect(type)) player.addPotionEffect(link(target));
            });
        }
    }

    /**
     * The one chain showing, at every future tick, the strongest of these effects still running:
     * amplifiers strictly falling and durations strictly rising, as vanilla keeps its hidden effects.
     * An effect a stronger one outlasts would never show, so it is dropped.
     */
    static List<PotionEffect> envelope(List<PotionEffect> effects) {
        List<PotionEffect> sorted = new ArrayList<>(effects);
        sorted.sort((left, right) -> left.getAmplifier() != right.getAmplifier()
            ? Integer.compare(right.getAmplifier(), left.getAmplifier())
            : Long.compare(length(right), length(left)));
        List<PotionEffect> result = new ArrayList<>();
        long longest = Long.MIN_VALUE;
        for (PotionEffect effect : sorted) {
            if (length(effect) <= longest) continue;
            result.add(plain(effect));
            longest = length(effect);
        }
        return result;
    }

    /** Only the last entry of a chain can be infinite, since each hidden entry outlasts its parent. */
    private static boolean claimed(List<PotionEffect> chain, int amplifier) {
        return !chain.isEmpty() && chain.getLast().isInfinite() && chain.getLast().getAmplifier() == amplifier;
    }

    private static List<PotionEffect> chain(PotionEffect top) {
        List<PotionEffect> chain = new ArrayList<>();
        for (PotionEffect effect = top; effect != null && chain.size() < MAX_CHAIN; effect = effect.getHiddenPotionEffect())
            chain.add(effect);
        return chain;
    }

    private static PotionEffect link(List<PotionEffect> chain) {
        PotionEffect hidden = null;
        for (int index = chain.size() - 1; index >= 0; index--) {
            PotionEffect effect = chain.get(index);
            hidden = new PotionEffect(effect.getType(), effect.getDuration(), effect.getAmplifier(),
                effect.isAmbient(), effect.hasParticles(), effect.hasIcon(), hidden);
        }
        return hidden;
    }

    private static Optional<PotionEffect> remaining(Remembered remembered, int now) {
        PotionEffect effect = remembered.effect();
        if (effect.isInfinite()) return Optional.of(effect);
        long left = (long) effect.getDuration() - (now - remembered.seenAt());
        return left <= 0 ? Optional.empty() : Optional.of(new PotionEffect(effect.getType(), (int) left,
            effect.getAmplifier(), effect.isAmbient(), effect.hasParticles(), effect.hasIcon()));
    }

    private static PotionEffect plain(PotionEffect effect) {
        return new PotionEffect(effect.getType(), effect.getDuration(), effect.getAmplifier(),
            effect.isAmbient(), effect.hasParticles(), effect.hasIcon());
    }

    private static long length(PotionEffect effect) {
        return effect.isInfinite() ? Long.MAX_VALUE : effect.getDuration();
    }

    private static boolean same(PotionEffect left, PotionEffect right) {
        return left.getType().equals(right.getType()) && left.getAmplifier() == right.getAmplifier()
            && left.getDuration() == right.getDuration() && left.isAmbient() == right.isAmbient()
            && left.hasParticles() == right.hasParticles() && left.hasIcon() == right.hasIcon();
    }

    private static int indexOfSame(List<PotionEffect> effects, PotionEffect wanted) {
        for (int index = 0; index < effects.size(); index++) if (same(effects.get(index), wanted)) return index;
        return -1;
    }

    private static boolean sameChain(List<PotionEffect> left, List<PotionEffect> right) {
        if (left.size() != right.size()) return false;
        for (int index = 0; index < left.size(); index++) if (!same(left.get(index), right.get(index))) return false;
        return true;
    }

    private static PotionEffectType type(String key) {
        NamespacedKey parsed = NamespacedKey.fromString(key);
        return parsed == null ? null : Registry.MOB_EFFECT.get(parsed);
    }

    private static org.bukkit.inventory.EquipmentSlot bukkit(ContentPlan.EquipmentSlot slot) {
        return switch (slot) {
            case MAIN_HAND -> org.bukkit.inventory.EquipmentSlot.HAND;
            case OFF_HAND -> org.bukkit.inventory.EquipmentSlot.OFF_HAND;
            case HEAD -> org.bukkit.inventory.EquipmentSlot.HEAD;
            case CHEST -> org.bukkit.inventory.EquipmentSlot.CHEST;
            case LEGS -> org.bukkit.inventory.EquipmentSlot.LEGS;
            case FEET -> org.bukkit.inventory.EquipmentSlot.FEET;
            default -> throw new IllegalArgumentException("Not an equipped effect slot: " + slot);
        };
    }

    /** Our own changes fire the same Paper event; they must not be remembered as another source's. */
    private void mutate(Runnable change) {
        boolean outer = mutating;
        mutating = true;
        try { change.run(); }
        finally { mutating = outer; }
    }

    private void guard(Runnable work) {
        try { work.run(); }
        catch (RuntimeException error) {
            try { failure.accept(error); }
            catch (RuntimeException ignored) { /* Diagnostics cannot stop the equipment lifecycle. */ }
        }
    }
}
