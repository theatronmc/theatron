package com.apeyron.theatron.module.bedrock;

import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.conversation.ConversationAnchor;
import com.apeyron.theatron.api.conversation.ConversationText;
import com.apeyron.theatron.api.ui.PromptAnswers;
import com.apeyron.theatron.api.ui.PromptHandle;
import com.apeyron.theatron.api.ui.PromptInput;
import com.apeyron.theatron.api.ui.PromptView;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.bukkit.Location;
import org.bukkit.World;
import org.bukkit.entity.Player;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

final class BubblePromptRendererTest {
    private final UUID worldId = UUID.randomUUID();
    private final World world = world(worldId);
    private final FakeBubbles bubbles = new FakeBubbles();
    private final List<Component> bars = new ArrayList<>();
    private final FakeInput input = new FakeInput();
    private final Player viewer = player(UUID.randomUUID());
    private final List<Player> clicks = new ArrayList<>();
    private final boolean[] touch = {true};
    private final BubblePromptRenderer renderer = new BubblePromptRenderer(bubbles, (player, bar) -> bars.add(bar), clicks::add,
        player -> touch[0], () -> input);
    private final List<String> answered = new ArrayList<>();
    private final Optional<ConversationAnchor.Position>[] npcAt = new Optional[] {Optional.empty()};

    BubblePromptRendererTest() {
        npcAt[0] = Optional.of(new ConversationAnchor.Position(worldId, 3, 64, 0));
    }

    @Test
    void theLineIsABubbleSentOnlyToTheViewerAboveTheSpeaker() {
        renderer.open(viewer, view("Ciao, viaggiatore.", List.of(), "Continue"), answers());

        assertEquals(1, bubbles.spawned.size());
        FakeBubbles.Bubble bubble = bubbles.spawned.getFirst();
        assertSame(viewer, bubble.viewer());
        assertEquals(new ConversationAnchor.Position(worldId, 3, 64 + BubblePromptRenderer.BUBBLE_HEIGHT, 0), bubble.at());
        assertEquals("«Ciao, viaggiatore.»", bubble.text());
        assertEquals("Tap to continue", lastBar());
    }

    @Test
    void theBubbleCarriesOnlyTheWordsInYellowAndEachNewLineClicksOnce() {
        String line = "word ".repeat(40).trim();
        renderer.open(viewer, view(line, List.of(), "Continue"), answers());
        Component first = bubbles.components.getFirst();
        assertEquals(NamedTextColor.YELLOW, first.color());
        assertFalse(bubbles.spawned.getFirst().text().contains("Ada"));
        assertTrue(bubbles.spawned.getFirst().text().startsWith("«"));
        assertEquals(List.of(viewer), clicks);

        tap();
        assertEquals(List.of(viewer), clicks, "turning a page is not a new line");

        renderer.open(viewer, view("Due", List.of(), "Continue"), answers());
        assertEquals(List.of(viewer, viewer), clicks);
    }

    @Test
    void aLongLineIsPagedAndATapTurnsThePagesBeforeItContinues() {
        String line = "word ".repeat(40).trim();
        renderer.open(viewer, view(line, List.of(), "Finish"), answers());
        int pages = BubblePromptRenderer.pages(line, BubblePromptRenderer.BUBBLE_WIDTH, BubblePromptRenderer.BUBBLE_LINES).size();
        assertTrue(pages > 1);
        assertTrue(bubbles.spawned.getFirst().text().endsWith("(1/" + pages + ")"));
        assertEquals("Tap to read on", lastBar());

        for (int page = 2; page <= pages; page++) {
            tap();
            assertTrue(bubbles.texts.getLast().endsWith("(" + page + "/" + pages + ")"));
        }
        assertTrue(answered.isEmpty());
        assertEquals("Tap to finish", lastBar());
        tap();
        assertEquals(List.of("continue"), answered);
    }

    @Test
    void choicesAreInTheActionBarAndTheHotbarAndATapChooseThem() {
        renderer.open(viewer, view("Cosa vuoi sapere?", List.of(
            new PromptView.Choice("map", "Ask about the map", true),
            new PromptView.Choice("mine", "Ask about the mine", true),
            new PromptView.Choice("bye", "Leave", true)), null), answers());
        assertEquals("◀ Ask about the map · 1/3 ▶", lastBar());

        assertTrue(input.controls.move(1));
        assertEquals("◀ Ask about the mine · 2/3 ▶", lastBar());
        assertTrue(input.controls.move(-1));
        assertTrue(input.controls.move(-1));
        assertEquals("◀ Leave · 3/3 ▶", lastBar());

        tap();
        assertEquals(List.of("choose:2"), answered);
    }

    @Test
    void aPromptWithoutASpeakerInTheWorldOrTakingAFreeReplyIsLeftToChat() {
        assertFalse(renderer.accepts(new PromptView("s", "Ada", ConversationText.plain("Ciao"), List.of(), false, "Continue",
            null, null)));
        assertFalse(renderer.accepts(new PromptView("s", "Ada", ConversationText.plain("?"), List.of(), true, null, null,
            view("?", List.of(), null).anchor())));
        assertTrue(renderer.accepts(view("Ciao", List.of(), "Continue")));
    }

    @Test
    void aSpeakerInAnotherWorldGetsNoBubble() {
        npcAt[0] = Optional.of(new ConversationAnchor.Position(UUID.randomUUID(), 3, 64, 0));
        renderer.open(viewer, view("Altrove", List.of(), "Continue"), answers());
        assertTrue(bubbles.spawned.isEmpty());
        assertTrue(clicks.isEmpty(), "no cue with nothing to look at");
        assertEquals("Tap to continue", lastBar());
    }

    @Test
    void aSpeakerThatDespawnsTakesTheBubbleWithItAndOneThatReturnsBringsItBack() {
        renderer.open(viewer, view("Ciao", List.of(), "Continue"), answers());
        int bubble = bubbles.spawned.getFirst().id();

        npcAt[0] = Optional.empty();
        renderer.tick();
        assertEquals(List.of(bubble), bubbles.removed);

        npcAt[0] = Optional.of(new ConversationAnchor.Position(worldId, 3, 64, 0));
        renderer.tick();
        assertEquals(2, bubbles.spawned.size());
    }

    @Test
    void theBubbleFollowsAMovingSpeaker() {
        renderer.open(viewer, view("Ciao", List.of(), "Continue"), answers());
        npcAt[0] = Optional.of(new ConversationAnchor.Position(worldId, 5, 64, 0));
        renderer.tick();
        assertEquals(1, bubbles.moves);
        renderer.tick();
        assertEquals(1, bubbles.moves);
    }

    @Test
    void theNextLineReusesTheBubbleAndClosingRemovesItAndReleasesTheControls() {
        renderer.open(viewer, view("Uno", List.of(), "Continue"), answers());
        PromptHandle second = renderer.open(viewer, view("Due", List.of(), "Continue"), answers());
        assertEquals(1, bubbles.spawned.size());
        assertEquals("«Due»", bubbles.texts.getLast());
        assertEquals(1, input.captures);

        tap();
        assertEquals(List.of("continue"), answered);

        second.close();
        assertEquals(List.of(bubbles.spawned.getFirst().id), bubbles.removed);
        assertEquals(1, input.released);
        assertEquals("", lastBar());
    }

    @Test
    void aRightClickReadsLikeATapAtMostOncePerTickAndNeverInTheLinesFirstTick() {
        String line = "word ".repeat(80).trim();
        assertTrue(pages(line) >= 3);
        PromptHandle handle = renderer.open(viewer, view(line, List.of(), "Continue"), answers());
        assertTrue(handle.interact());
        assertTrue(bubbles.spawned.getFirst().text().endsWith("(1/" + pages(line) + ")"));
        assertEquals(1, bubbles.texts.size());

        renderer.tick();
        assertTrue(handle.interact());
        assertTrue(handle.interact());
        assertEquals(2, bubbles.texts.size());
        assertTrue(bubbles.texts.getLast().contains("(2/"));

        renderer.tick();
        assertTrue(handle.interact());
        assertTrue(bubbles.texts.getLast().contains("(3/"));
        assertTrue(answered.isEmpty());
    }

    @Test
    void aClickConfirmsAtMostOncePerTickEvenTogetherWithARightClick() {
        String line = "word ".repeat(80).trim();
        PromptHandle handle = renderer.open(viewer, view(line, List.of(), "Continue"), answers());

        input.controls.confirm();
        assertEquals(1, bubbles.texts.size(), "not in the tick the line appeared");

        renderer.tick();
        input.controls.confirm();
        input.controls.confirm();
        handle.interact();
        assertEquals(2, bubbles.texts.size());
        assertTrue(bubbles.texts.getLast().contains("(2/"));
    }

    @Test
    void aBubbleThatFailsToOpenLeavesNothingBehindForChatToTakeOver() {
        bubbles.failing = true;
        assertThrows(IllegalStateException.class,
            () -> renderer.open(viewer, view("Ciao", List.of(), "Continue"), answers()));
        assertEquals(1, input.released, "the controls go back with the failed line");

        renderer.tick();
        assertTrue(answered.isEmpty(), "nothing is left on the viewer to fail again");
    }

    @Test
    void aBubbleThatFailsOnATickClosesOnlyItsPromptAndTheTickGoesOn() {
        npcAt[0] = Optional.of(new ConversationAnchor.Position(UUID.randomUUID(), 3, 64, 0));
        renderer.open(viewer, view("Ciao", List.of(), "Continue"), answers());
        bubbles.failing = true;
        npcAt[0] = Optional.of(new ConversationAnchor.Position(worldId, 3, 64, 0));

        assertDoesNotThrow(renderer::tick);
        assertEquals(List.of("closed:RENDERER_UNAVAILABLE"), answered);
        assertEquals(1, input.released);
        renderer.tick();
        assertEquals(1, answered.size(), "the failed prompt is closed once");
    }

    @Test
    void theHintSaysClickWhenTheViewerIsNotOnATouchScreen() {
        touch[0] = false;
        renderer.open(viewer, view("Ciao", List.of(), "Continue"), answers());
        assertEquals("Click to continue", lastBar());
    }

    /** A tap in a later tick than the line's first: the guard lets it through. */
    private void tap() {
        renderer.tick();
        input.controls.confirm();
    }

    private static int pages(String line) {
        return BubblePromptRenderer.pages(line, BubblePromptRenderer.BUBBLE_WIDTH, BubblePromptRenderer.BUBBLE_LINES).size();
    }

    private String lastBar() {
        return PlainTextComponentSerializer.plainText().serialize(bars.getLast());
    }

    private PromptView view(String text, List<PromptView.Choice> choices, String continueLabel) {
        ConversationAnchor anchor = new ConversationAnchor() {
            @Override public String id() { return "npc"; }
            @Override public Optional<Position> position() { return npcAt[0]; }
        };
        return new PromptView("s", "Ada", ConversationText.plain(text), choices, false, continueLabel,
            new PromptView.Hints(true), anchor);
    }

    private PromptAnswers answers() {
        return new PromptAnswers() {
            @Override public void onContinue() { answered.add("continue"); }
            @Override public void onChoose(int index) { answered.add("choose:" + index); }
            @Override public void onReply(String text) { answered.add("reply:" + text); }
            @Override public void onClosed(Reason reason) { answered.add("closed:" + reason); }
        };
    }

    private Player player(UUID id) {
        return (Player) Proxy.newProxyInstance(Player.class.getClassLoader(), new Class<?>[] { Player.class },
            (proxy, method, args) -> switch (method.getName()) {
                case "getUniqueId" -> id;
                case "isOnline" -> true;
                case "getLocation" -> new Location(world, 0, 64, 0);
                default -> null;
            });
    }

    private static World world(UUID id) {
        return (World) Proxy.newProxyInstance(World.class.getClassLoader(), new Class<?>[] { World.class },
            (proxy, method, args) -> "getUID".equals(method.getName()) ? id : null);
    }

    private static final class FakeBubbles implements BubblePromptRenderer.BubbleSink {
        record Bubble(int id, Player viewer, ConversationAnchor.Position at, String text) {}
        private final List<Bubble> spawned = new ArrayList<>();
        private final List<String> texts = new ArrayList<>();
        private final List<Component> components = new ArrayList<>();
        private final List<Integer> removed = new ArrayList<>();
        private int moves;
        private boolean failing;

        @Override public int spawn(Player viewer, ConversationAnchor.Position at, Component text) {
            if (failing) throw new IllegalStateException("send failed");
            spawned.add(new Bubble(spawned.size() + 1, viewer, at, plain(text)));
            text(viewer, spawned.size(), text);
            return spawned.size();
        }
        @Override public void text(Player viewer, int bubble, Component text) {
            components.add(text);
            texts.add(plain(text));
        }
        private static String plain(Component text) { return PlainTextComponentSerializer.plainText().serialize(text); }
        @Override public void move(Player viewer, int bubble, ConversationAnchor.Position at) { moves++; }
        @Override public void remove(Player viewer, int bubble) { removed.add(bubble); }
    }

    private static final class FakeInput implements PromptInput {
        private Controls controls;
        private int captures;
        private int released;

        @Override public Registration capture(Player viewer, Controls controls) {
            this.controls = controls;
            captures++;
            return () -> released++;
        }
    }
}
