package com.apeyron.theatron.module.gesture;

import com.apeyron.theatron.api.Registration;
import com.mojang.brigadier.Command;
import com.mojang.brigadier.arguments.StringArgumentType;
import com.mojang.brigadier.builder.LiteralArgumentBuilder;
import io.papermc.paper.command.brigadier.CommandSourceStack;
import io.papermc.paper.command.brigadier.Commands;
import java.util.Collection;
import java.util.function.Function;
import java.util.function.Supplier;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import org.bukkit.Bukkit;
import org.bukkit.GameMode;
import org.bukkit.entity.Player;
import org.bukkit.permissions.Permission;
import org.bukkit.permissions.PermissionDefault;

/** {@code /theatron emote <clip>} and {@code /theatron emote stop}: Player Gestures (ADR-0112). */
final class GestureEmoteCommand {
    /** Everyone's while the module is enabled; operators deny it through their permission plugin. */
    static final String PERMISSION = "theatron.gesture.emote";

    private GestureEmoteCommand() { }

    /** Declares {@link #PERMISSION} with default true until closed: an undeclared node is operator-only. */
    static Registration permission() {
        var plugins = Bukkit.getPluginManager();
        var permission = new Permission(PERMISSION, "Perform a Player Gesture with /theatron emote", PermissionDefault.TRUE);
        plugins.addPermission(permission);
        return () -> plugins.removePermission(permission);
    }

    static LiteralArgumentBuilder<CommandSourceStack> command(PlayerGestures gestures, Supplier<Collection<String>> clipSet) {
        return Commands.literal("emote")
            .requires(source -> source.getSender().hasPermission(PERMISSION))
            .then(Commands.literal("stop").executes(context -> reply(context.getSource(), player -> gestures.stop(player.getUniqueId()))))
            .then(Commands.argument("clip", StringArgumentType.word())
                .suggests((context, builder) -> {
                    for (String clip : PlayerGestures.offered(clipSet.get()))
                        if (clip.startsWith(builder.getRemainingLowerCase())) builder.suggest(clip);
                    return builder.buildFuture();
                })
                .executes(context -> reply(context.getSource(), player -> gestures.play(player.getUniqueId(),
                    player.getGameMode() == GameMode.SPECTATOR, StringArgumentType.getString(context, "clip")))));
    }

    private static int reply(CommandSourceStack source, Function<Player, PlayerGestures.Reply> action) {
        if (!(source.getSender() instanceof Player player)) {
            source.getSender().sendMessage(Component.text("This command is available in game.", NamedTextColor.RED));
            return 0;
        }
        var reply = action.apply(player);
        if (!reply.message().isEmpty())
            player.sendMessage(Component.text(reply.message(), reply.accepted() ? NamedTextColor.GREEN : NamedTextColor.YELLOW));
        return reply.accepted() ? Command.SINGLE_SUCCESS : 0;
    }
}
