package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.content.ContentProvider;
import org.bukkit.Material;
import org.bukkit.entity.Player;
import org.bukkit.inventory.ItemStack;

/** Main-thread inventory operations retain content-provider identity and avoid partial removal. */
final class PlayerInventoryEffects {
    private PlayerInventoryEffects() {}
    static boolean give(Player player, String key, int amount, ContentProvider provider) {
        ItemStack stack = provider != null && provider.itemKeys().contains(key) ? provider.createItem(key, amount) : null;
        if (stack == null) {
            Material material = Material.matchMaterial(key);
            if (material == null || !material.isItem()) return false;
            stack = new ItemStack(material, amount);
        }
        player.getInventory().addItem(stack).values().forEach(overflow -> player.getWorld().dropItemNaturally(player.getLocation(), overflow));
        return true;
    }
    static boolean take(Player player, String key, int amount, ContentProvider provider) {
        Material material = Material.matchMaterial(key);
        boolean custom = provider != null && provider.itemKeys().contains(key);
        if (!custom && (material == null || !material.isItem())) return false;
        var contents = player.getInventory().getStorageContents();
        var replacement = contents.clone(); int remaining = amount;
        for (int slot = 0; slot < contents.length && remaining > 0; slot++) {
            ItemStack stack = contents[slot];
            if (stack == null || (custom ? !key.equals(provider.itemKey(stack)) : stack.getType() != material)) continue;
            int remove = Math.min(remaining, stack.getAmount()); remaining -= remove;
            if (stack.getAmount() == remove) replacement[slot] = null;
            else { replacement[slot] = stack.clone(); replacement[slot].setAmount(stack.getAmount() - remove); }
        }
        if (remaining > 0) return false;
        player.getInventory().setStorageContents(replacement);
        return true;
    }
}
