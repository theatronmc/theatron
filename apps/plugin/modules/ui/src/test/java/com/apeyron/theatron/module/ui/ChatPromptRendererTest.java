package com.apeyron.theatron.module.ui;

import com.apeyron.theatron.api.conversation.ConversationText;
import com.apeyron.theatron.api.ui.PromptAnswers;
import com.apeyron.theatron.api.ui.PromptView;
import com.destroystokyo.paper.event.player.PlayerJumpEvent;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.bukkit.attribute.AttributeModifier;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

/** Moved from conversation's VanillaChatConversationSurfaceTest: same assertions, Prompt and input-router wiring. */
final class ChatPromptRendererTest {
    @Test
    void firstConfirmationCompletesTypingAndSecondSelectsTheInitialChoice() {
        RecordingTransport transport = new RecordingTransport();
        ChatPromptRenderer surface = new ChatPromptRenderer(transport, new PromptInputRouter(new RecordingJumpControl()), Runnable::run);
        Player player = player();
        List<String> selected = new ArrayList<>();
        List<PromptView.Choice> choices = List.of(
            new PromptView.Choice("one", "Prima", true),
            new PromptView.Choice("two", "Seconda", true)
        );
        surface.open(player, frame(choices), answers(choices, selected));

        assertTrue(surface.confirm(player));
        assertTrue(selected.isEmpty());
        assertTrue(surface.confirm(player));
        assertEquals(List.of("one"), selected);
    }

    @Test
    void choiceNavigationWrapsInBothDirections() {
        RecordingTransport transport = new RecordingTransport();
        ChatPromptRenderer surface = new ChatPromptRenderer(transport, new PromptInputRouter(new RecordingJumpControl()), Runnable::run);
        Player player = player();
        List<String> selected = new ArrayList<>();
        List<PromptView.Choice> choices = List.of(
            new PromptView.Choice("one", "Prima", true),
            new PromptView.Choice("two", "Seconda", true)
        );
        surface.open(player, frame(choices), answers(choices, selected));
        surface.confirm(player);

        assertTrue(surface.moveSelection(player, -1));
        surface.confirm(player);
        assertEquals(List.of("two"), selected);
    }

    @Test
    void consumesJumpAtHighestPriorityWhileAConversationIsActive() throws NoSuchMethodException {
        RecordingTransport transport = new RecordingTransport();
        // The jump mapping moved with Sprint 197.4 into the router every renderer shares.
        PromptInputRouter input = new PromptInputRouter(new RecordingJumpControl());
        ChatPromptRenderer surface = new ChatPromptRenderer(transport, input, Runnable::run);
        Player player = player();
        surface.open(player, frame(List.of()), answers(List.of(), new ArrayList<>()));
        PlayerJumpEvent event = new PlayerJumpEvent(player, null, null);

        input.onJump(event);

        EventHandler handler = PromptInputRouter.class
            .getMethod("onJump", PlayerJumpEvent.class)
            .getAnnotation(EventHandler.class);
        assertTrue(event.isCancelled());
        assertEquals(EventPriority.HIGHEST, handler.priority());
        assertTrue(handler.ignoreCancelled());
    }

    @Test
    void suppressesJumpWhileConversationIsActiveAndRestoresItOnClear() {
        RecordingTransport transport = new RecordingTransport();
        RecordingJumpControl jump = new RecordingJumpControl();
        ChatPromptRenderer surface = new ChatPromptRenderer(transport, new PromptInputRouter(jump), Runnable::run);
        Player player = player();

        var handle = surface.open(player, frame(List.of()), answers(List.of(), new ArrayList<>()));
        assertEquals(1, jump.suppressed);

        handle.close();

        assertEquals(1, jump.restored);
    }

    @Test
    void productionJumpModifierNearlyRemovesJumpStrength() {
        AttributeModifier modifier = BukkitJumpConfirmationControl.modifier();

        assertEquals(-0.999, modifier.getAmount());
        assertEquals(AttributeModifier.Operation.MULTIPLY_SCALAR_1, modifier.getOperation());
    }

    @Test
    void chatDialogueInstructionsAreClearEnglish() {
        RecordingTransport transport = new RecordingTransport();
        ChatPromptRenderer surface = new ChatPromptRenderer(transport, new PromptInputRouter(new RecordingJumpControl()), Runnable::run);
        Player player = player();
        List<PromptView.Choice> choices = List.of(
            new PromptView.Choice("one", "First", true),
            new PromptView.Choice("two", "Second", true)
        );
        surface.open(player, frame(choices), answers(choices, new ArrayList<>()));

        surface.confirm(player);

        String rendered = PlainTextComponentSerializer.plainText().serialize(transport.frames.getLast());
        assertTrue(rendered.contains("Scroll to choose · Press SPACE to confirm"));
        assertFalse(rendered.contains("Rotella"));
        assertFalse(rendered.contains("Premi"));
    }

    @Test
    void aViewerThatConfirmsWithAClickIsNeverToldToPressSpace() {
        RecordingTransport transport = new RecordingTransport();
        // A Bedrock client on the chat fallback: no jump strength, so the router confirms with a click or a tap.
        PromptInputRouter input = new PromptInputRouter(new RecordingJumpControl(), viewer -> false, () -> 0);
        ChatPromptRenderer surface = new ChatPromptRenderer(transport, input, Runnable::run);
        Player player = player();
        List<PromptView.Choice> choices = List.of(
            new PromptView.Choice("one", "First", true),
            new PromptView.Choice("two", "Second", true)
        );
        surface.open(player, frame(choices), answers(choices, new ArrayList<>()));
        surface.confirm(player);
        String rendered = plain(transport.frames.getLast());
        assertTrue(rendered.contains("Switch hotbar slot to choose · Click or tap to confirm"));
        assertFalse(rendered.contains("SPACE"));

        surface.open(player, view(List.of(), "Finish"), answers(List.of(), new ArrayList<>()));
        surface.confirm(player);
        rendered = plain(transport.frames.getLast());
        assertTrue(rendered.contains("Click or tap to finish"));
        assertFalse(rendered.contains("SPACE"));
    }

    // Prompt wiring, new with the move: the continue label, the replacement rule, update and interact.

    @Test
    void theContinueLabelReadsAsItAlwaysDidAndAConfirmedLineAnswersContinue() {
        RecordingTransport transport = new RecordingTransport();
        ChatPromptRenderer surface = new ChatPromptRenderer(transport, new PromptInputRouter(new RecordingJumpControl()), Runnable::run);
        Player player = player();
        List<String> selected = new ArrayList<>();
        surface.open(player, view(List.of(), "Finish"), answers(List.of(), selected));

        surface.confirm(player);
        assertTrue(plain(transport.frames.getLast()).contains("Press SPACE to finish"));
        surface.confirm(player);
        assertEquals(List.of("continue"), selected);

        surface.open(player, view(List.of(), null), answers(List.of(), selected));
        surface.confirm(player);
        assertTrue(plain(transport.frames.getLast()).contains("Press SPACE to continue"));
    }

    @Test
    void aNewPromptReplacesTheLineWithoutLeavingTheDialogueAndTheStaleHandleIsInert() {
        RecordingTransport transport = new RecordingTransport();
        RecordingJumpControl jump = new RecordingJumpControl();
        ChatPromptRenderer surface = new ChatPromptRenderer(transport, new PromptInputRouter(jump), Runnable::run);
        Player player = player();
        List<String> selected = new ArrayList<>();
        var first = surface.open(player, frame(List.of()), answers(List.of(), selected));
        var second = surface.open(player, frame(List.of()), answers(List.of(), selected));

        first.close();
        assertFalse(first.interact());
        assertEquals(1, transport.begins);
        assertEquals(0, transport.finishes);
        assertEquals(1, jump.suppressed);

        assertTrue(second.interact());
        assertTrue(second.interact());
        assertEquals(List.of("continue"), selected);
        second.close();
        assertEquals(1, transport.finishes);
        assertEquals(1, jump.restored);
    }

    @Test
    void anUpdateWithTheSameTextKeepsTypingAndANewTextRestartsIt() {
        RecordingTransport transport = new RecordingTransport();
        ChatPromptRenderer surface = new ChatPromptRenderer(transport, new PromptInputRouter(new RecordingJumpControl()), Runnable::run);
        Player player = player();
        var handle = surface.open(player, frame(List.of()), answers(List.of(), new ArrayList<>()));
        surface.confirm(player);
        assertTrue(plain(transport.frames.getLast()).contains("Ciao"));

        handle.update(frame(List.of()));
        assertTrue(plain(transport.frames.getLast()).contains("Ciao"));
        handle.update(new PromptView("session", "Ada", ConversationText.plain("Addio"), List.of(), false, "Continue",
            new PromptView.Hints(true), null));
        assertFalse(plain(transport.frames.getLast()).contains("Addio"));
    }

    private static String plain(Component component) {
        return PlainTextComponentSerializer.plainText().serialize(component);
    }

    private static PromptView frame(List<PromptView.Choice> choices) {
        return view(choices, "Continue");
    }

    private static PromptView view(List<PromptView.Choice> choices, String continueLabel) {
        return new PromptView("session", "Ada", ConversationText.plain("Ciao"), choices, false, continueLabel,
            new PromptView.Hints(true), null);
    }

    /** Records the answer as the token today's selection handler received. */
    private static PromptAnswers answers(List<PromptView.Choice> choices, List<String> selected) {
        return new PromptAnswers() {
            @Override public void onContinue() { selected.add("continue"); }
            @Override public void onChoose(int index) { selected.add(choices.get(index).id()); }
            @Override public void onReply(String text) { selected.add(text); }
            @Override public void onClosed(Reason reason) {}
        };
    }

    private static Player player() {
        UUID id = UUID.randomUUID();
        return (Player) Proxy.newProxyInstance(Player.class.getClassLoader(), new Class<?>[] { Player.class },
            (proxy, method, args) -> switch (method.getName()) {
                case "getUniqueId" -> id;
                default -> null;
            });
    }

    private static final class RecordingTransport implements ChatTransport {
        private int begins;
        private int finishes;
        private final List<Component> frames = new ArrayList<>();

        @Override public void begin(Player player) { begins++; }
        @Override public void display(Player player, Component dialogue) { frames.add(dialogue); }
        @Override public void finish(Player player) { finishes++; }
        @Override public void forget(Player player) {}
    }

    private static final class RecordingJumpControl implements JumpConfirmationControl {
        private int suppressed;
        private int restored;

        @Override public void suppress(Player player) { suppressed++; }
        @Override public void restore(Player player) { restored++; }
    }
}
