package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.chat.ChatPresentation;
import com.apeyron.theatron.api.content.ContentProvider;
import com.mojang.brigadier.Command;
import com.mojang.brigadier.arguments.ArgumentType;
import com.mojang.brigadier.arguments.StringArgumentType;
import com.mojang.brigadier.builder.LiteralArgumentBuilder;
import com.mojang.brigadier.StringReader;
import io.papermc.paper.command.brigadier.CommandSourceStack;
import io.papermc.paper.command.brigadier.Commands;
import net.kyori.adventure.text.Component;
import org.bukkit.command.CommandSender;
import org.bukkit.Bukkit;
import org.bukkit.entity.Player;

import java.util.Comparator;
import java.util.Locale;
import java.util.function.Consumer;
import java.util.function.Supplier;

/** Module-owned local grant command for the current Active Deployment. */
final class ContentGiveCommand {
    private static final String PERMISSION = "theatron.command.give";
    private static final int DEFAULT_AMOUNT = 1;
    private static final int MAX_AMOUNT = 64;

    private final Supplier<ContentProvider> runtime;
    private final ContentGrantService grants;

    ContentGiveCommand(Supplier<ContentProvider> runtime) {
        this(runtime, ignored -> {});
    }

    ContentGiveCommand(
        Supplier<ContentProvider> runtime,
        Consumer<ContentGrantResult> audit
    ) {
        this(runtime, new ContentGrantService(runtime, audit));
    }

    /** Shares one audited grant path with the item catalogue. */
    ContentGiveCommand(Supplier<ContentProvider> runtime, ContentGrantService grants) {
        this.runtime = runtime;
        this.grants = grants;
    }

    LiteralArgumentBuilder<CommandSourceStack> command() {
        var amount = Commands.argument("amount", StringArgumentType.word())
            .executes(context -> execute(context));
        var key = Commands.argument("key", tokenArgument())
            .suggests((context, builder) -> {
                ContentProvider current = runtime.get();
                if (current != null) current.itemKeys().stream()
                    .filter(keyName -> keyName.toLowerCase(Locale.ROOT).startsWith(builder.getRemainingLowerCase()))
                    .sorted().forEach(builder::suggest);
                return builder.buildFuture();
            })
            .executes(context -> execute(context))
            .then(amount);
        var player = Commands.argument("player", tokenArgument())
            .suggests((context, builder) -> {
                Bukkit.getOnlinePlayers().stream()
                    .map(Player::getName)
                    .filter(name -> name.toLowerCase(Locale.ROOT).startsWith(builder.getRemainingLowerCase()))
                    .sorted(Comparator.naturalOrder())
                    .forEach(builder::suggest);
                return builder.buildFuture();
            })
            .then(key);
        return Commands.literal("give")
            .requires(source -> source.getSender().hasPermission(PERMISSION))
            .then(player);
    }

    private int execute(com.mojang.brigadier.context.CommandContext<CommandSourceStack> context) {
        CommandSender sender = context.getSource().getSender();
        String playerName = StringArgumentType.getString(context, "player");
        String resourceKey = StringArgumentType.getString(context, "key");
        Integer amount = parseAmount(context);
        ContentGrantService.Attempt attempt = grants.grant(
            sender, playerName, resourceKey, amount, requestedAmount(context));
        ContentGrantResult result = attempt.result();
        if (result.outcome() == ContentGrantResult.Outcome.SUCCESS) {
            grantFeedback(sender, attempt.target(), resourceKey,
                result.requestedAmount(), result.insertedAmount(), result.droppedAmount());
        } else {
            sender.sendMessage(result.refusal());
        }
        return Command.SINGLE_SUCCESS;
    }

    private void grantFeedback(
        CommandSender sender,
        Player target,
        String key,
        int requested,
        int inserted,
        int dropped
    ) {
        boolean self = sender instanceof Player player && player.getUniqueId().equals(target.getUniqueId());
        sender.sendMessage(grantSummary(
            self ? "Custom item granted" : "Custom item granted to player",
            target.getName(), key, requested, inserted, dropped));
        if (!self) {
            target.sendMessage(ChatPresentation.success("You received a custom item")
                .append(Component.newline())
                .append(ChatPresentation.detail("Resource Key", key))
                .append(Component.newline())
                .append(ChatPresentation.detail("Amount", String.valueOf(requested))));
        }
    }

    private static Component grantSummary(
        String title,
        String target,
        String key,
        int requested,
        int inserted,
        int dropped
    ) {
        return ChatPresentation.success(title)
            .append(Component.newline())
            .append(ChatPresentation.detail("Target", target))
            .append(Component.newline())
            .append(ChatPresentation.detail("Resource Key", key))
            .append(Component.newline())
            .append(ChatPresentation.detail("Requested", String.valueOf(requested)))
            .append(Component.newline())
            .append(ChatPresentation.detail("Inserted", String.valueOf(inserted)))
            .append(Component.newline())
            .append(ChatPresentation.detail("Dropped", String.valueOf(dropped)));
    }

    private Integer parseAmount(com.mojang.brigadier.context.CommandContext<CommandSourceStack> context) {
        if (!hasAmount(context)) return DEFAULT_AMOUNT;
        String raw = StringArgumentType.getString(context, "amount");
        try {
            int amount = Integer.parseInt(raw);
            return amount >= 1 && amount <= MAX_AMOUNT ? amount : null;
        } catch (NumberFormatException ignored) {
            return null;
        }
    }

    private Integer requestedAmount(com.mojang.brigadier.context.CommandContext<CommandSourceStack> context) {
        if (!hasAmount(context)) return DEFAULT_AMOUNT;
        try {
            return Integer.parseInt(StringArgumentType.getString(context, "amount"));
        } catch (NumberFormatException ignored) {
            return null;
        }
    }

    private static boolean hasAmount(
        com.mojang.brigadier.context.CommandContext<CommandSourceStack> context
    ) {
        return context.getNodes().stream().anyMatch(node -> "amount".equals(node.getNode().getName()));
    }

    private static ArgumentType<String> tokenArgument() {
        return new ArgumentType<>() {
            @Override
            public String parse(StringReader reader) {
                int start = reader.getCursor();
                while (reader.canRead() && !Character.isWhitespace(reader.peek())) reader.skip();
                return reader.getString().substring(start, reader.getCursor());
            }
        };
    }
}
