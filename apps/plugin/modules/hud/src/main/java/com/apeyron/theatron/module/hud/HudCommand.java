package com.apeyron.theatron.module.hud;

import com.apeyron.theatron.api.hud.HudProvider;
import com.mojang.brigadier.Command;
import com.mojang.brigadier.builder.LiteralArgumentBuilder;
import io.papermc.paper.command.brigadier.*;
import java.util.function.Supplier;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import org.bukkit.entity.Player;

final class HudCommand {
    private final Supplier<HudProvider> provider;
    HudCommand(Supplier<HudProvider> provider) {
        this.provider = provider;
    }

    LiteralArgumentBuilder<CommandSourceStack> command() {
        return Commands.literal("hud")
            .then(Commands.literal("status").requires(source -> source.getSender().hasPermission("theatron.hud.status"))
                .executes(context -> {
                    HudProvider.Status status = provider.get().status();
                    NamedTextColor color = status.ready() ? NamedTextColor.GREEN : NamedTextColor.YELLOW;
                    context.getSource().getSender().sendMessage(Component.text("Theatron HUD — " + status.detail(), color));
                    context.getSource().getSender().sendMessage(Component.text("HUD " + status.huds() + " | layout "
                        + status.layouts() + " | glifi " + status.glyphs(), NamedTextColor.GRAY));
                    return Command.SINGLE_SUCCESS;
                }))
            .then(toggle("on", true))
            .then(toggle("off", false));
    }

    private LiteralArgumentBuilder<CommandSourceStack> toggle(String literal, boolean enabled) {
        return Commands.literal(literal).requires(source -> source.getSender().hasPermission("theatron.hud.toggle"))
            .executes(context -> {
                if (!(context.getSource().getSender() instanceof Player player)) {
                    context.getSource().getSender().sendMessage(Component.text("This command is available in game.", NamedTextColor.RED));
                    return 0;
                }
                provider.get().setEnabled(player.getUniqueId(), enabled);
                player.sendMessage(Component.text("Theatron HUD " + (enabled ? "attivato." : "disattivato."),
                    enabled ? NamedTextColor.GREEN : NamedTextColor.YELLOW));
                return Command.SINGLE_SUCCESS;
            });
    }
}
