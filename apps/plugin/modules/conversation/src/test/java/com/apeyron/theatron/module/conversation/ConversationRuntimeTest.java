package com.apeyron.theatron.module.conversation;

import com.apeyron.theatron.api.conversation.ConversationAnchor;
import com.apeyron.theatron.api.conversation.ConversationActionExecutor;
import com.apeyron.theatron.api.conversation.ConversationText;
import com.apeyron.theatron.api.ui.PromptAnswers;
import com.apeyron.theatron.api.ui.PromptHandle;
import com.apeyron.theatron.api.ui.PromptView;
import com.apeyron.theatron.api.ui.Ui;
import com.apeyron.theatron.module.ui.ConversationTextRenderer;
import com.google.gson.JsonObject;
import org.bukkit.entity.Player;
import org.junit.jupiter.api.Test;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import net.kyori.adventure.text.format.TextDecoration;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;

import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.logging.Logger;
import com.apeyron.theatron.api.story.StoryValues;
import java.util.concurrent.CompletableFuture;

import static org.junit.jupiter.api.Assertions.*;

final class ConversationRuntimeTest {
    @Test void typedEffectWaitsForConfirmationAndReportsSessionInterruption() {
        var player = player(UUID.randomUUID()); var runtime = new ConversationRuntime(); var surface = new RecordingSurface();
        bind(runtime, surface); runtime.replaceAll(List.of(conversation()));
        var effects = new ConversationEffectsRuntime(runtime, id -> id.equals(player.getUniqueId()) ? player : null, () -> true);
        var position = new com.apeyron.theatron.api.world.WorldLocation(UUID.randomUUID(), 1.5, 65, -3.5, 0, 0);
        var request = new com.apeyron.theatron.api.conversation.ConversationEffectsContract.Request(player.getUniqueId(),
            new com.apeyron.theatron.api.runtime.RuntimeResourceReference("theatron:conversation", "conversation_ada"), "Ada", "actor:ada", position);
        var first = effects.submit(request).getCompletion().toCompletableFuture(); assertFalse(first.isDone());
        var frame = surface.frames.getLast(); assertEquals("actor:ada", frame.anchor().id());
        assertEquals(position.worldId(), frame.anchor().position().orElseThrow().worldId());
        assertTrue(runtime.choose(player, frame.sessionId(), frame.continueToken()));
        assertEquals(com.apeyron.theatron.api.conversation.ConversationEffectsContract.Result.COMPLETED, first.join());
        var replaced = effects.submit(request).getCompletion().toCompletableFuture();
        var replacement = effects.submit(request).getCompletion().toCompletableFuture();
        assertEquals(com.apeyron.theatron.api.conversation.ConversationEffectsContract.Result.INTERRUPTED, replaced.join());
        runtime.clear(player);
        assertEquals(com.apeyron.theatron.api.conversation.ConversationEffectsContract.Result.INTERRUPTED, replacement.join());
        var shutdown = effects.submit(request).getCompletion().toCompletableFuture(); effects.close(); runtime.clearAll();
        assertEquals(com.apeyron.theatron.api.conversation.ConversationEffectsContract.Result.INTERRUPTED, shutdown.join());
        assertThrows(IllegalStateException.class, () -> effects.submit(request));
        var missingPlayer = new ConversationEffectsRuntime(runtime, id -> null, () -> true);
        assertEquals(com.apeyron.theatron.api.conversation.ConversationEffectsContract.Result.REJECTED, missingPlayer.submit(request).getCompletion().toCompletableFuture().join());
    }

    @Test
    void unavailableConversationUsesAFormattedEnglishError() {
        List<Component> messages = new ArrayList<>();
        Player player = recordingPlayer(UUID.randomUUID(), messages);
        ConversationRuntime runtime = new ConversationRuntime();

        assertFalse(runtime.open(player, "missing", "Missing", anchor("npc_ada")));

        assertEquals(1, messages.size());
        Component message = messages.getFirst();
        assertEquals("✖ This conversation is unavailable.",
            PlainTextComponentSerializer.plainText().serialize(message));
        assertEquals(NamedTextColor.RED, message.color());
        assertTrue(message.hasDecoration(TextDecoration.BOLD));
    }

    @Test
    void keepsTerminalMessageOpenUntilThePlayerConfirmsIt() {
        UUID playerId = UUID.randomUUID();
        Player player = player(playerId);
        ConversationRuntime runtime = new ConversationRuntime();
        RecordingSurface surface = new RecordingSurface();
        bind(runtime, surface);
        runtime.replaceAll(List.of(conversation()));

        assertTrue(runtime.open(player, "conversation_ada", "Ada", anchor("npc_ada")));
        RecordingSurface.Frame frame = surface.frames.getFirst();

        assertTrue(frame.terminal());
        assertEquals(ConversationRuntime.CONTINUE_TOKEN, frame.continueToken());
        assertTrue(runtime.choose(player, frame.sessionId(), frame.continueToken()));
        assertEquals(1, surface.clears);
    }

    @Test
    void runtimeReplacementClearsEveryVisibleConversationWithoutADeadline() {
        Player player = player(UUID.randomUUID());
        ConversationRuntime runtime = new ConversationRuntime();
        RecordingSurface surface = new RecordingSurface();
        bind(runtime, surface);
        runtime.replaceAll(List.of(conversation()));
        runtime.open(player, "conversation_ada", "Ada", anchor("npc_ada"));

        runtime.replaceAll(List.of(conversation()));

        // The surface's global clearAll is gone with the surface: the one visible line's prompt is closed.
        assertEquals(1, surface.clears);
    }

    @Test
    void surfaceInterruptionDeletesTheTraversalSession() {
        Player player = player(UUID.randomUUID());
        ConversationRuntime runtime = new ConversationRuntime();
        RecordingSurface surface = new RecordingSurface();
        bind(runtime, surface);
        runtime.replaceAll(List.of(conversation()));
        runtime.open(player, "conversation_ada", "Ada", anchor("npc_ada"));

        surface.closeHandler.close(player);

        assertFalse(runtime.choose(player, ConversationRuntime.CONTINUE_TOKEN));
    }

    @Test
    void completionCallbackRunsOnlyWhenConversationReachesTheTerminalChoice() {
        Player player = player(UUID.randomUUID());
        ConversationRuntime runtime = new ConversationRuntime();
        RecordingSurface surface = new RecordingSurface();
        int[] completions = {0};
        bind(runtime, surface);
        runtime.replaceAll(List.of(conversation()));
        runtime.openAndThen(player, "conversation_ada", "Ada", anchor("npc_ada"), () -> completions[0]++);
        RecordingSurface.Frame frame = surface.frames.getFirst();

        assertTrue(runtime.choose(player, frame.sessionId(), frame.continueToken()));

        assertEquals(1, completions[0]);
    }

    @Test
    void manualCloseDoesNotRunCompletionCallback() {
        Player player = player(UUID.randomUUID());
        ConversationRuntime runtime = new ConversationRuntime();
        RecordingSurface surface = new RecordingSurface();
        int[] completions = {0};
        bind(runtime, surface);
        runtime.replaceAll(List.of(conversation()));
        runtime.openAndThen(player, "conversation_ada", "Ada", anchor("npc_ada"), () -> completions[0]++);

        surface.closeHandler.close(player);

        assertEquals(0, completions[0]);
    }

    @Test
    void failedActionNotifiesTheFlowContinuationAsFailure() {
        Player player = player(UUID.randomUUID());
        ConversationRuntime runtime = new ConversationRuntime(Logger.getAnonymousLogger(), () ->
            (target, conversationKey, nodeId, speakerKey, compiledAction) -> CompletableFuture.completedFuture(false));
        RecordingSurface surface = new RecordingSurface();
        int[] successes = {0};
        int[] failures = {0};
        bind(runtime, surface);
        runtime.replaceAll(List.of(conversationWithAction()));
        runtime.openAndThen(player, "conversation_ada", "Ada", anchor("npc_ada"),
            () -> successes[0]++, () -> failures[0]++);

        assertTrue(runtime.choose(player, surface.frames.getFirst().sessionId(), ConversationRuntime.CONTINUE_TOKEN));

        assertEquals(0, successes[0]);
        assertEquals(1, failures[0]);
        assertFalse(runtime.choose(player, ConversationRuntime.CONTINUE_TOKEN));
    }

    @Test
    void executesLinearActionBeforeRenderingTheNextMessage() {
        Player player = player(UUID.randomUUID());
        List<String> actions = new ArrayList<>();
        ConversationActionExecutor executor = (target, conversationKey, nodeId, speakerKey, compiledAction) -> {
            actions.add(conversationKey + ":" + nodeId + ":" + speakerKey + ":" + compiledAction.root());
            return CompletableFuture.completedFuture(true);
        };
        ConversationRuntime runtime = new ConversationRuntime(Logger.getAnonymousLogger(), () -> executor);
        RecordingSurface surface = new RecordingSurface();
        bind(runtime, surface);
        runtime.replaceAll(List.of(conversationWithAction()));
        runtime.open(player, "conversation_ada", "Ada", anchor("npc_ada"));

        RecordingSurface.Frame firstFrame = surface.frames.getFirst();
        assertEquals(ConversationRuntime.CONTINUE_TOKEN, firstFrame.continueToken());
        assertTrue(runtime.choose(player, firstFrame.sessionId(), firstFrame.continueToken()));

        // The action program runs with the session speaker, the anchor the Conversation already knows.
        assertEquals(List.of("conversation_ada:action_sound:npc_ada:" + compiledAction().root()), actions);
        assertEquals("Fatto", ((ConversationText.TextSegment) surface.frames.getLast().text()
            .segments().getFirst()).text());
    }

    @Test
    void waitsForAnAsynchronousActionBeforeAdvancingExactlyOnce() {
        Player player = player(UUID.randomUUID());
        CompletableFuture<Boolean> action = new CompletableFuture<>();
        ConversationRuntime runtime = new ConversationRuntime(Logger.getAnonymousLogger(), () ->
            (target, conversationKey, nodeId, speakerKey, compiledAction) -> action);
        RecordingSurface surface = new RecordingSurface();
        int[] successes = {0};
        int[] failures = {0};
        bind(runtime, surface);
        runtime.replaceAll(List.of(conversationWithAction()));
        runtime.openAndThen(player, "conversation_ada", "Ada", anchor("npc_ada"),
            () -> successes[0]++, () -> failures[0]++);

        RecordingSurface.Frame first = surface.frames.getFirst();
        assertTrue(runtime.choose(player, first.sessionId(), first.continueToken()));
        assertFalse(runtime.choose(player, first.sessionId(), first.continueToken()));
        assertEquals(1, surface.frames.size());
        assertEquals(0, surface.clears);
        assertEquals(0, failures[0]);

        action.complete(true);
        action.complete(true);

        assertEquals(2, surface.frames.size());
        assertEquals(0, failures[0]);
        assertEquals(0, successes[0]);
    }

    @Test
    void showsEveryReplyWithoutReadingStoryValues() {
        UUID playerId = UUID.randomUUID();
        Player player = player(playerId);
        StoryValues story = new StoryValues() {
            @Override public Optional<ValueSnapshot> valueFor(UUID ignored, String key) { throw new AssertionError("Replies must not read Story State"); }
        };
        ConversationRuntime runtime = new ConversationRuntime(Logger.getAnonymousLogger(), () -> null, () -> story);
        RecordingSurface surface = new RecordingSurface(); bind(runtime, surface);
        ConversationDefinition.Node root = new ConversationDefinition.Node("root", "message", "Choose");
        ConversationDefinition.Node first = reply("first");
        ConversationDefinition.Node second = reply("second");
        runtime.replaceAll(List.of(new ConversationDefinition("conditional", "conditional", "Guide", "root",
            java.util.Map.of("root", root, "first", first, "second", second),
            java.util.Map.of("root", List.of("first", "second")))));

        assertTrue(runtime.open(player, "conditional", "Guide", anchor("guide")));
        RecordingSurface.Frame frame = surface.frames.getFirst();
        assertEquals(List.of("first", "second"), frame.choices().stream().map(RecordingSurface.Choice::token).toList());
        assertTrue(frame.choices().getFirst().enabled());
        assertTrue(runtime.choose(player, frame.sessionId(), "first"));
    }

    @Test
    void branchesOnceFromCurrentStateAndNeverTreatsEvaluationFailureAsFalse() {
        for (Boolean value : new Boolean[] {true, false, null}) {
            Player player = player(UUID.randomUUID());
            int[] reads = {0};
            StoryValues story = new StoryValues() {
                @Override public Optional<ValueSnapshot> valueFor(UUID ignored, String key) {
                    reads[0]++;
                    if (value == null) throw new IllegalStateException("unavailable");
                    return Optional.of(new ValueSnapshot(new BooleanValue(value), 0));
                }
            };
            ConversationRuntime runtime = new ConversationRuntime(Logger.getAnonymousLogger(), () -> null, () -> story);
            RecordingSurface surface = new RecordingSurface(); bind(runtime, surface);
            var root = new ConversationDefinition.Node("root", "message", "Choose");
            var gate = new ConversationDefinition.Node("gate", "condition", null, null, condition("story:show"));
            var yes = new ConversationDefinition.Node("yes", "message", "Yes");
            var no = new ConversationDefinition.Node("no", "message", "No");
            runtime.replaceAll(List.of(new ConversationDefinition("branch", "branch", "Guide", "root",
                java.util.Map.of("root", root, "gate", gate, "yes", yes, "no", no),
                java.util.Map.of("root", List.of("gate"), "gate", List.of("yes", "no")),
                java.util.Map.of("gate", java.util.Map.of("true", "yes", "false", "no")))));
            assertTrue(runtime.open(player, "branch", "Guide", anchor("guide")));
            var frame = surface.frames.getFirst();
            assertEquals(ConversationRuntime.CONTINUE_TOKEN, frame.continueToken());
            assertTrue(runtime.choose(player, frame.sessionId(), frame.continueToken()));
            assertEquals(value == null ? 1 : 2, reads[0]); // codec reads the type, evaluator reads the value
            assertEquals(value == null ? 1 : 2, surface.frames.size());
            if (value != null) assertEquals(value ? "Yes" : "No", ((ConversationText.TextSegment) surface.frames.getLast().text().segments().getFirst()).text());
            assertFalse(runtime.choose(player, frame.sessionId(), "gate"));
        }
    }

    @Test
    void waitsForActionCommitBeforeReadingConditionAndIgnoresRepeatedSelection() {
        Player player = player(UUID.randomUUID());
        boolean[] committed = {false};
        CompletableFuture<Boolean> pending = new CompletableFuture<>();
        StoryValues story = new StoryValues() {
            @Override public Optional<ValueSnapshot> valueFor(UUID ignored, String key) { return Optional.of(new ValueSnapshot(new BooleanValue(committed[0]), 0)); }
        };
        int[] actions = {0};
        ConversationRuntime runtime = new ConversationRuntime(Logger.getAnonymousLogger(), () -> (target, key, id, speakerKey, compiledAction) -> { actions[0]++; return pending; }, () -> story);
        RecordingSurface surface = new RecordingSurface(); bind(runtime, surface);
        var root = new ConversationDefinition.Node("root", "message", "Start");
        var action = new ConversationDefinition.Node("set", "action", "", compiledAction());
        var gate = new ConversationDefinition.Node("gate", "condition", null, null, condition("story:show"));
        var yes = new ConversationDefinition.Node("yes", "message", "Yes");
        runtime.replaceAll(List.of(new ConversationDefinition("branch", "branch", "Guide", "root",
            java.util.Map.of("root", root, "set", action, "gate", gate, "yes", yes),
            java.util.Map.of("root", List.of("set"), "set", List.of("gate"), "gate", List.of("yes")),
            java.util.Map.of("gate", java.util.Map.of("true", "yes")))));
        runtime.open(player, "branch", "Guide", anchor("guide"));
        var frame = surface.frames.getFirst();
        assertTrue(runtime.choose(player, frame.sessionId(), frame.continueToken()));
        assertFalse(runtime.choose(player, frame.sessionId(), frame.continueToken()));
        assertEquals(1, actions[0]); assertEquals(1, surface.frames.size());
        committed[0] = true; pending.complete(true);
        assertEquals(2, surface.frames.size());
        assertEquals("Yes", ((ConversationText.TextSegment) surface.frames.getLast().text().segments().getFirst()).text());
    }

    @Test
    void resolvesConversationPlaceholdersInMessagesAndRepliesBeforeTheSurface() {
        Player player = player(UUID.randomUUID());
        ConversationRuntime runtime = new ConversationRuntime();
        RecordingSurface surface = new RecordingSurface(); bind(runtime, surface);
        var bold = new ConversationText.Decorations(true, false, false, false);
        var root = new ConversationDefinition.Node("root", "message", new ConversationText(List.of(
            ConversationText.TextSegment.text("Ciao ", bold, null),
            new ConversationText.ValueSegment(ConversationText.Value.PLAYER, bold, null),
            new ConversationText.ListSegment(ConversationText.ListKind.UNORDERED, List.of(List.of(
                new ConversationText.ValueSegment(ConversationText.Value.NPC, ConversationText.Decorations.NONE, null)))))),
            null, null);
        var thanks = new ConversationDefinition.Node("thanks", "reply", new ConversationText(List.of(
            ConversationText.TextSegment.text("Grazie, ", ConversationText.Decorations.NONE, null),
            new ConversationText.ValueSegment(ConversationText.Value.NPC, ConversationText.Decorations.NONE, null))),
            null, null);
        runtime.replaceAll(List.of(new ConversationDefinition("greet", "greet", "Guida", "root",
            java.util.Map.of("root", root, "thanks", thanks), java.util.Map.of("root", List.of("thanks")))));

        assertTrue(runtime.open(player, "greet", "<red>Ada</red>", anchor("ada")));
        var frame = surface.frames.getFirst();
        // The value rejoins its prose: one formatting run reaches the surface as one segment.
        assertEquals(ConversationText.TextSegment.text("Ciao Steve", bold, null), frame.text().segments().getFirst());
        var list = (ConversationText.ListSegment) frame.text().segments().get(1);
        // The speaker name reaches the surface as prose, which the renderer escapes like authored text.
        assertEquals("<red>Ada</red>", ((ConversationText.TextSegment) list.items().getFirst().getFirst()).text());
        assertEquals("Grazie, <red>Ada</red>", frame.choices().getFirst().text());

        runtime.clear(player);
        assertTrue(runtime.open(player, "greet", " ", anchor("ada")));
        assertEquals("Grazie, Guida", surface.frames.getLast().choices().getFirst().text());
    }

    @Test
    void resolvesStoryValuesForTheConversingPlayerWhenTheFrameIsBuilt() {
        UUID ada = UUID.randomUUID(), bea = UUID.randomUUID();
        java.util.Map<String, StoryValues.Value> values = new java.util.HashMap<>(java.util.Map.of(
            "story:coins", new StoryValues.IntegerValue(3), "story:pot", new StoryValues.DecimalValue("12.5")));
        StoryValues story = new StoryValues() {
            @Override public Optional<ValueSnapshot> valueFor(UUID player, String key) {
                if (key.equals("story:coins")) return Optional.of(new ValueSnapshot(new IntegerValue(player.equals(ada) ? 3 : 7), 0));
                return Optional.ofNullable(values.get(key)).map(value -> new ValueSnapshot(value, 0));
            }
            @Override public Value externalValue(UUID player, String key) {
                if (key.equals("ext:rank")) return new EnumValue("<red>boss</red>");
                throw new IllegalStateException("unavailable");
            }
        };
        ConversationRuntime runtime = new ConversationRuntime(Logger.getAnonymousLogger(), () -> null, () -> story);
        RecordingSurface surface = new RecordingSurface(); bind(runtime, surface);
        var bold = new ConversationText.Decorations(true, false, false, false);
        var root = new ConversationDefinition.Node("root", "message", new ConversationText(List.of(
            ConversationText.TextSegment.text("Hai ", bold, null),
            new ConversationText.StoryValueSegment(ConversationText.StoryRef.VARIABLE, "story:coins", bold, null),
            ConversationText.TextSegment.text(" monete, piatto ", ConversationText.Decorations.NONE, null),
            new ConversationText.StoryValueSegment(ConversationText.StoryRef.VARIABLE, "story:pot", ConversationText.Decorations.NONE, null),
            new ConversationText.StoryValueSegment(ConversationText.StoryRef.VARIABLE, "story:missing", ConversationText.Decorations.NONE, null),
            ConversationText.TextSegment.text(" ", ConversationText.Decorations.NONE, null),
            new ConversationText.StoryValueSegment(ConversationText.StoryRef.EXTERNAL, "ext:rank", ConversationText.Decorations.NONE, null))),
            null, null);
        var pay = new ConversationDefinition.Node("pay", "reply", new ConversationText(List.of(
            ConversationText.TextSegment.text("Paga ", ConversationText.Decorations.NONE, null),
            new ConversationText.StoryValueSegment(ConversationText.StoryRef.EXTERNAL, "ext:offline", ConversationText.Decorations.NONE, null))),
            null, null);
        runtime.replaceAll(List.of(new ConversationDefinition("shop", "shop", "Guida", "root",
            java.util.Map.of("root", root, "pay", pay), java.util.Map.of("root", List.of("pay")))));

        assertTrue(runtime.open(player(ada), "shop", "Ada", anchor("ada")));
        assertTrue(runtime.open(player(bea), "shop", "Ada", anchor("ada")));
        var first = surface.frames.get(0).text().segments(); var second = surface.frames.get(1).text().segments();
        // Player scope is per viewer, server scope is shared; the value keeps its prose formatting.
        assertEquals(ConversationText.TextSegment.text("Hai 3", bold, null), first.getFirst());
        assertEquals(ConversationText.TextSegment.text("Hai 7", bold, null), second.getFirst());
        // A missing value renders empty and an unresolved External Value its `0` default.
        assertEquals(" monete, piatto 12.5 <red>boss</red>", ((ConversationText.TextSegment) first.get(1)).text());
        assertEquals("Paga 0", surface.frames.get(1).choices().getFirst().text());
        // A value is prose: the renderer escapes it like authored text, never parsing MiniMessage.
        assertEquals("Hai 3 monete, piatto 12.5 <red>boss</red>", PlainTextComponentSerializer.plainText()
            .serialize(new ConversationTextRenderer().render(surface.frames.get(0).text())));

        values.put("story:pot", new StoryValues.DecimalValue("13"));
        runtime.clear(player(ada));
        assertTrue(runtime.open(player(ada), "shop", "Ada", anchor("ada")));
        assertEquals(" monete, piatto 13 <red>boss</red>", ((ConversationText.TextSegment) surface.frames.getLast().text().segments().get(1)).text());
    }

    private static ConversationDefinition.Node reply(String id) {
        return new ConversationDefinition.Node(id, "reply", id);
    }

    private static JsonObject condition(String key) {
        JsonObject raw = new JsonObject(); raw.addProperty("op", "eq");
        JsonObject left = new JsonObject(); left.addProperty("kind", "variable"); left.addProperty("variableKey", key); raw.add("left", left);
        JsonObject right = new JsonObject(); right.addProperty("kind", "literal"); right.addProperty("value", true); raw.add("right", right); return raw;
    }

    private static ConversationDefinition conversation() {
        ConversationDefinition.Node root = new ConversationDefinition.Node("root", "message", "Ciao");
        return new ConversationDefinition("conversation_ada", "conversation_ada", "Ada", "root",
            java.util.Map.of("root", root), java.util.Map.of());
    }

    private static ConversationDefinition conversationWithAction() {
        JsonObject config = new JsonObject();
        config.addProperty("soundKey", "minecraft:entity.experience_orb.pickup");
        config.addProperty("volume", 1);
        config.addProperty("pitch", 1);
        ConversationDefinition.Node root = new ConversationDefinition.Node("root", "message", "Ciao");
        ConversationDefinition.Node action = new ConversationDefinition.Node(
            "action_sound", "action", "", compiledAction());
        ConversationDefinition.Node done = new ConversationDefinition.Node("done", "message", "Fatto");
        return new ConversationDefinition("conversation_ada", "conversation_ada", "Ada", "root",
            java.util.Map.of("root", root, "action_sound", action, "done", done),
            java.util.Map.of("root", List.of("action_sound"), "action_sound", List.of("done")));
    }

    static ConversationAnchor anchor(String id) {
        return new ConversationAnchor() {
            @Override public String id() { return id; }
            @Override public Optional<Position> position() { return Optional.empty(); }
        };
    }

    private static ConversationActionExecutor.Action compiledAction() {
        return new ConversationActionExecutor.Action("module:conversation/" + "a".repeat(64) + "/" + "c".repeat(64), "called" + "b".repeat(24), ConversationActionExecutor.RewardMode.ALWAYS, 0);
    }

    static Player player(UUID id) {
        return recordingPlayer(id, new ArrayList<>());
    }

    private static Player recordingPlayer(UUID id, List<Component> messages) {
        return (Player) Proxy.newProxyInstance(Player.class.getClassLoader(), new Class<?>[] { Player.class },
            (proxy, method, args) -> switch (method.getName()) {
                case "getUniqueId" -> id;
                case "getName" -> "Steve";
                case "isOnline" -> true;
                case "sendMessage" -> {
                    if (args != null && args.length > 0 && args[0] instanceof Component component) {
                        messages.add(component);
                    }
                    yield null;
                }
                default -> null;
            });
    }

    /** Wiring: the Prompt's views as today's frames, so the assertions read as they always did. */
    static void bind(ConversationRuntime runtime, RecordingSurface surface) {
        runtime.bindUi(surface);
    }

    static final class RecordingSurface implements Ui {
        record Frame(String sessionId, ConversationAnchor anchor, String speaker, ConversationText text,
                     String continueToken, List<Choice> choices, boolean terminal, boolean acceptsChatInput) {}
        record Choice(String token, String text, boolean enabled) {}
        @FunctionalInterface interface CloseHandler { void close(Player player); }

        private final List<Frame> frames = new ArrayList<>();
        private final List<PromptAnswers> answers = new ArrayList<>();
        private int clears;
        private CloseHandler closeHandler;

        int clears() { return clears; }

        @Override public PromptHandle prompt(Player player, PromptView view, PromptAnswers answers) {
            frames.add(new Frame(view.promptId(), view.anchor(),
                view.speaker(), view.body(), view.continueLabel() == null ? "" : ConversationRuntime.CONTINUE_TOKEN,
                view.choices().stream().map(choice -> new Choice(choice.id(), choice.label(), choice.enabled())).toList(),
                ConversationRuntime.FINISH_LABEL.equals(view.continueLabel()), view.acceptsReply()));
            this.answers.add(answers);
            this.closeHandler = ignored -> answers.onClosed(PromptAnswers.Reason.DISMISSED);
            return new PromptHandle() {
                @Override public void update(PromptView next) {}
                @Override public void close() { clears++; }
            };
        }
    }
}
