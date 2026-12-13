package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.chat.ChatPresentation;
import com.apeyron.theatron.api.content.ContentProvider;
import com.mojang.brigadier.Command;
import com.mojang.brigadier.builder.LiteralArgumentBuilder;
import io.papermc.paper.command.brigadier.CommandSourceStack;
import io.papermc.paper.command.brigadier.Commands;
import org.bukkit.command.CommandSender;
import org.bukkit.entity.Player;

import java.util.List;
import java.util.logging.Logger;
import java.util.function.Supplier;

/** `/theatron inventory` (alias `inv`): opens the custom item catalogue for a permitted player (Sprint 184). */
final class ContentItemCatalogCommand {
    static final String PERMISSION = "theatron.command.inventory";

    private final Supplier<ContentProvider> runtime;
    private final Logger logger;

    ContentItemCatalogCommand(Supplier<ContentProvider> runtime, Logger logger) {
        this.runtime = runtime;
        this.logger = logger;
    }

    /** Two literals, not a redirect: the module manager rebuilds its dispatcher per call, and a redirect target would not survive it. */
    List<LiteralArgumentBuilder<CommandSourceStack>> commands() {
        return List.of(literal("inventory"), literal("inv"));
    }

    private LiteralArgumentBuilder<CommandSourceStack> literal(String name) {
        return Commands.literal(name)
            .requires(source -> source.getSender().hasPermission(PERMISSION))
            .executes(context -> {
                open(context.getSource().getSender());
                return Command.SINGLE_SUCCESS;
            });
    }

    private void open(CommandSender sender) {
        if (!(sender instanceof Player player)) {
            sender.sendMessage(ChatPresentation.error("Only a player can open the item inventory."));
            return;
        }
        ContentProvider current = runtime.get();
        List<String> keys = current == null ? List.of() : current.itemKeys().stream().sorted().toList();
        if (keys.isEmpty()) {
            player.sendMessage(ChatPresentation.warning("No custom items are active."));
            return;
        }
        player.openInventory(new ContentItemCatalogView(current, logger, keys).getInventory());
    }
}
