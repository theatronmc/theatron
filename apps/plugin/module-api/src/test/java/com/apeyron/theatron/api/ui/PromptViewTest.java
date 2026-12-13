package com.apeyron.theatron.api.ui;

import com.apeyron.theatron.api.conversation.ConversationText;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

final class PromptViewTest {
    @Test
    void choicesAreCopiedAndACallerCannotChangeAnOpenPrompt() {
        List<PromptView.Choice> choices = new ArrayList<>(List.of(new PromptView.Choice("a", "Yes", true)));
        PromptView view = new PromptView("p", "Ada", ConversationText.plain("Hi"), choices, false, null, null, null);

        choices.add(new PromptView.Choice("b", "No", true));

        assertEquals(1, view.choices().size());
        assertThrows(UnsupportedOperationException.class, () -> view.choices().add(null));
    }

    @Test
    void aContinueLabelExistsOnlyWithoutChoicesAndHintsDefaultToNone() {
        var withChoices = new PromptView("p", "Ada", ConversationText.plain("Hi"),
            List.of(new PromptView.Choice("a", "Yes", true)), false, "Continue", null, null);
        var plain = new PromptView("p", "Ada", ConversationText.plain("Hi"), List.of(), false, "Finish",
            new PromptView.Hints(true), null);

        assertNull(withChoices.continueLabel());
        assertEquals(PromptView.Hints.NONE, withChoices.hints());
        assertEquals("Finish", plain.continueLabel());
        assertTrue(plain.hints().revealGradually());
    }

    @Test
    void theContinueActionIsTheLabelAsAVerbForEveryRenderer() {
        assertEquals("finish", new PromptView("p", "Ada", ConversationText.plain("Hi"), List.of(), false, "Finish", null, null)
            .continueAction());
        assertEquals("continue", new PromptView("p", "Ada", ConversationText.plain("Hi"), List.of(), false, null, null, null)
            .continueAction());
    }

    @Test
    void plainTextKeepsLinesAndListsAndRefusesUnresolvedPlaceholders() {
        var none = ConversationText.Decorations.NONE;
        var text = new ConversationText(List.of(
            ConversationText.TextSegment.text("Ciao", none, null),
            new ConversationText.ListSegment(ConversationText.ListKind.ORDERED, List.of(
                List.of(ConversationText.TextSegment.text("uno", none, null)),
                List.of(ConversationText.TextSegment.text("due", none, null)))),
            ConversationText.TextSegment.text("fine", none, null)));
        assertEquals("Ciao\n1. uno\n2. due\nfine", text.toPlainText());
        assertEquals("a\nb", ConversationText.plain("a\nb").toPlainText());
        assertThrows(IllegalStateException.class, () -> new ConversationText(List.of(
            new ConversationText.ValueSegment(ConversationText.Value.NPC, none, null))).toPlainText());
    }

    @Test
    void theTraitCatalogIsTheFixedSetTheKnownPrimitivesNeed() {
        assertEquals(List.of(ViewerTrait.FORMS, ViewerTrait.DISPLAY_ENTITIES, ViewerTrait.CUSTOM_GLYPHS,
            ViewerTrait.SIDEBAR_BLANK_SCORES, ViewerTrait.JUMP_STRENGTH), List.of(ViewerTrait.values()));
    }
}
