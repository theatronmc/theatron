package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.content.ContentProvider;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import net.kyori.adventure.text.format.TextDecoration;
import org.bukkit.Bukkit;
import org.bukkit.Material;
import org.bukkit.inventory.Inventory;
import org.bukkit.inventory.InventoryHolder;
import org.bukkit.inventory.ItemStack;

import java.util.List;
import java.util.logging.Level;
import java.util.logging.Logger;

/** One viewer's read-only, paginated chest of the Active Deployment's custom items (Sprint 184). */
final class ContentItemCatalogView implements InventoryHolder {
    static final int SIZE = 54;
    static final int PAGE_SIZE = 45;
    static final int PREVIOUS = 45;
    static final int CLOSE = 49;
    static final int NEXT = 53;

    private final ContentProvider provider;
    private final Logger logger;
    private final List<String> keys;
    private final Inventory inventory;
    private int page;

    /** The keys are a sorted snapshot taken at open; a click re-validates its key against the live deployment. */
    ContentItemCatalogView(ContentProvider provider, Logger logger, List<String> keys) {
        this.provider = provider;
        this.logger = logger;
        this.keys = List.copyOf(keys);
        this.inventory = Bukkit.createInventory(this, SIZE, Component.text("Theatron items"));
        render();
    }

    @Override
    public Inventory getInventory() {
        return inventory;
    }

    private int pages() {
        return Math.max(1, (keys.size() + PAGE_SIZE - 1) / PAGE_SIZE);
    }

    /** The item key shown in a top-inventory slot of the current page, or null for any other slot. */
    String keyAt(int slot) {
        if (slot < 0 || slot >= PAGE_SIZE) return null;
        int index = page * PAGE_SIZE + slot;
        return index < keys.size() ? keys.get(index) : null;
    }

    void previous() {
        if (page == 0) return;
        page--;
        render();
    }

    void next() {
        if (page + 1 >= pages()) return;
        page++;
        render();
    }

    /** Re-renders the same inventory in place, so paging never reopens the view. */
    private void render() {
        inventory.clear();
        for (int slot = 0; slot < PAGE_SIZE; slot++) {
            String key = keyAt(slot);
            if (key == null) break;
            inventory.setItem(slot, icon(key));
        }
        if (page > 0) inventory.setItem(PREVIOUS, control(Material.ARROW, "Previous page"));
        if (page + 1 < pages()) inventory.setItem(NEXT, control(Material.ARROW, "Next page"));
        ItemStack close = control(Material.BARRIER, "Close");
        close.editMeta(meta -> meta.lore(List.of(plain("Page " + (page + 1) + " of " + pages(), NamedTextColor.GRAY))));
        inventory.setItem(CLOSE, close);
    }

    /** A key the provider cannot build renders as nothing and is logged; the rest of the page stays usable. */
    private ItemStack icon(String key) {
        try {
            return provider.createItem(key, 1);
        } catch (RuntimeException failure) {
            logger.log(Level.WARNING, "Item catalogue could not render " + key, failure);
            return null;
        }
    }

    private static ItemStack control(Material material, String name) {
        ItemStack stack = new ItemStack(material);
        stack.editMeta(meta -> meta.displayName(plain(name, NamedTextColor.WHITE)));
        return stack;
    }

    private static Component plain(String text, NamedTextColor color) {
        return Component.text(text, color).decoration(TextDecoration.ITALIC, false);
    }
}
