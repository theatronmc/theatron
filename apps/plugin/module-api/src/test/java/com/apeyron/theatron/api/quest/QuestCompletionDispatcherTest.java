package com.apeyron.theatron.api.quest;

import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class QuestCompletionDispatcherTest {
    private static final UUID PLAYER = UUID.fromString("00000000-0000-0000-0000-000000000001");

    @Test
    void occurrenceIdentityIsStableAndIndependentFromPlanIdentity() {
        var first = QuestCompletionDispatcher.CompletionOccurrence.of(
            "story", PLAYER, "story:quest", 0);
        var second = QuestCompletionDispatcher.CompletionOccurrence.of(
            "story", PLAYER, "story:quest", 0);

        assertEquals(first.occurrenceId(), second.occurrenceId());
        assertEquals("story", first.storyNamespace());
        assertEquals(PLAYER, first.playerId());
        assertEquals("story:quest", first.questKey());
        assertEquals(0, first.cycle());
    }

    @Test
    void occurrenceRejectsNonOneShotOrMismatchedIdentities() {
        assertThrows(IllegalArgumentException.class, () ->
            QuestCompletionDispatcher.CompletionOccurrence.of("story", PLAYER, "story:quest", 1));

        assertThrows(IllegalArgumentException.class, () -> new QuestCompletionDispatcher.CompletionOccurrence(
            "not-the-derived-id", "story", PLAYER, "story:quest", 0));
    }

    @Test
    void planFreezesTypedActionsAndRecoveryClasses() {
        var actions = List.of(
            new QuestCompletionDispatcher.ActionDescriptor(
                "reward:item", "action.quest-reward-item",
                QuestCompletionDispatcher.RecoveryClass.DURABLE_AT_MOST_ONCE,
                "{\"amount\":1}"),
            new QuestCompletionDispatcher.ActionDescriptor(
                "presentation:message", "action.message",
                QuestCompletionDispatcher.RecoveryClass.EPHEMERAL,
                "{\"message\":\"Done\"}"));
        var capabilities = List.of("flow", "story-state");
        var plan = new QuestCompletionDispatcher.CompletionPlan(
            "plan:quest:v1", "story:quest", 1, "deployment-1",
            QuestCompletionDispatcher.CompletionPlan.contentHashFor(
                "plan:quest:v1", "story:quest", 1, "deployment-1", "{}", actions, capabilities),
            "{}", actions, capabilities);

        assertEquals(List.of("flow", "story-state"), plan.requiredCapabilities());
        assertEquals(1, plan.version());
        plan.requireCompatible();
        assertEquals(QuestCompletionDispatcher.RecoveryClass.DURABLE_AT_MOST_ONCE,
            plan.actions().getFirst().recoveryClass());
        assertThrows(UnsupportedOperationException.class, () -> plan.actions().add(null));
        assertThrows(UnsupportedOperationException.class, () -> plan.requiredCapabilities().add("other"));
    }

    @Test
    void planRejectsDuplicateActionKeys() {
        var action = new QuestCompletionDispatcher.ActionDescriptor(
            "same", "action.message", QuestCompletionDispatcher.RecoveryClass.EPHEMERAL, "{}");
        assertThrows(IllegalArgumentException.class, () -> new QuestCompletionDispatcher.CompletionPlan(
            "plan:quest:v1", "story:quest", 1, "deployment-1", "a".repeat(64), "{}", List.of(action, action), List.of()));
    }

    @Test
    void rejectsUnsupportedPlanVersionsAtTheCapabilityBoundary() {
        var plan = new QuestCompletionDispatcher.CompletionPlan(
            "plan:quest:v2", "story:quest", 2, "deployment-1", "a".repeat(64), "{}", List.of(), List.of());
        assertThrows(IllegalArgumentException.class, plan::requireCompatible);
    }

    @Test
    void capabilityIsProviderNeutralAndCarriesOneCommittedOccurrence() {
        QuestCompletionDispatcher dispatcher = completion ->
            CompletableFuture.completedFuture(QuestCompletionDispatcher.DispatchResult.ACCEPTED);
        var occurrence = QuestCompletionDispatcher.CompletionOccurrence.of("story", PLAYER, "story:quest", 0);
        var plan = new QuestCompletionDispatcher.CompletionPlan(
            "plan:quest:v1", "story:quest", 1, "deployment-1", "a".repeat(64), "{}", List.of(), List.of());

        var result = dispatcher.dispatch(new QuestCompletionDispatcher.CommittedCompletion(occurrence, plan))
            .toCompletableFuture().join();

        assertEquals(QuestCompletionDispatcher.DispatchResult.ACCEPTED, result);
        assertEquals("flow:quest-completion", QuestCompletionDispatcher.CAPABILITY.id());
        assertTrue(QuestCompletionDispatcher.CAPABILITY.type().isInstance(dispatcher));
    }
}
