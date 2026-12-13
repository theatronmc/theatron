package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.content.ItemInteractionContract;
import com.apeyron.theatron.api.content.ItemChargeContract;
import com.apeyron.theatron.api.content.ItemExperienceContract;
import com.apeyron.theatron.api.content.ItemEventsContract;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import org.bukkit.Bukkit;
import org.bukkit.entity.Player;
import org.bukkit.inventory.ItemStack;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.function.BooleanSupplier;
import java.util.function.IntSupplier;

/** Bounded, transient admission state. Owned by the Content observation lifecycle, never a scheduler. */
final class ItemInteractionAdmission {
    private static final int MAX_SOURCES = 1024;
    private static final int MAX_COOLDOWNS = 4096;
    private static final int SOURCE_LIFETIME_TICKS = 40;
    private static final int MAX_INSTANCE_OWNERS = 4096;
    // Live-conflict window only: bounds memory and lets a genuinely retired/idle instance stop
    // blocking a later legitimate holder. It is not proof against NBT cloning, only a best-effort
    // refusal of two physically live copies observed in the same short window.
    private static final int INSTANCE_OWNER_LIFETIME_TICKS = 200;
    private static final org.bukkit.NamespacedKey INSTANCE_KEY =
        org.bukkit.NamespacedKey.fromString("theatron:item_instance");
    private static final org.bukkit.NamespacedKey CHARGE_KEY =
        org.bukkit.NamespacedKey.fromString("theatron:item_charges");
    private final ActiveContentRuntime content;
    private final IntSupplier tick;
    private final Map<UUID, Source> sources = new HashMap<>();
    private final Map<CooldownKey, Cooldown> cooldowns = new HashMap<>();
    private final Map<String, InstanceOwner> instanceOwners = new HashMap<>();

    ItemInteractionAdmission(ActiveContentRuntime content, IntSupplier tick) {
        this.content = content; this.tick = tick;
    }

    Optional<UUID> capture(Player player, RuntimeResourceReference item, ItemStack stack,
                           org.bukkit.inventory.EquipmentSlot hand, boolean blockTarget, BooleanSupplier currentOwner) {
        prune();
        if (sources.size() >= MAX_SOURCES) return Optional.empty();
        UUID id = UUID.randomUUID();
        sources.put(id, new Source(player.getUniqueId(), item, ItemEventsContract.Kind.INTERACT,
            Optional.of(new PhysicalStack(hand == org.bukkit.inventory.EquipmentSlot.OFF_HAND
                ? 40 : player.getInventory().getHeldItemSlot(), stack.clone())),
            content.generation(), currentOwner, tick.getAsInt(), new HashSet<>(), blockTarget));
        return Optional.of(id);
    }

    ItemEventsContract.Occurrence capture(ItemEventsContract.Occurrence occurrence, BooleanSupplier currentOwner) {
        prune();
        if (occurrence.kind() == ItemEventsContract.Kind.INTERACT)
            throw new IllegalArgumentException("Interactions require physical stack capture");
        if (sources.size() >= MAX_SOURCES) return occurrence;
        UUID id = UUID.randomUUID();
        sources.put(id, new Source(occurrence.playerId(), occurrence.item().item(), occurrence.kind(), Optional.empty(),
            content.generation(), currentOwner, tick.getAsInt(), new HashSet<>(), false));
        return new ItemEventsContract.Occurrence(occurrence.kind(), occurrence.playerId(), occurrence.item(),
            occurrence.slot(), occurrence.button(), occurrence.target(), occurrence.actionLocation(), Optional.of(id),
            occurrence.damage(), occurrence.causation());
    }

    EffectOperation<ItemInteractionContract.Result> submit(ItemInteractionContract.Request request) {
        var result = admit(request);
        return new EffectOperation<>(UUID.randomUUID(), CompletableFuture.completedFuture(result));
    }

    private ItemInteractionContract.Result admit(ItemInteractionContract.Request request) {
        prune();
        var source = sources.get(request.sourceId());
        if (source == null || !source.player.equals(request.playerId()) || !source.item.equals(request.item())
            || source.generation != content.generation() || !source.currentOwner.getAsBoolean())
            return ItemInteractionContract.Result.STALE_SOURCE;
        var definition = source.generation.plan().items().get(request.item().key());
        var binding = definition == null ? null : definition.interactionBindings().stream()
            .filter(value -> value.id().equals(request.bindingId())).findFirst().orElse(null);
        if (binding == null) return ItemInteractionContract.Result.MISSING_BINDING;
        var route = source.generation.plan().interactionPrograms().stream()
            .filter(value -> value.itemKey().equals(request.item().key()) && value.bindingId().equals(request.bindingId()))
            .findFirst().orElse(null);
        if (route == null || route.kind() != source.kind) return ItemInteractionContract.Result.MISSING_BINDING;
        if (source.committed.contains(binding.id())) return ItemInteractionContract.Result.REPLAY;
        Player player = Bukkit.getPlayer(request.playerId());
        if (player == null || !player.isOnline() || player.isDead())
            return ItemInteractionContract.Result.STALE_SOURCE;
        if (binding.permission().filter(permission -> !player.hasPermission(permission)).isPresent())
            return ItemInteractionContract.Result.PERMISSION;
        // Permission providers may reenter module lifecycle or gameplay. Revalidate after that call.
        if (source.generation != content.generation() || !source.currentOwner.getAsBoolean()
            || !player.isOnline() || player.isDead())
            return ItemInteractionContract.Result.STALE_SOURCE;
        if (source.committed.contains(binding.id())) return ItemInteractionContract.Result.REPLAY;
        ItemStack held = null;
        if (source.physical.isPresent()) {
            var physical = source.physical.get();
            if (physical.slot != 40 && player.getInventory().getHeldItemSlot() != physical.slot)
                return ItemInteractionContract.Result.STALE_SOURCE;
            held = player.getInventory().getItem(physical.slot);
            if (!physical.stack.equals(held)) return ItemInteractionContract.Result.STALE_SOURCE;
        } else if (binding.consumeOne()) return ItemInteractionContract.Result.INCOMPATIBLE;
        if (binding.consumeOne() && (definition.capability(ContentPlan.BackpackCapability.class).isPresent()
            || definition.capability(ContentFurnitureProfile.class).isPresent()))
            return ItemInteractionContract.Result.INCOMPATIBLE;
        var repair = definition.capabilities().stream()
            .filter(ContentPlan.RepairActionCapability.class::isInstance)
            .map(ContentPlan.RepairActionCapability.class::cast)
            .filter(value -> value.bindingId().equals(binding.id())).findFirst().orElse(null);
        int materialSlot = -1;
        if (repair != null) {
            if (held == null || !(held.getItemMeta() instanceof org.bukkit.inventory.meta.Damageable damageable)
                || damageable.getDamage() <= 0)
                return ItemInteractionContract.Result.INCOMPATIBLE;
            materialSlot = source.physical.orElseThrow().slot == 40
                ? player.getInventory().getHeldItemSlot() : 40;
            ItemStack material = player.getInventory().getItem(materialSlot);
            if (material == null || material.getType().isAir() || material.getAmount() < 1
                || !repair.materialKey().equals(material.getType().getKey().toString()))
                return ItemInteractionContract.Result.INCOMPATIBLE;
        }
        // Instance identity only ever concerns the physical stack, so a non-physical occurrence
        // kind (no captured held item) has nothing to check here and is never refused by it.
        String instanceId = null;
        if (definition.hasInstanceState() && held != null) {
            instanceId = held.getItemMeta().getPersistentDataContainer().get(INSTANCE_KEY, org.bukkit.persistence.PersistentDataType.STRING);
            var owner = instanceId == null ? null : instanceOwners.get(instanceId);
            if (owner != null && !owner.player.equals(request.playerId())
                && tick.getAsInt() - owner.tick < INSTANCE_OWNER_LIFETIME_TICKS) {
                Player other = Bukkit.getPlayer(owner.player);
                // A different, still-online holder is a live conflict: refuse the newer physical
                // copy rather than let a cloned/duplicated stateful identity resolve as valid.
                if (other != null && other.isOnline()) return ItemInteractionContract.Result.INCOMPATIBLE;
            }
        }
        var key = new CooldownKey(request.playerId(), request.item(), binding.id());
        if (cooldowns.containsKey(key)) return ItemInteractionContract.Result.COOLDOWN;
        if (binding.cooldownTicks() > 0 && cooldowns.size() >= MAX_COOLDOWNS) return ItemInteractionContract.Result.LIMIT;

        // No callbacks between preflight and commitment. Completion becomes observable only afterwards.
        com.apeyron.theatron.extensions.sdk.runtime.EffectInvocation.requireActive();
        source.committed.add(binding.id());
        if (binding.cooldownTicks() > 0) cooldowns.put(key, new Cooldown(tick.getAsInt(), binding.cooldownTicks()));
        // A block-targeted interaction is mining, whose durability cost belongs to the native
        // BlockBreakEvent/damage path; charging it again here would double-charge the same swing.
        int toolDamage = source.blockTarget ? 0 : toolDamage(definition);
        if (held != null && toolDamage > 0) held.damage(toolDamage, player);
        if (repair != null) {
            ItemStack material = player.getInventory().getItem(materialSlot);
            ItemStack materialRemainder = material.getAmount() == 1
                ? new ItemStack(org.bukkit.Material.AIR) : material.clone();
            if (material.getAmount() > 1) materialRemainder.setAmount(material.getAmount() - 1);
            player.getInventory().setItem(materialSlot, materialRemainder);
            var meta = held.getItemMeta();
            if (meta instanceof org.bukkit.inventory.meta.Damageable damageable) {
                damageable.setDamage(Math.max(0, damageable.getDamage() - repair.restoreAmount()));
                held.setItemMeta(meta);
                player.getInventory().setItem(source.physical.orElseThrow().slot, held);
            }
        }
        if (binding.consumeOne()) {
            ItemStack remainder = held.getAmount() == 1 ? new ItemStack(org.bukkit.Material.AIR) : held.clone();
            if (held.getAmount() > 1) remainder.setAmount(held.getAmount() - 1);
            player.getInventory().setItem(source.physical.orElseThrow().slot, remainder);
        }
        if (instanceId != null && instanceOwners.size() < MAX_INSTANCE_OWNERS) {
            instanceOwners.put(instanceId, new InstanceOwner(request.playerId(), tick.getAsInt()));
        }
        return ItemInteractionContract.Result.ADMITTED;
    }

    EffectOperation<ItemChargeContract.Result> mutateCharge(ItemChargeContract.Request request) {
        var result = applyCharge(request);
        return new EffectOperation<>(UUID.randomUUID(), CompletableFuture.completedFuture(result));
    }

    /**
     * Reuses the exact same bounded source map and staleness authority as {@link #admit}: no
     * parallel handle/generation tracker for charges. STALE covers identity/generation/liveness
     * drift; DENIED covers a source whose owning context has since lapsed (e.g. a permission
     * provider or content replacement mid-flight) without the identity itself going stale;
     * INCOMPATIBLE covers an item with no theatron:charges capability or an unreadable charge
     * field; INSUFFICIENT covers a negative delta that would take charges below zero. The one charge
     * path: {@code item.spend-charges}, {@code item.restore-charges} and an explosive launch's own payment.
     */
    ItemChargeContract.Result applyCharge(ItemChargeContract.Request request) {
        var resolution = resolveHeld(request.playerId(), request.item(), request.sourceId());
        if (!(resolution instanceof Resolved resolved)) return switch (((Refused) resolution).refusal()) {
            case STALE -> ItemChargeContract.Result.STALE;
            case DENIED -> ItemChargeContract.Result.DENIED;
            case INCOMPATIBLE -> ItemChargeContract.Result.INCOMPATIBLE;
        };
        var charges = resolved.definition().capability(ContentPlan.ChargeCapability.class).orElse(null);
        if (charges == null) return ItemChargeContract.Result.INCOMPATIBLE;
        Player player = resolved.player();
        var physical = resolved.physical();
        ItemStack held = resolved.held();
        String instanceId = resolved.instanceId();
        var meta = held.getItemMeta();
        Integer current = meta.getPersistentDataContainer().get(CHARGE_KEY, org.bukkit.persistence.PersistentDataType.INTEGER);
        if (current == null) return ItemChargeContract.Result.INCOMPATIBLE;
        long next = (long) current + request.delta();
        if (next < 0) return ItemChargeContract.Result.INSUFFICIENT;

        // No callbacks between preflight and commitment, matching admit()'s own invariant.
        com.apeyron.theatron.extensions.sdk.runtime.EffectInvocation.requireActive();
        if (next == 0 && charges.exhaustion() == ContentPlan.ChargeExhaustion.CONSUME) {
            // Oraxen empties the whole stack on the last charge. Charged items are never stackable,
            // but consume exactly one unit regardless, as consumeOne does.
            ItemStack remainder = held.getAmount() == 1 ? new ItemStack(org.bukkit.Material.AIR) : held.clone();
            if (held.getAmount() > 1) remainder.setAmount(held.getAmount() - 1);
            player.getInventory().setItem(physical.slot, remainder);
            return ItemChargeContract.Result.APPLIED;
        }
        meta.getPersistentDataContainer().set(CHARGE_KEY, org.bukkit.persistence.PersistentDataType.INTEGER,
            (int) Math.min(next, charges.maximum()));
        held.setItemMeta(meta);
        player.getInventory().setItem(physical.slot, held);
        if (instanceId != null && instanceOwners.size() < MAX_INSTANCE_OWNERS) {
            instanceOwners.put(instanceId, new InstanceOwner(request.playerId(), tick.getAsInt()));
        }
        follow(request.sourceId(), physical.slot, player.getInventory().getItem(physical.slot));
        return ItemChargeContract.Result.APPLIED;
    }

    /**
     * The source now names the stack this change wrote, so a later step of the same program can change it
     * again (a refund after a spend); a change by anything else still leaves it stale. A consumed stack is
     * never followed: nothing is left to refund.
     */
    private void follow(UUID sourceId, int slot, ItemStack written) {
        sources.computeIfPresent(sourceId, (id, source) -> new Source(source.player, source.item, source.kind,
            Optional.of(new PhysicalStack(slot, written.clone())), source.generation, source.currentOwner, source.tick,
            source.committed, source.blockTarget));
    }

    /**
     * Whether the admitted source's stack is still held with at least {@code charges} charges, changing
     * nothing: what an ability asks before an act its program pays for afterwards. Zero asks only that
     * the source is current. APPLIED means the stack can pay.
     */
    ItemChargeContract.Result chargesAvailable(UUID playerId, RuntimeResourceReference item, UUID sourceId, int charges) {
        var resolution = resolveHeld(playerId, item, sourceId);
        if (!(resolution instanceof Resolved resolved)) return switch (((Refused) resolution).refusal()) {
            case STALE -> ItemChargeContract.Result.STALE;
            case DENIED -> ItemChargeContract.Result.DENIED;
            case INCOMPATIBLE -> ItemChargeContract.Result.INCOMPATIBLE;
        };
        if (charges == 0) return ItemChargeContract.Result.APPLIED;
        if (resolved.definition().capability(ContentPlan.ChargeCapability.class).isEmpty()) return ItemChargeContract.Result.INCOMPATIBLE;
        Integer current = resolved.held().getItemMeta().getPersistentDataContainer().get(CHARGE_KEY, org.bukkit.persistence.PersistentDataType.INTEGER);
        if (current == null) return ItemChargeContract.Result.INCOMPATIBLE;
        return current >= charges ? ItemChargeContract.Result.APPLIED : ItemChargeContract.Result.INSUFFICIENT;
    }

    EffectOperation<ItemExperienceContract.Bottled> bottleExperience(ItemExperienceContract.Request request) {
        return new EffectOperation<>(UUID.randomUUID(), CompletableFuture.completedFuture(applyBottling(request)));
    }

    /**
     * Experience and room are read immediately before the commit, on the server thread, with no
     * callback between; a refusal leaves experience, inventory and durability untouched. Oraxen drains
     * every level into one oversized stack and loses the partial level; this takes a fixed cost in
     * exact points and never yields more on average than it takes. Outcomes are the shared ability
     * vocabulary; the contract documents why each refusal maps where it does.
     */
    private ItemExperienceContract.Bottled applyBottling(ItemExperienceContract.Request request) {
        var resolution = resolveHeld(request.playerId(), request.item(), request.sourceId());
        if (!(resolution instanceof Resolved resolved)) return switch (((Refused) resolution).refusal()) {
            case STALE -> bottled(AbilityOutcome.STALE, "The admitted source is no longer current");
            case DENIED -> bottled(AbilityOutcome.DENIED, "The program no longer owns the admitted source");
            case INCOMPATIBLE -> bottled(AbilityOutcome.DENIED,
                "The source is not a physical stack this player may use: none was observed, or another live player holds the same instance");
        };
        Player player = resolved.player();
        // Every Bukkit meta implements Damageable; only a stack with durability can pay a durability cost.
        if (request.durability() > 0 && !(resolved.held().getItemMeta() instanceof org.bukkit.inventory.meta.Damageable damageable
            && (damageable.hasMaxDamage() || resolved.held().getType().getMaxDurability() > 0)))
            return bottled(AbilityOutcome.DENIED, "The stack has no durability to pay the durability cost");
        long available = ExperiencePoints.total(player);
        if (available < request.experience())
            return bottled(AbilityOutcome.INSUFFICIENT_RESOURCE,
                "Not enough experience: " + available + " of " + request.experience() + " points");
        var bottle = new ItemStack(org.bukkit.Material.EXPERIENCE_BOTTLE);
        int room = 0;
        for (ItemStack stack : player.getInventory().getStorageContents()) {
            if (stack == null || stack.getType().isAir()) room += bottle.getMaxStackSize();
            else if (stack.isSimilar(bottle)) room += Math.max(0, stack.getMaxStackSize() - stack.getAmount());
        }
        if (room < request.bottles())
            return bottled(AbilityOutcome.NO_ELIGIBLE_TARGET,
                "No room for " + request.bottles() + " bottles: " + room + " fit");

        com.apeyron.theatron.extensions.sdk.runtime.EffectInvocation.requireActive();
        ExperiencePoints.set(player, available - request.experience());
        player.setTotalExperience(Math.max(0, player.getTotalExperience() - request.experience()));
        bottle.setAmount(request.bottles());
        player.getInventory().addItem(bottle);
        if (request.durability() > 0) resolved.held().damage(request.durability(), player);
        recordOwner(resolved.instanceId(), request.playerId());
        return bottled(AbilityOutcome.APPLIED, "Bottled " + request.bottles() + " for " + request.experience() + " points");
    }

    private static ItemExperienceContract.Bottled bottled(AbilityOutcome outcome, String detail) {
        return new ItemExperienceContract.Bottled(outcome, detail);
    }

    /**
     * The admitted source's physical stack, still in the slot it was observed in. Shared by every
     * delayed Item mutation so none can bypass the staleness or live-clone checks by using another
     * contract than {@link #submit}.
     */
    private Resolution resolveHeld(UUID playerId, RuntimeResourceReference item, UUID sourceId) {
        prune();
        var source = sources.get(sourceId);
        if (source == null || !source.player.equals(playerId) || !source.item.equals(item)
            || source.generation != content.generation())
            return new Refused(Refusal.STALE);
        if (!source.currentOwner.getAsBoolean()) return new Refused(Refusal.DENIED);
        Player player = Bukkit.getPlayer(playerId);
        if (player == null || !player.isOnline() || player.isDead()) return new Refused(Refusal.STALE);
        var definition = source.generation.plan().items().get(item.key());
        if (definition == null || source.physical.isEmpty()) return new Refused(Refusal.INCOMPATIBLE);
        var physical = source.physical.get();
        if (physical.slot != 40 && player.getInventory().getHeldItemSlot() != physical.slot)
            return new Refused(Refusal.STALE);
        ItemStack held = player.getInventory().getItem(physical.slot);
        if (!physical.stack.equals(held)) return new Refused(Refusal.STALE);
        String instanceId = null;
        if (definition.hasInstanceState()) {
            instanceId = held.getItemMeta().getPersistentDataContainer().get(INSTANCE_KEY, org.bukkit.persistence.PersistentDataType.STRING);
            var owner = instanceId == null ? null : instanceOwners.get(instanceId);
            if (owner != null && !owner.player.equals(playerId)
                && tick.getAsInt() - owner.tick < INSTANCE_OWNER_LIFETIME_TICKS) {
                Player other = Bukkit.getPlayer(owner.player);
                if (other != null && other.isOnline()) return new Refused(Refusal.INCOMPATIBLE);
            }
        }
        return new Resolved(player, definition, physical, held, instanceId);
    }

    /**
     * The slot the admitted source's stack still occupies (40 for the off hand), or why it does not. For
     * Content state held to a physical hand rather than written to it: charged thrusts.
     */
    HeldSlot heldSlot(UUID playerId, RuntimeResourceReference item, UUID sourceId) {
        var resolution = resolveHeld(playerId, item, sourceId);
        return resolution instanceof Resolved resolved ? new HeldSlot(resolved.physical().slot(), Optional.empty())
            : new HeldSlot(-1, Optional.of(((Refused) resolution).refusal()));
    }

    private void recordOwner(String instanceId, UUID playerId) {
        if (instanceId != null && instanceOwners.size() < MAX_INSTANCE_OWNERS)
            instanceOwners.put(instanceId, new InstanceOwner(playerId, tick.getAsInt()));
    }

    private static int toolDamage(ContentPlan.ItemDefinition definition) {
        return definition.components().stream()
            .filter(ContentPlan.ToolComponent.class::isInstance)
            .map(ContentPlan.ToolComponent.class::cast)
            .mapToInt(ContentPlan.ToolComponent::damagePerBlock)
            .findFirst().orElse(0);
    }

    private void prune() {
        int now = tick.getAsInt();
        sources.values().removeIf(source -> now - source.tick < 0 || now - source.tick > SOURCE_LIFETIME_TICKS);
        cooldowns.values().removeIf(cooldown -> now - cooldown.tick >= cooldown.duration);
        instanceOwners.values().removeIf(owner -> now - owner.tick < 0 || now - owner.tick > INSTANCE_OWNER_LIFETIME_TICKS);
    }

    java.util.List<ItemCooldownFeedback.Cooldown> cooldownSnapshot() {
        int now = tick.getAsInt();
        return cooldowns.entrySet().stream().map(entry -> new ItemCooldownFeedback.Cooldown(entry.getKey().player,
            ItemCooldownFeedback.identity(entry.getKey().item.key(), entry.getKey().binding), ItemCooldownFeedback.label(entry.getKey().binding),
            Math.max(0, entry.getValue().duration - (now - entry.getValue().tick)) * 50L)).toList();
    }

    void retirePlayer(UUID playerId) {
        sources.values().removeIf(source -> source.player.equals(playerId));
        cooldowns.keySet().removeIf(key -> key.player.equals(playerId));
        instanceOwners.values().removeIf(owner -> owner.player.equals(playerId));
    }
    void reset() { sources.clear(); cooldowns.clear(); instanceOwners.clear(); }

    private record PhysicalStack(int slot, ItemStack stack) {}
    enum Refusal { STALE, DENIED, INCOMPATIBLE }
    /** A slot, or the refusal that left none. */
    record HeldSlot(int slot, Optional<Refusal> refusal) {}
    private sealed interface Resolution permits Resolved, Refused {}
    private record Resolved(Player player, ContentPlan.ItemDefinition definition, PhysicalStack physical, ItemStack held,
                            String instanceId) implements Resolution {}
    private record Refused(Refusal refusal) implements Resolution {}
    private record Source(UUID player, RuntimeResourceReference item, ItemEventsContract.Kind kind, Optional<PhysicalStack> physical,
                          ActiveContentRuntime.Generation generation, BooleanSupplier currentOwner, int tick, Set<String> committed,
                          boolean blockTarget) {}
    private record CooldownKey(UUID player, RuntimeResourceReference item, String binding) {}
    private record Cooldown(int tick, int duration) {}
    private record InstanceOwner(UUID player, int tick) {}
}
