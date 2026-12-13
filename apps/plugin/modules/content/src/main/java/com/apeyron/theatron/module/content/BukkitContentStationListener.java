package com.apeyron.theatron.module.content;

import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.bukkit.GameMode;
import org.bukkit.Material;
import org.bukkit.block.Block;
import org.bukkit.Bukkit;
import org.bukkit.block.data.BlockData;
import org.bukkit.block.data.Levelled;
import org.bukkit.block.data.Orientable;
import org.bukkit.event.entity.EntityChangeBlockEvent;
import org.bukkit.entity.Item;
import org.bukkit.entity.Piglin;
import org.bukkit.entity.Player;
import org.bukkit.event.Event;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.block.Action;
import org.bukkit.event.entity.EntityDamageEvent;
import org.bukkit.event.entity.EntityTargetLivingEntityEvent;
import org.bukkit.event.inventory.PrepareAnvilEvent;
import org.bukkit.event.inventory.PrepareGrindstoneEvent;
import org.bukkit.event.inventory.PrepareSmithingEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.event.player.PlayerItemConsumeEvent;
import org.bukkit.inventory.EntityEquipment;
import org.bukkit.inventory.ItemStack;

import java.util.Arrays;
import java.util.Objects;

/**
 * Enforces the item-owned vanilla policy at the stations that would otherwise transform, rename or
 * destroy a custom item, plus the Sprint 133 world/equipment half of the same capability: log
 * stripping, composting and piglin neutrality while equipped.
 *
 * <p>Every default preserves the behaviour the item's vanilla base already had, so installing this
 * listener changes nothing until a Creator opts in. Refusals clear the station's result rather than
 * cancelling, which is how vanilla itself declines an unworkable combination. The Prepare events
 * cannot be cancelled at all, so there {@code ignoreCancelled} does nothing; what keeps another
 * plugin's denial intact is that a refusal only ever removes a result and never supplies one. The
 * cancellable handlers rely on {@code ignoreCancelled}, so a denial by another plugin or a protection
 * rule is never resurrected. Every handler runs at {@code HIGHEST}, including the compost handler,
 * where Oraxen uses {@code NORMAL} — Theatron's region protection cancels at {@code HIGH}
 * ({@code RegionListener.onInteract}), and only {@code HIGHEST} observes that cancellation through
 * {@code ignoreCancelled}; Oraxen has no equivalent layer to order against.
 *
 * <p>Fire and lava resistance are deliberately absent: {@code minecraft:damage_resistant} already
 * expresses them as a native component, and duplicating it here would create a second owner. Cactus
 * has no vanilla damage-type tag that isolates it, so it is the one environmental rule that needs a
 * runtime path.
 *
 * <p>Log stripping additionally denies {@code useItemInHand} once it has acted, so a carrier that is
 * itself a vanilla axe cannot also be stripped and damaged a second time by native handling — Oraxen
 * does not guard against this. Composting implements only the direct player interaction (right-click
 * a composter); hopper-fed composting ({@code InventoryMoveItemEvent}, which Oraxen also implements)
 * is explicitly not reproduced: it has no player actor, matching the automation boundary Sprint 132
 * Ticket 04 drew for gated recipes. Piglin neutrality is granted by any of the six equipment slots —
 * both hands and all four armour slots — matching the reference's own sweep.
 */
final class BukkitContentStationListener implements Listener {
    /** Same 65% fill chance vanilla uses for composting wheat; Oraxen reuses it verbatim too. */
    private static final double COMPOST_FILL_CHANCE = 0.65;

    private final ContentPlan plan;
    private final ContentItemFactory items;

    BukkitContentStationListener(ContentPlan plan, ContentItemFactory items) {
        this.plan = Objects.requireNonNull(plan, "content plan");
        this.items = Objects.requireNonNull(items, "content item factory");
    }

    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onPrepareAnvil(PrepareAnvilEvent event) {
        ItemStack input = event.getInventory().getItem(0);
        if (denies(ContentPlan.VanillaTransformation.ANVIL, input, event.getView().getRenameText())) {
            event.setResult(null);
        }
    }

    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onPrepareGrindstone(PrepareGrindstoneEvent event) {
        if (deniesAny(ContentPlan.VanillaTransformation.GRINDSTONE, event.getInventory().getContents())) {
            event.setResult(null);
        }
    }

    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onPrepareSmithing(PrepareSmithingEvent event) {
        if (deniesAny(ContentPlan.VanillaTransformation.SMITHING, event.getInventory().getContents())) {
            event.setResult(null);
        }
    }

    /**
     * Cactus contact on a dropped stack. Fire and lava are not handled here on purpose; see the
     * class note.
     */
    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onItemDamage(EntityDamageEvent event) {
        if (event.getCause() != EntityDamageEvent.DamageCause.CONTACT) return;
        if (!(event.getEntity() instanceof Item dropped)) return;
        ContentPlan.VanillaPolicyCapability policy = policyFor(dropped.getItemStack());
        if (policy != null && !policy.breaksFromCactus()) event.setCancelled(true);
    }

    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onConsume(PlayerItemConsumeEvent event) {
        ContentPlan.VanillaPolicyCapability policy = policyFor(event.getItem());
        if (policy != null && policy.disableVanillaInteractions()) event.setCancelled(true);
    }

    /**
     * Right-click stripping of a log/stem/wood variant. Denies {@code useItemInHand} once it has
     * acted so a carrier that is already a vanilla axe cannot also be stripped natively; see the
     * class note.
     */
    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onStripLog(PlayerInteractEvent event) {
        if (event.getAction() != Action.RIGHT_CLICK_BLOCK || event.useItemInHand() == Event.Result.DENY
            || event.getHand() == null) return;
        Block block = event.getClickedBlock();
        ItemStack tool = event.getItem();
        if (block == null || tool == null) return;
        Material stripped = strippedLog(block.getType());
        if (stripped == null || !stripsLog(tool)) return;
        // Keep the log's axis; both the reference and a bare setType would stand it upright.
        BlockData data = stripped.createBlockData();
        if (data instanceof Orientable orientable && block.getBlockData() instanceof Orientable current)
            orientable.setAxis(current.getAxis());
        // Vanilla stripping is a block change that protection plugins judge through this event, so it
        // is asked first; interact cancellation alone does not cover it.
        var change = new EntityChangeBlockEvent(event.getPlayer(), block, data);
        Bukkit.getPluginManager().callEvent(change);
        if (change.isCancelled()) return;
        event.setUseItemInHand(Event.Result.DENY);
        block.setBlockData(data);
        // The native damage path, so Unbreaking, the item-damage event and breaking apply once.
        event.getPlayer().getInventory().getItem(event.getHand()).damage(1, event.getPlayer());
    }

    /**
     * Right-click composting. Hopper-fed composting is deliberately not reproduced here; see the
     * class note.
     */
    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onCompost(PlayerInteractEvent event) {
        if (event.getAction() != Action.RIGHT_CLICK_BLOCK
            || event.useInteractedBlock() == Event.Result.DENY || event.useItemInHand() == Event.Result.DENY) return;
        Block block = event.getClickedBlock();
        ItemStack item = event.getItem();
        if (block == null || item == null || !compostsOnInteract(item, block.getType())) return;
        if (!(block.getBlockData() instanceof Levelled levelled)) return;
        int level = levelled.getLevel();
        if (level >= levelled.getMaximumLevel()) return;

        // Handled here in full. Denying both stops vanilla filling the composter a second time when the
        // carrier material is itself compostable, and never overrides another plugin's refusal.
        event.setUseInteractedBlock(Event.Result.DENY);
        event.setUseItemInHand(Event.Result.DENY);
        int updated = compostedLevel(level, levelled.getMaximumLevel(), Math.random() <= COMPOST_FILL_CHANCE);
        if (updated != level) {
            levelled.setLevel(updated);
            block.setBlockData(levelled);
        }
        if (event.getPlayer().getGameMode() != GameMode.CREATIVE) item.setAmount(item.getAmount() - 1);
    }

    /** Piglins ignore a player wearing or holding a qualified item in any of the six equipment slots. */
    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onPiglinAggro(EntityTargetLivingEntityEvent event) {
        if (!(event.getEntity() instanceof Piglin)) return;
        if (event.getTarget() instanceof Player player && neutralToPiglins(player)) event.setCancelled(true);
    }

    /**
     * Whether any of the six equipment slots — both hands, all four armour slots — holds a qualifying
     * item. Separate from the handler because MockBukkit 1.21.4 cannot spawn a piglin.
     */
    boolean neutralToPiglins(Player player) {
        EntityEquipment equipment = player.getEquipment();
        return equipment != null && (grantsPiglinNeutrality(equipment.getItemInMainHand())
            || grantsPiglinNeutrality(equipment.getItemInOffHand())
            || Arrays.stream(equipment.getArmorContents()).anyMatch(this::grantsPiglinNeutrality));
    }

    /** True when any stack in the station would be transformed against its owner's policy. */
    boolean deniesAny(ContentPlan.VanillaTransformation transformation, ItemStack[] contents) {
        if (contents == null) return false;
        for (ItemStack stack : contents) {
            if (denies(transformation, stack, null)) return true;
        }
        return false;
    }

    /**
     * The whole decision, separated from the event so it can be exercised with real stacks: no
     * MockBukkit anvil or grindstone inventory exists to construct.
     */
    boolean denies(ContentPlan.VanillaTransformation transformation, ItemStack stack, String renameText) {
        ContentPlan.ItemDefinition definition = plan.item(items.itemKey(stack)).orElse(null);
        if (definition == null) return false;
        // Refused at every station that consumes or replaces the stack, regardless of its policy. An
        // anvil does neither, and identity survives a rename.
        if (definition.holdsProtectedState() && transformation != ContentPlan.VanillaTransformation.ANVIL) {
            return true;
        }
        ContentPlan.VanillaPolicyCapability policy = definition
            .capability(ContentPlan.VanillaPolicyCapability.class).orElse(null);
        if (policy == null) return false;
        if (policy.denies(transformation)) return true;
        return transformation == ContentPlan.VanillaTransformation.ANVIL
            && policy.preventRenaming()
            && isGenuineRename(stack, renameText);
    }

    /** Whether the tool's policy allows stripping the block type it was used on; no policy denies it. */
    boolean stripsLog(ItemStack tool) {
        ContentPlan.VanillaPolicyCapability policy = policyFor(tool);
        return policy != null && policy.canStripLogs();
    }

    /** Whether the item's policy allows composting into the clicked block type; no policy denies it. */
    boolean compostsOnInteract(ItemStack item, Material blockType) {
        if (blockType != Material.COMPOSTER) return false;
        ContentPlan.VanillaPolicyCapability policy = policyFor(item);
        return policy != null && policy.compostable();
    }

    /**
     * Any of the six equipment slots (both hands, all four armour slots) grants piglin neutrality,
     * matching the reference's own equipment sweep.
     */
    boolean grantsPiglinNeutrality(ItemStack stack) {
        ContentPlan.VanillaPolicyCapability policy = policyFor(stack);
        return policy != null && policy.piglinsIgnoreWhenEquipped();
    }

    /**
     * The pure composting math, separated so it can be exercised without a real Composter's
     * {@code Levelled} block data — MockBukkit has no more of that state than it has an anvil or
     * grindstone inventory. Mirrors the reference: a successful roll bumps the level by one, capped
     * at the maximum; a failed roll or an already-full composter leaves the level unchanged.
     */
    static int compostedLevel(int level, int maximumLevel, boolean rollSucceeded) {
        return rollSucceeded && level < maximumLevel ? level + 1 : level;
    }

    /**
     * A repair or an enchant combination types no new name, or retypes the existing one. Only a
     * genuinely different name is a rename, so denying renaming leaves anvil repair working —
     * matching the reference, which is deliberate about this distinction.
     */
    private static boolean isGenuineRename(ItemStack stack, String renameText) {
        if (renameText == null || renameText.isBlank()) return false;
        return !renameText.equals(currentName(stack));
    }

    private static String currentName(ItemStack stack) {
        if (stack == null || !stack.hasItemMeta()) return null;
        var meta = stack.getItemMeta();
        return meta.hasDisplayName() ? PlainTextComponentSerializer.plainText().serialize(meta.displayName()) : null;
    }

    /** The stripped counterpart of a loggable material, or null when the block is not one. */
    static Material strippedLog(Material log) {
        return switch (log) {
            case OAK_LOG -> Material.STRIPPED_OAK_LOG;
            case SPRUCE_LOG -> Material.STRIPPED_SPRUCE_LOG;
            case BIRCH_LOG -> Material.STRIPPED_BIRCH_LOG;
            case JUNGLE_LOG -> Material.STRIPPED_JUNGLE_LOG;
            case ACACIA_LOG -> Material.STRIPPED_ACACIA_LOG;
            case DARK_OAK_LOG -> Material.STRIPPED_DARK_OAK_LOG;
            case CRIMSON_STEM -> Material.STRIPPED_CRIMSON_STEM;
            case WARPED_STEM -> Material.STRIPPED_WARPED_STEM;
            case MANGROVE_LOG -> Material.STRIPPED_MANGROVE_LOG;
            case OAK_WOOD -> Material.STRIPPED_OAK_WOOD;
            case SPRUCE_WOOD -> Material.STRIPPED_SPRUCE_WOOD;
            case BIRCH_WOOD -> Material.STRIPPED_BIRCH_WOOD;
            case JUNGLE_WOOD -> Material.STRIPPED_JUNGLE_WOOD;
            case ACACIA_WOOD -> Material.STRIPPED_ACACIA_WOOD;
            case DARK_OAK_WOOD -> Material.STRIPPED_DARK_OAK_WOOD;
            case CRIMSON_HYPHAE -> Material.STRIPPED_CRIMSON_HYPHAE;
            case WARPED_HYPHAE -> Material.STRIPPED_WARPED_HYPHAE;
            case MANGROVE_WOOD -> Material.STRIPPED_MANGROVE_WOOD;
            default -> null;
        };
    }

    private ContentPlan.VanillaPolicyCapability policyFor(ItemStack stack) {
        return plan.capability(items.itemKey(stack), ContentPlan.VanillaPolicyCapability.class).orElse(null);
    }
}
