package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anySet;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

final class QuestRewardMaterializerTest {
    @Test
    void materializesOrderedTypedActionsFromQuestV4CompletionPlan() throws Exception {
        QuestProjectionRuntime runtime = runtime();
        JsonObject body = baseQuest();
        body.add("completionPlan", plan(
            itemAction("reward:diamonds", "minecraft:diamond", 5),
            experienceAction("reward:xp", "levels", 3)));

        var prepared = new QuestMaterializer(runtime).prepare(
            QuestCompletionTestSupport.context(), List.of(resource(4, body)));
        prepared.apply();
        prepared.publish();
        assertEquals(java.util.Map.of(), runtime.definitions(), "no Quest activation before publication succeeds");
        prepared.afterPublish();

        var actions = runtime.definitions().get("story:quest").completionPlan().actions();
        QuestReward.Item first = assertInstanceOf(QuestReward.Item.class, QuestReward.fromAction(actions.get(0)));
        assertEquals("reward:diamonds", first.key());
        assertEquals("minecraft:diamond", first.itemKey());
        assertEquals(5, first.amount());
        QuestReward.Experience second = assertInstanceOf(QuestReward.Experience.class, QuestReward.fromAction(actions.get(1)));
        assertEquals(QuestReward.ExperienceMode.LEVELS, second.mode());
        assertEquals(3, second.amount());
        assertEquals("plan:story:quest", runtime.definitions().get("story:quest").completionPlan().planId());
    }

    @Test
    void rejectedPublicationNeverActivatesCandidateQuests() throws Exception {
        var runtime = runtime();
        var prepared = new QuestMaterializer(runtime).prepare(QuestCompletionTestSupport.context(), List.of(resource(4, baseQuest())));
        prepared.apply(); prepared.publish(); prepared.finalizePublication();
        prepared.compensate(QuestCompletionTestSupport.context(), List.of());
        assertEquals(java.util.Map.of(), runtime.definitions());
    }

    @Test
    void materializesAnExplicitEmptyCompletionPlan() throws Exception {
        QuestProjectionRuntime runtime = runtime();
        var prepared = new QuestMaterializer(runtime).prepare(
            QuestCompletionTestSupport.context(), List.of(resource(4, baseQuest())));
        prepared.apply();
        prepared.publish(); prepared.afterPublish();

        assertEquals(List.of(), runtime.definitions().get("story:quest").completionPlan().actions());
    }

    @Test
    void rejectsUnsupportedSchemaVersionsAndUnknownRewardActionTypes() {
        for (int version : new int[] { 1, 2, 3 }) {
            assertThrows(InvalidRuntimeResourceException.class, () -> new QuestMaterializer(null).prepare(
                QuestCompletionTestSupport.context(), List.of(resource(version, baseQuest()))));
        }

        JsonObject unsupported = new JsonObject();
        unsupported.addProperty("key", "reward:money");
        unsupported.addProperty("nodeType", "action.quest-reward-money");
        unsupported.addProperty("recoveryClass", "durable-at-most-once");
        JsonObject config = new JsonObject();
        config.addProperty("key", "reward:money");
        config.addProperty("amount", 10);
        unsupported.add("config", config);
        JsonObject body = baseQuest();
        body.add("completionPlan", plan(unsupported));
        assertInvalid(body);
    }

    @Test
    void rejectsDuplicateKeysMultipleExperienceAndOutOfRangeAmounts() {
        JsonObject duplicate = baseQuest();
        duplicate.add("completionPlan", plan(
            itemAction("reward:same", "minecraft:diamond", 1),
            itemAction("reward:same", "minecraft:emerald", 1)));
        assertInvalid(duplicate);

        JsonObject multipleXp = baseQuest();
        multipleXp.add("completionPlan", plan(
            experienceAction("reward:first", "points", 1),
            experienceAction("reward:second", "levels", 1)));
        assertInvalid(multipleXp);

        JsonObject excessive = baseQuest();
        excessive.add("completionPlan", plan(itemAction("reward:stack", "minecraft:diamond", 65)));
        assertInvalid(excessive);
    }

    @Test
    void rejectsTheLegacyEmbeddedRewardsField() {
        JsonObject body = baseQuest();
        body.add("rewards", new JsonArray());
        assertInvalid(body);
    }

    private static void assertInvalid(JsonObject body) {
        assertThrows(InvalidRuntimeResourceException.class, () -> new QuestMaterializer(null).prepare(
            QuestCompletionTestSupport.context(), List.of(resource(4, body))));
    }

    private static JsonObject itemAction(String key, String itemKey, int amount) {
        JsonObject config = new JsonObject();
        config.addProperty("key", key);
        config.addProperty("label", key);
        config.addProperty("itemKey", itemKey);
        config.addProperty("amount", amount);
        return action(key, "action.quest-reward-item", config);
    }

    private static JsonObject experienceAction(String key, String mode, int amount) {
        JsonObject config = new JsonObject();
        config.addProperty("key", key);
        config.addProperty("label", key);
        config.addProperty("mode", mode);
        config.addProperty("amount", amount);
        return action(key, "action.quest-reward-experience", config);
    }

    private static JsonObject action(String key, String nodeType, JsonObject config) {
        JsonObject action = new JsonObject();
        action.addProperty("key", key);
        action.addProperty("nodeType", nodeType);
        action.addProperty("recoveryClass", "durable-at-most-once");
        action.add("config", config);
        return action;
    }

    private static JsonObject plan(JsonObject... actions) {
        JsonObject plan = new JsonObject();
        plan.addProperty("schemaVersion", 1);
        plan.addProperty("planId", "plan:story:quest");
        plan.addProperty("questKey", "story:quest");
        plan.addProperty("planVersion", 1);
        plan.addProperty("deploymentId", "flow-book");
        plan.addProperty("contentHash", "a".repeat(64));
        plan.add("graph", new JsonObject());
        JsonArray rawActions = new JsonArray();
        for (JsonObject action : actions) rawActions.add(action);
        plan.add("actions", rawActions);
        JsonArray capabilities = new JsonArray();
        capabilities.add("flow:quest-completion");
        if (actions.length > 0) capabilities.add("quest:completion-rewards");
        plan.add("requiredCapabilities", capabilities);
        return QuestCompletionTestSupport.withProgram(plan);
    }

    private static JsonObject baseQuest() {
        JsonObject body = new JsonObject();
        body.addProperty("questKey", "story:quest");
        body.addProperty("storyNamespace", "story");
        body.addProperty("publicAlias", "quest");
        body.addProperty("title", "Quest");
        body.add("activation", comparison("story:active", false));
        body.add("completion", comparison("story:done", true));
        body.add("objectives", new JsonArray());
        body.add("completionPlan", plan());
        return body;
    }

    private static JsonObject comparison(String variableKey, boolean value) {
        JsonObject condition = new JsonObject();
        condition.addProperty("op", "eq");
        JsonObject left = new JsonObject();
        left.addProperty("kind", "variable");
        left.addProperty("variableKey", variableKey);
        JsonObject right = new JsonObject();
        right.addProperty("kind", "literal");
        right.addProperty("value", value);
        condition.add("left", left);
        condition.add("right", right);
        return condition;
    }

    private static RuntimeResourceView resource(int version, JsonObject body) {
        return new RuntimeResourceView("direct:component/story:quest", "quest", version, body,
            List.of("quest-runtime", "story-state"), List.of());
    }

    private static QuestProjectionRuntime runtime() {
        com.apeyron.theatron.api.story.StoryState story = mock(com.apeyron.theatron.api.story.StoryState.class);
        when(story.subscribe(anySet(), any())).thenReturn(() -> {});
        return new QuestProjectionRuntime(story);
    }
}
