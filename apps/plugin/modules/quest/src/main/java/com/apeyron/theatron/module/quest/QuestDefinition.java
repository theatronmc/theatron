package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.quest.QuestCompletionDispatcher;
import com.apeyron.theatron.api.quest.QuestSidebarFormat;
import com.apeyron.theatron.api.story.StoryText;
import com.apeyron.theatron.api.story.StoryValues;
import com.google.gson.JsonObject;

import java.util.List;
import java.util.Optional;
import java.util.Set;

record QuestDefinition(
    String key, String alias, String title, Optional<String> completionDisplay,
    JsonObject activation, JsonObject completion,
    List<Objective> objectives, QuestCompletionDispatcher.CompletionPlan completionPlan,
    Set<String> dependencies, Set<String> externalDependencies,
    Set<String> completionExternalDependencies,
    Set<String> externallyDrivenObjectives, QuestSidebarFormat sidebarFormat, boolean sequentialObjectives,
    Texts texts
) {
    QuestDefinition(
        String key, String alias, String title, Optional<String> completionDisplay,
        JsonObject activation, JsonObject completion,
        List<Objective> objectives, QuestCompletionDispatcher.CompletionPlan completionPlan,
        Set<String> dependencies, Set<String> externalDependencies,
        Set<String> completionExternalDependencies
    ) {
        this(key, alias, title, completionDisplay, activation, completion, objectives, completionPlan,
            dependencies, externalDependencies, completionExternalDependencies, Set.of(), QuestSidebarFormat.DEFAULT, false,
            Texts.authored(title, completionDisplay, objectives));
    }

    QuestDefinition {
        completionDisplay = completionDisplay == null ? Optional.empty() : completionDisplay;
        objectives = List.copyOf(objectives);
        java.util.Objects.requireNonNull(completionPlan, "completionPlan");
        dependencies = Set.copyOf(dependencies);
        externalDependencies = Set.copyOf(externalDependencies);
        completionExternalDependencies = Set.copyOf(completionExternalDependencies);
        externallyDrivenObjectives = Set.copyOf(externallyDrivenObjectives == null ? Set.of() : externallyDrivenObjectives);
        java.util.Objects.requireNonNull(texts, "texts");
    }

    /** Whether this Quest reads any External Value, in its state or only in its texts. */
    boolean readsExternalValues() { return !externalDependencies.isEmpty() || !texts.externalKeys().isEmpty(); }

    /**
     * The player-facing texts compiled at publication (ADR-0137). {@code objectives} holds only the
     * Objective lines that print a Story value; the others keep the authored {@code display} path.
     * The Variables they read join {@link #dependencies}; the External Values they read refresh on
     * the External cadence without taking part in the Quest's state derivation.
     */
    record Texts(StoryText title, Optional<StoryText> completion, java.util.Map<String, ObjectiveText> objectives) {
        Texts {
            completion = completion == null ? Optional.empty() : completion;
            objectives = java.util.Map.copyOf(objectives);
        }
        static Texts authored(String title, Optional<String> completion, List<Objective> objectives) {
            return new Texts(StoryText.literal(title), completion == null ? Optional.empty() : completion.map(StoryText::literal), java.util.Map.of());
        }
        Set<String> externalKeys() {
            Set<String> keys = new java.util.HashSet<>(title.externalKeys());
            completion.ifPresent(text -> keys.addAll(text.externalKeys()));
            objectives.values().forEach(text -> keys.addAll(text.counted().externalKeys()));
            return Set.copyOf(keys);
        }
    }
    /** An Objective line with its count and without it (a count that is not real is never shown, ADR-0135). */
    record ObjectiveText(StoryText counted, StoryText withoutCount) {}

    sealed interface Objective permits ConditionObjective, KillObjective, NpcObjective, ReachLocationObjective {
        String key(); String alias(); String name(); String display(); JsonObject visibleWhen();
    }
    record ConditionObjective(String key, String alias, String name, String display,
                              JsonObject visibleWhen, JsonObject completedWhen, Progress progress) implements Objective {
        /** The one place that asks whether this Objective carries a referenced numeric Progress. */
        boolean hasProgress() { return progress != null; }
    }
    /** Numeric progress for a generic Objective: both operands resolve to an integer Story value. */
    record Progress(StoryValues.Operand current, StoryValues.Operand target) {}
    record KillObjective(String key, String alias, String name, String display,
                         JsonObject visibleWhen, String entityType, long target,
                         String progressVariableKey) implements Objective {}
    record NpcObjective(String key, String alias, String name, String display,
                        JsonObject visibleWhen, String npcKey,
                        String completionVariableKey) implements Objective {}
    enum LocationKind {
        REGION("region"), POI("poi");

        private final String wireValue;
        LocationKind(String wireValue) { this.wireValue = wireValue; }

        static LocationKind fromWire(String value) {
            for (LocationKind kind : values()) if (kind.wireValue.equals(value)) return kind;
            throw new IllegalArgumentException("Unsupported Quest location kind: " + value);
        }
    }
    record LocationTarget(LocationKind kind, String key) {
        static LocationTarget fromWire(String kind, String key) {
            return new LocationTarget(LocationKind.fromWire(kind), key);
        }
    }
    record ReachLocationObjective(String key, String alias, String name, String display,
                                  JsonObject visibleWhen, LocationTarget target,
                                  String completionVariableKey) implements Objective {}
}
