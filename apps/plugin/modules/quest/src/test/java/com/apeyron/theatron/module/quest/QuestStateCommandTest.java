package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.google.gson.JsonObject;
import com.mojang.brigadier.CommandDispatcher;
import com.mojang.brigadier.exceptions.CommandSyntaxException;
import io.papermc.paper.command.brigadier.CommandSourceStack;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.bukkit.command.CommandSender;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.*;

final class QuestStateCommandTest {
    @TempDir Path temporaryDirectory;

    @Test
    void gatesRecoveryCommandsAndRequiresExactNamespaceForPurge() throws Exception {
        String namespace = "4e8c847b-c0f5-43e8-8662-09ce9aca80ab";
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime state = new StoryStateRuntime(
                temporaryDirectory.resolve("story-state.sqlite"), executor, () -> false);
            JsonObject body = new JsonObject();
            body.addProperty("type", "boolean");
            body.addProperty("scope", "player");
            body.addProperty("initialValue", false);
            body.addProperty("variableKey", "story:active");
            body.addProperty("storyNamespace", namespace);
            var prepared = new QuestVariableMaterializer(state).prepare(
                RuntimeMaterializationContext.local(), List.of(new RuntimeResourceView(
                    "direct:component/story:active", "variable", 1, body, List.of("story-state"), List.of())));
            prepared.apply();
            prepared.publish();

            Path recovery = temporaryDirectory.resolve("recovery");
            CommandDispatcher<CommandSourceStack> commands = new CommandDispatcher<>();
            commands.register(new QuestStateCommand(state, recovery, Runnable::run).command());
            CommandSourceStack source = mock(CommandSourceStack.class);
            CommandSender sender = mock(CommandSender.class);
            when(source.getSender()).thenReturn(sender);

            when(sender.hasPermission("theatron.quest.state")).thenReturn(false);
            assertThrows(CommandSyntaxException.class,
                () -> commands.execute("quest state quarantine purge " + namespace, source));
            verify(sender, never()).sendMessage(any(net.kyori.adventure.text.Component.class));

            when(sender.hasPermission("theatron.quest.state")).thenReturn(true);
            assertEquals(1, commands.execute("quest state status", source));
            verify(sender, timeout(5_000)).sendMessage(componentContaining("ℹ Story State status"));
            verify(sender, timeout(5_000)).sendMessage(componentContaining("  Quarantined rows: 0"));
            verify(sender, timeout(5_000)).sendMessage(componentContaining("  Rewards authorized: 0"));
            assertEquals(1, commands.execute("quest state rewards", source));
            verify(sender, timeout(5_000)).sendMessage(componentContaining("ℹ Reward delivery status"));
            verify(sender, timeout(5_000)).sendMessage(componentContaining("  Authorized: 0"));
            assertEquals(1, commands.execute("quest state rewards receipt missing", source));
            verify(sender, timeout(5_000)).sendMessage(componentContaining("⚠ Reward receipt not found"));
            verify(sender, timeout(5_000)).sendMessage(componentContaining("  Receipt ID: missing"));
            String receiptId = "receipt-command-test";
            UUID playerId = UUID.randomUUID();
            insertAppliedReceipt(temporaryDirectory.resolve("story-state.sqlite"), namespace, receiptId, playerId);
            assertEquals(1, commands.execute("quest state rewards receipt " + receiptId, source));
            verify(sender, timeout(5_000)).sendMessage(componentContaining("ℹ Reward receipt"));
            verify(sender, timeout(5_000)).sendMessage(componentContaining("  Player: " + playerId));
            verify(sender, timeout(5_000)).sendMessage(componentContaining("  Outcome: applied"));
            assertEquals(1, commands.execute("quest state quarantine purge wrong", source));
            verify(sender, timeout(5_000)).sendMessage(componentContaining("✖ Story State operation failed"));

            assertEquals(1, commands.execute("quest state quarantine export", source));
            verify(sender, timeout(5_000)).sendMessage(componentContaining("✔ Quarantine exported"));
            verify(sender, timeout(5_000)).sendMessage(componentContaining("  Rows: 0"));
            verify(sender, timeout(5_000)).sendMessage(componentContaining("  File: "));
            try (var files = Files.list(recovery)) {
                assertEquals(1, files.filter(path -> path.getFileName().toString().endsWith(".jsonl")).count());
            }

            assertEquals(1, commands.execute("quest state quarantine purge " + namespace, source));
            verify(sender, timeout(5_000)).sendMessage(componentContaining("✔ Quarantine purged"));
            state.close();
        }
    }

    private static net.kyori.adventure.text.Component componentContaining(String text) {
        return argThat((net.kyori.adventure.text.Component message) ->
            PlainTextComponentSerializer.plainText().serialize(message).contains(text));
    }

    private static void insertAppliedReceipt(Path database, String namespace, String receiptId, UUID playerId)
        throws Exception {
        try (var connection = java.sql.DriverManager.getConnection("jdbc:sqlite:" + database);
             var statement = connection.prepareStatement("""
                 INSERT INTO quest_transition_receipts
                   (receipt_id,story_namespace,player_id,transition_key,delivery_policy,attempt_id,outcome,
                    quest_key,reward_key,reward_type,reward_order)
                 VALUES (?,?,?,?,?,?,?,?,?,?,?)
                 """)) {
            statement.setString(1, receiptId);
            statement.setString(2, namespace);
            statement.setString(3, playerId.toString());
            statement.setString(4, "story:quest\u001f0\u001freward:item");
            statement.setString(5, "at-most-once");
            statement.setString(6, "test-attempt");
            statement.setString(7, "applied");
            statement.setString(8, "story:quest");
            statement.setString(9, "reward:item");
            statement.setString(10, "item");
            statement.setInt(11, 0);
            statement.executeUpdate();
        }
    }

    private static final class TestExecutor implements AsyncExecutor, AutoCloseable {
        private final ExecutorService executor = Executors.newSingleThreadExecutor();
        @Override public void execute(Runnable task) { executor.execute(task); }
        @Override public void close() throws InterruptedException {
            executor.shutdownNow();
            executor.awaitTermination(5, TimeUnit.SECONDS);
        }
    }
}
