package com.apeyron.theatron.module.content;

import org.bukkit.block.Block;
import org.bukkit.block.BlockState;
import org.bukkit.entity.Item;
import org.bukkit.entity.Player;
import org.bukkit.event.block.BlockDropItemEvent;
import org.bukkit.inventory.ItemStack;

import java.util.List;
import java.util.Objects;

/**
 * A custom block break's drops, raised as Paper raises {@link BlockDropItemEvent}: listeners edit, remove or cancel, and only the
 * entities still listed enter the world. No handler list of its own, so every drop listener sees it. It comes a tick after the
 * break, so it carries the tool that broke the block for listeners that key on a player's last break (automatic smelting).
 */
final class ContentBlockDropEvent extends BlockDropItemEvent {
    private final ItemStack tool;

    ContentBlockDropEvent(Block block, BlockState state, Player player, List<Item> items, ItemStack tool) {
        super(block, state, player, items);
        this.tool = Objects.requireNonNull(tool, "tool").clone();
    }

    /** The main-hand stack that broke the block, as it was when the break was accepted. */
    ItemStack tool() { return tool.clone(); }
}
