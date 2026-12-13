package com.apeyron.theatron.plugin.module;

import com.mojang.brigadier.CommandDispatcher;
import com.mojang.brigadier.arguments.StringArgumentType;
import com.mojang.brigadier.builder.LiteralArgumentBuilder;
import com.mojang.brigadier.builder.RequiredArgumentBuilder;
import com.mojang.brigadier.suggestion.Suggestions;
import io.papermc.paper.command.brigadier.CommandSourceStack;
import java.util.List;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import static org.junit.jupiter.api.Assertions.*;

final class ModuleCommandSuggestionsTest {
    private ModuleManager manager;
    private CommandDispatcher<CommandSourceStack> commands;
    private final CommandSourceStack source = null;

    @BeforeEach
    void setUp() {
        MockBukkit.mock();
        manager = new ModuleManager(MockBukkit.createMockPlugin("Theatron"), ignored -> {});
        commands = new CommandDispatcher<>();
        // Paper registers this fallback before modules load through the protected session.
        commands.register(LiteralArgumentBuilder.<CommandSourceStack>literal("theatron")
            .then(RequiredArgumentBuilder.<CommandSourceStack, String>argument("module-command", StringArgumentType.greedyString())
                .suggests((ctx, builder) -> manager.suggestCommand(ctx.getSource(), builder))));
    }

    @AfterEach
    void tearDown() { manager.close(); MockBukkit.unmock(); }

    @Test
    void completesArgumentsBeyondModuleNamesWithAbsoluteReplacementRanges() {
        manager.contributeCommand("content", LiteralArgumentBuilder.<CommandSourceStack>literal("give")
            .then(RequiredArgumentBuilder.<CommandSourceStack, String>argument("player", StringArgumentType.word())
                .suggests((ctx, builder) -> builder.suggest("Target").buildFuture())
                .then(RequiredArgumentBuilder.<CommandSourceStack, String>argument("item", StringArgumentType.word())
                    .suggests((ctx, builder) -> builder.suggest("theatron:altar").buildFuture()))));
        assertEquals(List.of("Target"), texts(complete("theatron give ")));
        String input = "theatron give Target theatron:a";
        Suggestions items = complete(input);
        assertEquals(List.of("theatron:altar"), texts(items));
        assertEquals("theatron give Target theatron:altar", items.getList().getFirst().apply(input));
        assertEquals("theatron give Target ".length(), items.getRange().getStart());
    }

    @Test
    void completesNestedLiteralsPrefixesAndCursorBeforeEndOfInput() {
        manager.contributeCommand("quest", LiteralArgumentBuilder.<CommandSourceStack>literal("quest")
            .then(LiteralArgumentBuilder.<CommandSourceStack>literal("start"))
            .then(LiteralArgumentBuilder.<CommandSourceStack>literal("stop")));
        manager.contributeCommand("hud", LiteralArgumentBuilder.<CommandSourceStack>literal("hud")
            .then(LiteralArgumentBuilder.<CommandSourceStack>literal("show")));
        assertEquals(List.of("hud"), texts(complete("theatron h")));
        assertTrue(texts(complete("theatron unknown")).isEmpty());
        assertEquals(List.of("show"), texts(complete("theatron hud ")));
        assertEquals(List.of("start", "stop"), texts(complete("theatron quest st")));
        String input = "theatron quest st ignored";
        Suggestions suggestions = commands.getCompletionSuggestions(commands.parse(input, source), "theatron quest st".length()).join();
        assertEquals(List.of("start", "stop"), texts(suggestions));
        assertEquals("theatron quest start ignored", suggestions.getList().getFirst().apply(input));
    }

    @Test
    void revokedAndUnauthorizedContributionsAreNotSuggested() {
        var registration = manager.contributeCommand("hud", LiteralArgumentBuilder.<CommandSourceStack>literal("hud")
            .then(LiteralArgumentBuilder.<CommandSourceStack>literal("show"))
            .then(LiteralArgumentBuilder.<CommandSourceStack>literal("restricted").requires(ignored -> false)));
        manager.contributeCommand("restricted", LiteralArgumentBuilder.<CommandSourceStack>literal("secret")
            .requires(ignored -> false));
        assertEquals(List.of("hud"), texts(complete("theatron ")));
        assertTrue(texts(complete("theatron secret ")).isEmpty());
        assertEquals(List.of("show"), texts(complete("theatron hud ")));
        registration.close();
        assertTrue(texts(complete("theatron ")).isEmpty());
        assertTrue(texts(complete("theatron hud ")).isEmpty());
    }

    private Suggestions complete(String input) {
        return commands.getCompletionSuggestions(commands.parse(input, source)).join();
    }
    private static List<String> texts(Suggestions suggestions) {
        return suggestions.getList().stream().map(suggestion -> suggestion.getText()).toList();
    }
}
