package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityCausation;
import com.apeyron.theatron.api.world.BlockPosition;
import org.bukkit.Bukkit;
import org.bukkit.GameMode;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.NamespacedKey;
import org.bukkit.World;
import org.bukkit.attribute.Attribute;
import org.bukkit.attribute.AttributeInstance;
import org.bukkit.attribute.AttributeModifier;
import org.bukkit.block.Block;
import org.bukkit.block.BlockState;
import org.bukkit.enchantments.Enchantment;
import org.bukkit.entity.Item;
import org.bukkit.entity.Player;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockDamageEvent;
import org.bukkit.event.block.BlockDropItemEvent;
import org.bukkit.event.player.PlayerItemDamageEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.IdentityHashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;
import java.util.function.Predicate;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * Breaking placed custom blocks. Server thread only. Paper's own {@code BlockBreakEvent} decides: Content cancels at LOWEST
 * and HIGHEST only what it cannot account for ({@link ContentBlockRuntime#breakCheck}, a bedrock operation's break, an
 * explosion terrain break of a blast-resistant instance) and turns the backing's own drops off at HIGHEST. MONITOR only
 * observes: a break it prepared is accepted and completes on a later tick, once the world has settled. Paper's per-block wear
 * is the rule's charge point; a block that really broke always drops, and drops are sampled once, at HIGHEST, never
 * journalled. The dig is timed by a transient {@code block_break_speed} modifier. See "Custom block breaking" in
 * {@code specs/items/contracts.md}.
 */
final class ContentBlockBreaks {
    static final NamespacedKey DIG_SPEED = new NamespacedKey("theatron", "custom_block_dig");
    /** Fortune's bonus per level; a scaled amount's half-unit tie rounds up. */
    static final double FORTUNE_LEVEL_BONUS = 0.5;

    private final ContentBlockRuntime blocks;
    private final ActiveContentRuntime content;
    private final MainThread main;
    private final Logger logger;
    private final Map<UUID, Dig> digs = new HashMap<>();
    private final Map<BlockPosition, Accepted> accepted = new HashMap<>();
    private final ContentBlockBudget budget;
    private final java.util.ArrayDeque<Accepted> completing = new java.util.ArrayDeque<>();
    private final ContentBlockBudget.Lane lane = new ContentBlockBudget.Lane(ContentBlockBudget.Kind.BREAKS) {
        @Override boolean ready(long window) {
            prune();
            return !completing.isEmpty() && completing.peek().window < window;
        }

        @Override boolean pending() {
            prune();
            return !completing.isEmpty();
        }

        @Override int run(long window) {
            Accepted next = completing.poll();
            return next != null && complete(next) ? 1 : 0;
        }
    };
    /** Per player, accepted breaks whose rule replaces Paper's wear; the next wear of their tool is the rule's charge. */
    private final Map<UUID, List<Accepted>> nativeWear = new HashMap<>();
    /** Breaks prepared at HIGHEST; Bukkit events keep identity equality. */
    private final Map<BlockBreakEvent, Prepared> prepared = new java.util.WeakHashMap<>();
    private Predicate<AbilityCausation> explosionTerrain = frame -> false;
    private Registration pulse;
    /** Content's own charge is under way: its wear event is the rule's, never cancelled. */
    private boolean charging;
    private DropSampling sampling = DropSampling.random();

    private record Dig(BlockPosition position, UUID instanceId, ActiveContentRuntime.Generation generation, int slot, ItemStack tool) {}

    /** Decided at HIGHEST: drops on then, the rule's damage (-1: Paper's wear stands) and the one sample a later cancel discards. */
    private record Prepared(boolean dropsOn, int toolDamage, List<ItemStack> drops, boolean explosion) {}

    /** An accepted break awaiting completion; {@code toolDamage} is -1 when no rule applies and Paper's wear stands. */
    private static final class Accepted {
        final UUID playerId;
        final ContentBlockInstance instance;
        final ContentBlockProfile profile;
        final ActiveContentRuntime.Generation generation;
        final List<ItemStack> drops;
        final int toolDamage;
        final int slot;
        final ItemStack tool;
        final BlockState state;
        final boolean dropsOn;
        final boolean explosion;
        boolean charged;
        long window;

        Accepted(UUID playerId, ContentBlockInstance instance, ContentBlockProfile profile, ActiveContentRuntime.Generation generation,
                 List<ItemStack> drops, int toolDamage, int slot, ItemStack tool, BlockState state, boolean dropsOn, boolean explosion) {
            this.playerId = playerId; this.instance = instance; this.profile = profile; this.generation = generation;
            this.drops = drops; this.toolDamage = toolDamage;
            this.slot = slot; this.tool = tool; this.state = state; this.dropsOn = dropsOn; this.explosion = explosion;
            // Nothing to charge is a paid charge: an empty hand, or a stack Paper's item damage cannot wear.
            this.charged = toolDamage <= 0 || !wearable(tool);
        }
    }

    /** Paper's own offset for a block's drops: the item's half height below a point jittered around the cell's centre. */
    private static final double ITEM_HALF_HEIGHT = 0.125;

    /** Chance draws in [0, 1) and uniform amounts in [min, max]; tests script them. */
    interface DropSampling {
        double chance();

        int amount(int min, int max);

        static DropSampling random() {
            return new DropSampling() {
                @Override public double chance() { return ThreadLocalRandom.current().nextDouble(); }
                @Override public int amount(int min, int max) { return min == max ? min : ThreadLocalRandom.current().nextInt(min, max + 1); }
            };
        }
    }

    ContentBlockBreaks(ContentBlockRuntime blocks, ActiveContentRuntime content, MainThread main, Logger logger) {
        this.blocks = Objects.requireNonNull(blocks, "blocks");
        this.content = Objects.requireNonNull(content, "content");
        this.main = Objects.requireNonNull(main, "main thread");
        this.logger = Objects.requireNonNull(logger, "logger");
        this.budget = blocks.budget();
        budget.add(lane);
    }

    private void prune() {
        while (!completing.isEmpty() && accepted.get(completing.peek().instance.position()) != completing.peek()) completing.poll();
    }

    void recognizeExplosionTerrain(Predicate<AbilityCausation> frames) {
        this.explosionTerrain = Objects.requireNonNull(frames, "frames");
    }

    void useSampling(DropSampling sampling) {
        this.sampling = Objects.requireNonNull(sampling, "sampling");
    }

    boolean deniesBreak(BlockBreakEvent event) {
        return denies(blocks.breakCheck(event.getBlock()), event.getPlayer());
    }

    /** HIGHEST: cancels a break Content cannot account for, or whose sample cannot be taken; any other break of a breakable instance
     * has its rule selected, its drops sampled and its backing's drops and experience turned off. Later drop changes are not seen. */
    void decide(BlockBreakEvent event) {
        var check = blocks.breakCheck(event.getBlock());
        if (denies(check, event.getPlayer())) {
            event.setCancelled(true);
            return;
        }
        if (check.kind() != ContentBlockRuntime.BreakCheck.Kind.BREAKABLE) return;
        Prepared ready;
        try {
            ready = prepare(check, event.getPlayer(), event.isDropItems());
        } catch (RuntimeException failure) {
            logger.log(Level.WARNING, "A custom block break could not prepare its drops; the break is refused", failure);
            event.setCancelled(true);
            return;
        }
        prepared.put(event, ready);
        event.setDropItems(false);
        event.setExpToDrop(0);
    }

    /** The rule for the tool in hand and the break's one sample: none when the break's drops are off; an explosion takes the fallback. */
    private Prepared prepare(ContentBlockRuntime.BreakCheck check, Player player, boolean dropsOn) {
        boolean creative = player.getGameMode() == GameMode.CREATIVE;
        boolean explosion = explosionCause();
        ItemStack held = player.getInventory().getItemInMainHand();
        var selection = explosion ? java.util.Optional.<ContentBlockProfile.Selection>empty()
            : check.profile().breaking().select(ContentToolIdentityResolver.resolve(content, held));
        // A bare hand has no enchantments (and MockBukkit's air has no meta to ask).
        boolean bare = held.getType().isAir();
        boolean silkTouch = !bare && held.getEnchantmentLevel(Enchantment.SILK_TOUCH) > 0;
        int fortune = bare ? 0 : held.getEnchantmentLevel(Enchantment.FORTUNE);
        List<ItemStack> drops = !dropsOn ? List.of()
            : explosion ? check.profile().breaking().fallback().map(outcome -> sample(outcome, check.instance(), false, 0)).orElse(List.of())
            : creative ? List.of()
            : selection.map(chosen -> sample(chosen.outcome(), check.instance(), silkTouch, fortune)).orElse(List.of());
        int toolDamage = creative || selection.isEmpty() ? -1 : selection.get().outcome().toolDamage();
        return new Prepared(dropsOn, toolDamage, drops, explosion);
    }

    private boolean denies(ContentBlockRuntime.BreakCheck check, Player player) {
        return check.kind() == ContentBlockRuntime.BreakCheck.Kind.DENIED
            || check.kind() == ContentBlockRuntime.BreakCheck.Kind.BREAKABLE && (unsupportedCause(check.profile()) || spectating(player));
    }

    private static boolean spectating(Player player) {
        return player.getGameMode() == GameMode.SPECTATOR;
    }

    /** MONITOR, observe only: an uncancelled break Content prepared is accepted; anything else that stood is left as it is. */
    void accept(BlockBreakEvent event) {
        Prepared ready = prepared.remove(event);
        Player player = event.getPlayer();
        Block block = event.getBlock();
        Dig dig = digs.get(player.getUniqueId());
        if (dig != null && dig.position().equals(ContentBlockRuntime.position(block))) endDig(player.getUniqueId());
        if (event.isCancelled()) return;
        var check = blocks.breakCheck(block);
        if (check.kind() == ContentBlockRuntime.BreakCheck.Kind.NONE) return;
        // A conflicted or retired instance's cell breaks as its native block (Paper's drops, wear and experience); once the
        // cell changed, the next tick closes its records.
        if (check.kind() == ContentBlockRuntime.BreakCheck.Kind.CONFLICTED || check.kind() == ContentBlockRuntime.BreakCheck.Kind.RETIRED) {
            blocks.reconciliation().acted(block, block.getBlockData());
            return;
        }
        if (denies(check, player) || ready == null) {
            // A nested break of the instance accepted in between (a door's other half, from a plugin at MONITOR) reopened nothing.
            if (ready != null && removingByAcceptedBreak(block)) return;
            // Refused (or never prepared) at HIGHEST, reopened after Content: never fought here. A furniture cell is furniture's.
            blocks.reopened("a break", List.of(block));
            return;
        }
        BlockState state = block.getState();
        if (!blocks.beginRemoval(check.instance())) {
            blocks.reconciliation().reopened("a break the journal could not record", List.of(check.instance().position()));
            return;
        }
        ItemStack tool = player.getInventory().getItemInMainHand().clone();
        var pending = new Accepted(player.getUniqueId(), check.instance(), check.profile(), content.generation(), ready.drops(),
            ready.toolDamage(), player.getInventory().getHeldItemSlot(), tool, state, ready.dropsOn(), ready.explosion());
        if (ready.toolDamage() >= 0) nativeWear.computeIfAbsent(player.getUniqueId(), ignored -> new ArrayList<>()).add(pending);
        accepted.put(check.instance().position(), pending);
        pending.window = budget.window();
        completing.add(pending);
        budget.wake();
    }

    private boolean removingByAcceptedBreak(Block block) {
        return blocks.at(ContentBlockRuntime.position(block))
            .filter(record -> record.status() == ContentBlockInstance.Status.REMOVING)
            .filter(record -> accepted.values().stream().anyMatch(other -> other.instance.instanceId().equals(record.instanceId())))
            .isPresent();
    }

    /** A later tick: a changed cell is broken once, an unchanged one keeps its instance. The removal is queued before anything
     * drops, so no drop listener finds a removing record over air. False when the break had already completed. */
    private boolean complete(Accepted pending) {
        BlockPosition position = pending.instance.position();
        if (accepted.get(position) != pending) return false;
        accepted.remove(position);
        forgetWear(pending);
        World world = Bukkit.getWorld(position.worldId());
        if (world == null || !world.isChunkLoaded(position.x() >> 4, position.z() >> 4)) {
            blocks.abandonRemoval(pending.instance);
            logger.warning("A custom block break at " + position + " could not be confirmed before its chunk unloaded; the removal"
                + " stays recorded as interrupted, and nothing was dropped or charged");
            return true;
        }
        Block block = world.getBlockAt(position.x(), position.y(), position.z());
        if (ContentBlockShapes.holds(pending.profile, pending.instance.fingerprint(), block.getBlockData())) {
            blocks.releaseRemoval(pending.instance);
            return true;
        }
        blocks.commitRemoval(pending.instance);
        // The block really broke, so its drops always fall; only a charge the tool can no longer pay is skipped.
        if (!pending.charged && !charge(pending)) {
            logger.info("A custom block break at " + position + " dropped without charging its tool: the tool left the slot it"
                + " broke from (or its player left) before the charge it owed could be made");
        }
        drop(world, block, pending);
        blocks.events().broken(pending.instance, java.util.Optional.of(pending.playerId), pending.generation);
        return true;
    }

    /** Only the tool that broke the block pays, through Paper's item damage: the stack in the slot it broke from, whichever slot
     * is held now. False once its player left or that slot no longer holds it (moved, used up, replaced or rewritten). */
    private boolean charge(Accepted pending) {
        Player player = Bukkit.getPlayer(pending.playerId);
        if (player == null || !player.isOnline()) return false;
        // Paper charges nothing in Creative.
        if (player.getGameMode() == GameMode.CREATIVE) return true;
        if (!sameTool(player.getInventory().getItem(pending.slot), pending.tool)) return false;
        chargeNow(player, pending);
        return true;
    }

    /** The stack that broke the block, bar its damage, which wear changes; any other rewrite (spent charges) is another stack. */
    static boolean sameTool(ItemStack candidate, ItemStack tool) {
        if (candidate == null || candidate.getType().isAir()) return false;
        return candidate.isSimilar(tool) || undamaged(candidate).isSimilar(undamaged(tool));
    }

    private static ItemStack undamaged(ItemStack stack) {
        ItemStack copy = stack.clone();
        if (copy.getItemMeta() instanceof org.bukkit.inventory.meta.Damageable meta) {
            meta.setDamage(0);
            copy.setItemMeta(meta);
        }
        return copy;
    }

    /** Whether Paper's item damage can wear {@code stack}: not air, not unbreakable, and with durability. */
    static boolean wearable(ItemStack stack) {
        if (stack == null || stack.getType().isAir()) return false;
        // Every Bukkit meta implements Damageable; only a stack with durability can take damage.
        return stack.getItemMeta() instanceof org.bukkit.inventory.meta.Damageable damageable && !damageable.isUnbreakable()
            && (damageable.hasMaxDamage() || stack.getType().getMaxDurability() > 0);
    }

    private void chargeNow(Player player, Accepted pending) {
        pending.charged = true;
        charging = true;
        try {
            var inventory = player.getInventory();
            // Held: the hand's damage (with its break animation); elsewhere, the stack's, written back if Paper returns another.
            if (inventory.getHeldItemSlot() == pending.slot) {
                player.damageItemStack(EquipmentSlot.HAND, pending.toolDamage);
            } else {
                ItemStack stack = inventory.getItem(pending.slot);
                ItemStack damaged = player.damageItemStack(stack, pending.toolDamage);
                if (damaged != stack) inventory.setItem(pending.slot, damaged);
            }
        } catch (RuntimeException failure) {
            logger.log(Level.WARNING, "A custom block break could not charge its tool", failure);
        } finally {
            charging = false;
        }
    }

    /** Paper's order: the entities are made, the drop event raised, and only those still listed enter the world. None when a
     * plugin turned the break's drops off; without a breaker online they drop without an event. */
    private void drop(World world, Block block, Accepted pending) {
        if (!pending.dropsOn) return;
        // An explosion's terrain drops raise no drop event, as World's own blast drops (breakNaturally) raise none.
        if (pending.explosion) {
            dropWithoutBreaker(world, pending.instance.position(), pending.drops);
            return;
        }
        Set<Item> made = Collections.newSetFromMap(new IdentityHashMap<>());
        List<Item> items = new ArrayList<>();
        for (ItemStack stack : pending.drops) {
            Item item = unspawnedDrop(world, pending.instance.position(), stack);
            made.add(item);
            items.add(item);
        }
        Player player = Bukkit.getPlayer(pending.playerId);
        if (player != null && player.isOnline()) {
            ContentBlockDropEvent event = new ContentBlockDropEvent(block, pending.state, player, items, pending.tool);
            Bukkit.getPluginManager().callEvent(event);
            if (event.isCancelled()) return;
            items = List.copyOf(event.getItems());
        }
        // Only what this break made: an entity a listener put in the list is not this break's to add.
        for (Item item : items) if (made.remove(item)) world.addEntity(item);
    }

    /** Drops no player's break raised (a lost support, a force): no drop event, at Paper's drop offset. */
    void dropWithoutBreaker(World world, BlockPosition position, List<ItemStack> drops) {
        for (ItemStack stack : drops) world.addEntity(unspawnedDrop(world, position, stack));
    }

    private static Item unspawnedDrop(World world, BlockPosition position, ItemStack stack) {
        ThreadLocalRandom random = ThreadLocalRandom.current();
        Location at = new Location(world, position.x() + .5 + random.nextDouble(-.25, .25),
            position.y() + .5 + random.nextDouble(-.25, .25) - ITEM_HALF_HEIGHT, position.z() + .5 + random.nextDouble(-.25, .25));
        Item item = world.createEntity(at, Item.class);
        item.setItemStack(stack);
        item.setPickupDelay(10);
        return item;
    }

    /** LOWEST: Paper's wear of a tool whose accepted break a rule charges, raised once the world changed, is the rule's charge
     * point: cancelled, and the rule's damage charged now. Before the world changed it is only cancelled. */
    void suppressNativeWear(PlayerItemDamageEvent event) {
        if (charging) return;
        Player player = event.getPlayer();
        List<Accepted> armed = nativeWear.get(player.getUniqueId());
        if (armed == null) return;
        for (Iterator<Accepted> breaks = armed.iterator(); breaks.hasNext(); ) {
            Accepted pending = breaks.next();
            if (!event.getItem().isSimilar(pending.tool)) continue;
            breaks.remove();
            event.setCancelled(true);
            BlockPosition position = pending.instance.position();
            World world = Bukkit.getWorld(position.worldId());
            boolean broken = world != null && world.isChunkLoaded(position.x() >> 4, position.z() >> 4)
                && !ContentBlockShapes.holds(pending.profile, pending.instance.fingerprint(),
                    world.getBlockAt(position.x(), position.y(), position.z()).getBlockData());
            if (broken && !pending.charged && player.getInventory().getItemInMainHand().isSimilar(pending.tool)) chargeNow(player, pending);
            break;
        }
        if (armed.isEmpty()) nativeWear.remove(player.getUniqueId());
    }

    /** LOWEST and HIGHEST: the backing's own drops for a cell whose break Content accepted are never dropped. */
    void suppressNativeDrops(BlockDropItemEvent event) {
        if (event instanceof ContentBlockDropEvent) return;
        if (accepted.containsKey(ContentBlockRuntime.position(event.getBlock()))) event.setCancelled(true);
    }

    private void forgetWear(Accepted pending) {
        List<Accepted> armed = nativeWear.get(pending.playerId);
        if (armed == null) return;
        armed.remove(pending);
        if (armed.isEmpty()) nativeWear.remove(pending.playerId);
    }

    /** HIGHEST: the player started digging. A breakable instance's rule times the dig; anything else ends the last one. */
    void startDig(BlockDamageEvent event) {
        Player player = event.getPlayer();
        endDig(player.getUniqueId());
        if (event.isCancelled()) return;
        GameMode mode = player.getGameMode();
        if (mode != GameMode.SURVIVAL && mode != GameMode.ADVENTURE) return;
        var check = blocks.breakCheck(event.getBlock());
        if (check.kind() != ContentBlockRuntime.BreakCheck.Kind.BREAKABLE || bedrockCause() || explosionCause()) return;
        var inventory = player.getInventory();
        ItemStack tool = inventory.getItemInMainHand();
        var selection = check.profile().breaking().select(ContentToolIdentityResolver.resolve(content, tool));
        // No rule and no fallback: the backing's own hardness, untouched.
        if (selection.isEmpty()) return;
        double hardness = selection.get().outcome().hardness();
        if (hardness == 0) {
            event.setInstaBreak(true);
            return;
        }
        double multiplier = backingHardness(check.profile()) / hardness;
        // The backing may break at once natively where the rule wants a dig: the dig then runs, timed.
        if (multiplier < 1) event.setInstaBreak(false);
        if (multiplier == 1) return;
        AttributeInstance speed = player.getAttribute(Attribute.BLOCK_BREAK_SPEED);
        if (speed == null) return;
        clearDigSpeed(speed);
        // Transient: never saved with the player, so no restart or crash can leave a player digging faster or slower.
        speed.addTransientModifier(new AttributeModifier(DIG_SPEED, multiplier - 1, AttributeModifier.Operation.MULTIPLY_SCALAR_1));
        digs.put(player.getUniqueId(), new Dig(check.instance().position(), check.instance().instanceId(), content.generation(),
            inventory.getHeldItemSlot(), tool.clone()));
        if (pulse == null) pulse = main.repeating(1, 1, this::pulse);
    }

    void endDig(UUID playerId) {
        if (digs.remove(playerId) == null) return;
        Player player = Bukkit.getPlayer(playerId);
        AttributeInstance speed = player == null ? null : player.getAttribute(Attribute.BLOCK_BREAK_SPEED);
        if (speed != null) clearDigSpeed(speed);
        stopIfIdle();
    }

    private static void clearDigSpeed(AttributeInstance speed) {
        for (AttributeModifier modifier : List.copyOf(speed.getModifiers())) {
            if (DIG_SPEED.equals(modifier.getKey())) speed.removeModifier(modifier);
        }
    }

    boolean digging(UUID playerId) { return digs.containsKey(playerId); }

    void pulse() {
        for (var dig : List.copyOf(digs.entrySet())) {
            if (!current(dig.getKey(), dig.getValue())) endDig(dig.getKey());
        }
        stopIfIdle();
    }

    private boolean current(UUID playerId, Dig dig) {
        if (content.generation() != dig.generation()) return false;
        Player player = Bukkit.getPlayer(playerId);
        if (player == null || !player.isOnline() || player.isDead()) return false;
        GameMode mode = player.getGameMode();
        if (mode != GameMode.SURVIVAL && mode != GameMode.ADVENTURE) return false;
        BlockPosition position = dig.position();
        World world = player.getWorld();
        if (!world.getUID().equals(position.worldId()) || !world.isChunkLoaded(position.x() >> 4, position.z() >> 4)) return false;
        var inventory = player.getInventory();
        if (inventory.getHeldItemSlot() != dig.slot() || !inventory.getItemInMainHand().isSimilar(dig.tool())) return false;
        var check = blocks.breakCheck(world.getBlockAt(position.x(), position.y(), position.z()));
        return check.kind() == ContentBlockRuntime.BreakCheck.Kind.BREAKABLE && check.instance().instanceId().equals(dig.instanceId());
    }

    void close() {
        for (Accepted pending : List.copyOf(accepted.values())) complete(pending);
        completing.clear();
        for (UUID player : List.copyOf(digs.keySet())) endDig(player);
        nativeWear.clear();
        prepared.clear();
        stopIfIdle();
    }

    private void stopIfIdle() {
        if (!digs.isEmpty() || pulse == null) return;
        Registration running = pulse;
        pulse = null;
        running.close();
    }

    /** Refused for its cause: a bedrock operation's break always, an explosion terrain break of a blast-resistant profile. */
    private boolean unsupportedCause(ContentBlockProfile profile) {
        return bedrockCause() || explosionCause() && !ContentBlockPhysics.explodable(profile);
    }

    private static boolean bedrockCause() {
        return AbilityCausation.current().filter(AbilityCausation::generated)
            .filter(frame -> frame.ability().filter(ItemBedrockBreaks.ABILITY::equals).isPresent()).isPresent();
    }

    private boolean explosionCause() {
        return AbilityCausation.current().filter(AbilityCausation::generated).filter(explosionTerrain).isPresent();
    }

    /** The break's one sample: the outcome's Silk Touch gives one unit of the instance's own Item; otherwise each entry, in
     * declared order, meets its Silk Touch requirement, rolls its chance, then its amount, then Fortune if it opted in. */
    List<ItemStack> sample(ContentBlockProfile.BreakOutcome outcome, ContentBlockInstance instance, boolean silkTouch, int fortune) {
        // A double slab was made from two units: each is sampled, both sharing the 256-unit cap.
        int units = ContentBlockDoorSlabShapes.units(instance);
        if (outcome.silkTouch() && silkTouch) return ownItems(instance.itemKey(), units);
        List<ContentBlockProfile.Drop> rolled = new ArrayList<>();
        List<Integer> amounts = new ArrayList<>();
        for (int unit = 0; unit < units; unit++) {
            for (ContentBlockProfile.Drop drop : outcome.drops()) {
                if (!drop.silkTouch().matches(silkTouch)) continue;
                if (sampling.chance() >= drop.chance()) continue;
                int base = sampling.amount(drop.amountMin(), drop.amountMax());
                rolled.add(drop);
                amounts.add(drop.fortune() && fortune > 0 ? fortuneScaled(base, fortune) : base);
            }
        }
        return stacks(rolled, amounts);
    }

    private List<ItemStack> ownItems(String itemKey, int units) {
        ItemStack unit = content.createItem(itemKey, 1);
        int maximum = Math.max(1, unit.getMaxStackSize());
        List<ItemStack> stacks = new ArrayList<>();
        for (int left = units; left > 0; left -= maximum) {
            ItemStack stack = unit.clone();
            stack.setAmount(Math.min(left, maximum));
            stacks.add(stack);
        }
        return List.copyOf(stacks);
    }

    /** Simpler than the reference, which re-rolls Fortune per unit: one scale, a half-unit tie rounding up. */
    private static int fortuneScaled(int base, int level) {
        return (int) Math.floor(base * (1 + level * FORTUNE_LEVEL_BONUS) + 0.5);
    }

    /** One stack per rolled entry, split at its stack size; 256 units at most, in declared order (the entry crossing the cap
     * is truncated, later ones contribute nothing). */
    private List<ItemStack> stacks(List<ContentBlockProfile.Drop> drops, List<Integer> amounts) {
        List<ItemStack> stacks = new ArrayList<>();
        int budget = ContentBlockProfile.MAX_DROP_UNITS;
        for (int index = 0; index < drops.size() && budget > 0; index++) {
            int amount = Math.min(amounts.get(index), budget);
            if (amount <= 0) continue;
            budget -= amount;
            ContentBlockProfile.Drop drop = drops.get(index);
            ItemStack unit = drop.item().isPresent() ? content.createItem(drop.item().get(), 1)
                : new ItemStack(Objects.requireNonNull(Material.matchMaterial(drop.material().get()), "material"));
            int maximum = Math.max(1, unit.getMaxStackSize());
            for (int left = amount; left > 0; left -= maximum) {
                ItemStack stack = unit.clone();
                stack.setAmount(Math.min(left, maximum));
                stacks.add(stack);
            }
        }
        return List.copyOf(stacks);
    }

    /** The backing's destroy time on this exact target; the contract admits only backings where it is positive. */
    static double backingHardness(ContentBlockProfile profile) {
        Material material = Objects.requireNonNull(Material.matchMaterial(profile.backing()), "backing");
        return material.asBlockType().getHardness();
    }
}
