package com.apeyron.theatron.module.ui;

import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.conversation.ConversationText;
import com.apeyron.theatron.api.ui.PromptAnswers;
import com.apeyron.theatron.api.ui.PromptHandle;
import com.apeyron.theatron.api.ui.PromptRenderer;
import com.apeyron.theatron.api.ui.PromptView;
import com.apeyron.theatron.api.ui.UiRenderers;
import com.apeyron.theatron.api.ui.ViewerTrait;
import org.bukkit.entity.Player;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.*;

final class UiServiceTest {
    private final FakeRenderer chat = new FakeRenderer("chat");
    private final UiService ui = new UiService(chat, Logger.getAnonymousLogger());

    @Test
    void theBaselineServesAViewerNoRendererMatches() {
        FakeRenderer forms = new FakeRenderer("forms");
        ui.contribute(forms, Set.of(ViewerTrait.FORMS), 100);

        ui.prompt(player(UUID.randomUUID()), view(), new RecordingAnswers());

        assertEquals(1, chat.opened.size());
        assertTrue(forms.opened.isEmpty());
    }

    @Test
    void theHighestPriorityRendererTheProfileSatisfiesWins() {
        FakeRenderer forms = new FakeRenderer("forms");
        FakeRenderer glyphs = new FakeRenderer("glyphs");
        FakeRenderer better = new FakeRenderer("better-forms");
        ui.contribute(glyphs, Set.of(ViewerTrait.CUSTOM_GLYPHS), 50);
        ui.contribute(forms, Set.of(ViewerTrait.FORMS), 100);
        ui.contribute(better, Set.of(ViewerTrait.FORMS, ViewerTrait.DISPLAY_ENTITIES), 200);
        Player java = player(UUID.randomUUID());
        Player bedrock = player(UUID.randomUUID());
        ui.contribute(bedrock, Set.of(ViewerTrait.FORMS),
            Set.of(ViewerTrait.DISPLAY_ENTITIES, ViewerTrait.CUSTOM_GLYPHS, ViewerTrait.SIDEBAR_BLANK_SCORES));

        ui.prompt(java, view(), new RecordingAnswers());
        ui.prompt(bedrock, view(), new RecordingAnswers());

        assertEquals(1, glyphs.opened.size());
        assertEquals(1, forms.opened.size());
        assertTrue(better.opened.isEmpty());
        assertTrue(chat.opened.isEmpty());
    }

    @Test
    void profileFactsAddRemoveAndEndWithTheirRegistrationOrTheViewersQuit() {
        UUID id = UUID.randomUUID();
        Player viewer = player(id);
        assertEquals(UiService.DEFAULT_TRAITS, ui.profile(id));

        Registration facts = ui.contribute(viewer, Set.of(ViewerTrait.FORMS), Set.of(ViewerTrait.CUSTOM_GLYPHS));
        assertEquals(EnumSet.of(ViewerTrait.FORMS, ViewerTrait.DISPLAY_ENTITIES, ViewerTrait.SIDEBAR_BLANK_SCORES,
            ViewerTrait.JUMP_STRENGTH),
            ui.profile(id));
        facts.close();
        assertEquals(UiService.DEFAULT_TRAITS, ui.profile(id));

        ui.contribute(viewer, Set.of(ViewerTrait.FORMS), Set.of());
        ui.forget(id);
        assertEquals(UiService.DEFAULT_TRAITS, ui.profile(id));
    }

    @Test
    void aRevokedRendererClosesItsPromptsAsUnavailableAndTheNextAskLandsOnTheBaseline() {
        FakeRenderer forms = new FakeRenderer("forms");
        Registration registration = ui.contribute(forms, Set.of(ViewerTrait.FORMS), 100);
        Player bedrock = player(UUID.randomUUID());
        ui.contribute(bedrock, Set.of(ViewerTrait.FORMS), Set.of());
        RecordingAnswers answers = new RecordingAnswers();
        PromptHandle handle = ui.prompt(bedrock, view(), answers);

        registration.close();
        handle.close();

        assertEquals(List.of(PromptAnswers.Reason.RENDERER_UNAVAILABLE), answers.closed);
        assertEquals(1, forms.closes);
        ui.prompt(bedrock, view(), new RecordingAnswers());
        assertEquals(1, chat.opened.size());
    }

    @Test
    void aRendererThatFailsToOpenFallsBackForThatPrompt() {
        PromptRenderer broken = (viewer, view, answers) -> { throw new IllegalStateException("form sender gone"); };
        ui.contribute(broken, Set.of(), 100);

        ui.prompt(player(UUID.randomUUID()), view(), new RecordingAnswers());

        assertEquals(1, chat.opened.size());
    }

    @Test
    void aRendererThatFailsToOpenNeverTakesTheBaselinesPromptDown() {
        PromptRenderer broken = (viewer, view, answers) -> { throw new IllegalStateException("no bubble today"); };
        ui.contribute(broken, Set.of(ViewerTrait.FORMS), 100);
        Player bedrock = player(UUID.randomUUID());
        RecordingAnswers first = new RecordingAnswers();
        ui.prompt(bedrock, view(), first);
        ui.contribute(bedrock, Set.of(ViewerTrait.FORMS), Set.of());

        ui.prompt(bedrock, view(), new RecordingAnswers());

        assertEquals(0, chat.closes);
        assertEquals(2, chat.opened.size());
        assertEquals(List.of(PromptAnswers.Reason.REPLACED), first.closed);
    }

    @Test
    void aBaselineThatFailsToOpenLeavesThePreviousPromptOpenToBeReplaced() {
        boolean[] failing = {false};
        FakeRenderer flaky = new FakeRenderer("chat") {
            @Override public PromptHandle open(Player viewer, PromptView view, PromptAnswers answers) {
                if (failing[0]) throw new IllegalStateException("chat transport gone");
                return super.open(viewer, view, answers);
            }
        };
        UiService service = new UiService(flaky, Logger.getAnonymousLogger());
        Player viewer = player(UUID.randomUUID());
        RecordingAnswers first = new RecordingAnswers();
        service.prompt(viewer, view(), first);

        failing[0] = true;
        assertThrows(IllegalStateException.class, () -> service.prompt(viewer, view(), new RecordingAnswers()));
        assertTrue(first.closed.isEmpty());

        failing[0] = false;
        service.prompt(viewer, view(), new RecordingAnswers());
        assertEquals(List.of(PromptAnswers.Reason.REPLACED), first.closed);
    }

    @Test
    void aNewPromptReplacesTheOldOneAndOnlyAnotherRendererTakesItsUiDown() {
        FakeRenderer forms = new FakeRenderer("forms");
        ui.contribute(forms, Set.of(ViewerTrait.FORMS), 100);
        UUID id = UUID.randomUUID();
        Player viewer = player(id);
        RecordingAnswers first = new RecordingAnswers();
        RecordingAnswers second = new RecordingAnswers();
        RecordingAnswers third = new RecordingAnswers();

        PromptHandle firstHandle = ui.prompt(viewer, view(), first);
        ui.prompt(viewer, view(), second);
        assertEquals(List.of(PromptAnswers.Reason.REPLACED), first.closed);
        assertEquals(0, chat.closes);

        Registration facts = ui.contribute(viewer, Set.of(ViewerTrait.FORMS), Set.of());
        ui.prompt(viewer, view(), third);
        assertEquals(List.of(PromptAnswers.Reason.REPLACED), second.closed);
        assertEquals(1, chat.closes);
        assertEquals(1, forms.opened.size());

        firstHandle.close();
        assertEquals(1, chat.closes);
        facts.close();
    }

    @Test
    void answersStopAtTheFirstEndAndTheFeaturesOwnCloseIsNeverAnswered() {
        RecordingAnswers answers = new RecordingAnswers();
        PromptHandle handle = ui.prompt(player(UUID.randomUUID()), view(), answers);
        PromptAnswers rendererSide = chat.answers.getLast();

        rendererSide.onChoose(1);
        handle.close();
        rendererSide.onChoose(0);
        rendererSide.onClosed(PromptAnswers.Reason.DISMISSED);

        assertEquals(List.of(1), answers.chosen);
        assertTrue(answers.closed.isEmpty());
        assertEquals(1, chat.closes);
    }

    @Test
    void aDismissalEndsThePromptOnceAndTheBaselinePriorityIsTheFloor() {
        RecordingAnswers answers = new RecordingAnswers();
        ui.prompt(player(UUID.randomUUID()), view(), answers);
        chat.answers.getLast().onClosed(PromptAnswers.Reason.DISMISSED);
        chat.answers.getLast().onClosed(PromptAnswers.Reason.DISMISSED);

        assertEquals(List.of(PromptAnswers.Reason.DISMISSED), answers.closed);
        assertEquals(0, UiRenderers.BASELINE_PRIORITY);
    }

    @Test
    void aRendererThatDeclinesThePromptIsSkippedForItAlone() {
        PromptRenderer bubble = new FakeRenderer("bubble") {
            @Override public boolean accepts(PromptView view) { return !view.acceptsReply(); }
        };
        ui.contribute(bubble, Set.of(), 100);
        Player viewer = player(UUID.randomUUID());

        ui.prompt(viewer, new PromptView("p", "Ada", ConversationText.plain("Say it"), List.of(), true, null, null, null),
            new RecordingAnswers());
        assertEquals(1, chat.opened.size());
        ui.prompt(viewer, view(), new RecordingAnswers());
        assertEquals(1, chat.opened.size());
        assertEquals(1, ((FakeRenderer) bubble).opened.size());
    }

    private static PromptView view() {
        return new PromptView("p", "Ada", ConversationText.plain("Ciao"), List.of(), false, "Continue", null, null);
    }

    private static Player player(UUID id) {
        return (Player) Proxy.newProxyInstance(Player.class.getClassLoader(), new Class<?>[] { Player.class },
            (proxy, method, args) -> switch (method.getName()) {
                case "getUniqueId" -> id;
                case "hashCode" -> id.hashCode();
                case "equals" -> proxy == args[0];
                default -> null;
            });
    }

    private static class FakeRenderer implements PromptRenderer {
        private final String name;
        private final List<PromptView> opened = new ArrayList<>();
        private final List<PromptAnswers> answers = new ArrayList<>();
        private int closes;

        private FakeRenderer(String name) { this.name = name; }

        @Override
        public PromptHandle open(Player viewer, PromptView view, PromptAnswers answers) {
            opened.add(view);
            this.answers.add(answers);
            return new PromptHandle() {
                @Override public void update(PromptView next) {}
                @Override public void close() { closes++; }
            };
        }

        @Override public String toString() { return name; }
    }

    private static final class RecordingAnswers implements PromptAnswers {
        private final List<Integer> chosen = new ArrayList<>();
        private final List<Reason> closed = new ArrayList<>();

        @Override public void onContinue() {}
        @Override public void onChoose(int index) { chosen.add(index); }
        @Override public void onReply(String text) {}
        @Override public void onClosed(Reason reason) { closed.add(reason); }
    }
}
