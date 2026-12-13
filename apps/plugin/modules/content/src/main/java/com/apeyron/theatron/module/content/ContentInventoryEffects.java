package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.content.ItemInventoryContract;
import org.bukkit.Material;
import org.bukkit.entity.Player;
import org.bukkit.inventory.ItemStack;
import java.util.function.Predicate;
import java.util.function.IntFunction;
import java.util.ArrayList;

/** Bounded Item inventory effects; all mutable Paper access stays on the caller's guarded server thread. */
final class ContentInventoryEffects {
    private ContentInventoryEffects() {}

    static ItemInventoryContract.Result apply(ActiveContentRuntime content, Player player,
                                              ItemInventoryContract.Request request, Runnable guard) {
        guard.run();
        String customKey = request.selection() instanceof ItemInventoryContract.Custom custom ? custom.item().key() : null;
        if (customKey != null && !content.itemKeys().contains(customKey)) return ItemInventoryContract.Result.ITEM_UNAVAILABLE;
        Material material = request.selection() instanceof ItemInventoryContract.Vanilla vanilla
            ? Material.matchMaterial(vanilla.material()) : null;
        if (customKey == null && (material == null || material.isAir() || material.isLegacy() || !material.isItem()))
            return ItemInventoryContract.Result.INVALID_MATERIAL;
        if (request.operation() == ItemInventoryContract.Operation.GIVE)
            give(player, request.amount(), remaining -> customKey != null ? content.createItem(customKey, remaining)
                : new ItemStack(material, Math.min(remaining, material.getMaxStackSize())), guard);
        else takeAvailable(player, request.amount(), stack -> customKey != null
                ? customKey.equals(content.itemKey(stack))
                : stack.getType() == material && content.itemKey(stack) == null, guard);
        return ItemInventoryContract.Result.APPLIED;
    }

    static void give(Player player, int amount, IntFunction<ItemStack> create, Runnable guard) {
        var stacks = new ArrayList<ItemStack>();
        for (int remaining = amount; remaining > 0;) {
            ItemStack stack = create.apply(remaining);
            guard.run();
            if (stack == null || stack.getType().isAir() || stack.getAmount() < 1 || stack.getAmount() > remaining
                || stack.getAmount() > stack.getMaxStackSize())
                throw new IllegalStateException("Content item factory returned an invalid stack amount");
            remaining -= stack.getAmount();
            stacks.add(stack);
        }
        var inventory = player.getInventory();
        for (ItemStack stack : stacks) {
            guard.run();
            for (ItemStack overflow : inventory.addItem(stack).values()) {
                var location = player.getLocation();
                guard.run();
                location.getWorld().dropItemNaturally(location, overflow);
            }
        }
    }

    static void takeAvailable(Player player, int amount, Predicate<ItemStack> matches, Runnable guard) {
        var inventory = player.getInventory();
        var contents = inventory.getContents().clone();
        int remaining = amount;
        for (int slot = 0; slot < contents.length && remaining > 0; slot++) {
            ItemStack stack = contents[slot];
            if (stack == null || stack.getType().isAir() || !matches.test(stack)) continue;
            int removed = Math.min(remaining, stack.getAmount());
            remaining -= removed;
            if (removed == stack.getAmount()) contents[slot] = null;
            else { contents[slot] = stack.clone(); contents[slot].setAmount(stack.getAmount() - removed); }
        }
        guard.run();
        if (remaining != amount) inventory.setContents(contents);
    }
}
