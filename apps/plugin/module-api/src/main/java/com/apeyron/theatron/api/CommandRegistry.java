package com.apeyron.theatron.api;

import com.mojang.brigadier.builder.LiteralArgumentBuilder;
import io.papermc.paper.command.brigadier.CommandSourceStack;

/** Command contributions recorded for the next writable Paper COMMANDS lifecycle event. */
public interface CommandRegistry {
    Registration contribute(LiteralArgumentBuilder<CommandSourceStack> node);
    boolean availableImmediately();
}
