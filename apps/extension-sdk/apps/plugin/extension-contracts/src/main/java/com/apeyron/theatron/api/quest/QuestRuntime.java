package com.apeyron.theatron.api.quest;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.Registration;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Consumer;

/** Memory-only player Quest projections; progression authority remains in Story State. */
public interface QuestRuntime {
    Capability<QuestRuntime> CAPABILITY = new Capability<>("quest-runtime", QuestRuntime.class);

    enum Status { INACTIVE, ACTIVE, COMPLETED }
    record ObjectiveLine(String key, String text, boolean completed, long current, long target,
                         boolean automaticProgress) {
        public ObjectiveLine(String key, String text, boolean completed, long current, long target) {
            this(key, text, completed, current, target, false);
        }

        /** Flat legacy/PAPI representation; rich HUDs should render the structured fields directly. */
        public String line() {
            String rendered = automaticProgress ? text + " · " + current + "/" + target : text;
            return completed ? "✓ " + rendered : rendered;
        }
    }
    record TrackedQuest(String key, String alias, String title, Status status,
                        Optional<String> completionDisplay, List<ObjectiveLine> objectives, long revision,
                        QuestSidebarFormat sidebarFormat, double overallProgress) {
        public TrackedQuest(String key, String alias, String title, Status status,
                            Optional<String> completionDisplay, List<ObjectiveLine> objectives, long revision,
                            QuestSidebarFormat sidebarFormat) {
            this(key, alias, title, status, completionDisplay, objectives, revision, sidebarFormat,
                objectives.stream().mapToDouble(QuestRuntime::objectiveProgress).average().orElse(0));
        }
        public TrackedQuest(String key, String alias, String title, Status status,
                            Optional<String> completionDisplay, List<ObjectiveLine> objectives, long revision) {
            this(key, alias, title, status, completionDisplay, objectives, revision, QuestSidebarFormat.DEFAULT);
        }
        public TrackedQuest(String key, String alias, String title, Status status,
                            List<ObjectiveLine> objectives, long revision) {
            this(key, alias, title, status, Optional.empty(), objectives, revision);
        }
        public TrackedQuest {
            if (!Double.isFinite(overallProgress) || overallProgress < 0 || overallProgress > 1)
                throw new IllegalArgumentException("Invalid Quest progress");
            sidebarFormat = java.util.Objects.requireNonNull(sidebarFormat);
            completionDisplay = completionDisplay == null ? Optional.empty() : completionDisplay;
            objectives = List.copyOf(objectives);
        }
    }
    static double objectiveProgress(ObjectiveLine objective) {
        return objective.completed() ? 1 : objective.target() <= 0 ? 0
            : Math.max(0, Math.min(1, (double) objective.current() / objective.target()));
    }
    record PlayerProjection(Optional<TrackedQuest> trackedQuest, long revision) {}
    record Transition(String questKey, String title, Status from, Status to) {}
    /** Authoritative objective state change produced by Quest progression. */
    record ObjectiveTransition(String questKey, String objectiveKey,
                               long previousProgress, long progress,
                               boolean previousCompleted, boolean completed) {
        public ObjectiveTransition {
            if (questKey == null || questKey.isBlank()) throw new IllegalArgumentException("questKey is required");
            if (objectiveKey == null || objectiveKey.isBlank()) throw new IllegalArgumentException("objectiveKey is required");
            if (previousProgress < 0 || progress < 0) throw new IllegalArgumentException("objective progress cannot be negative");
        }
    }
    record ProjectionUpdate(UUID playerId, PlayerProjection projection,
                            List<Transition> transitions,
                            List<ObjectiveTransition> objectiveTransitions) {
        public ProjectionUpdate(UUID playerId, PlayerProjection projection, List<Transition> transitions) {
            this(playerId, projection, transitions, List.of());
        }
        public ProjectionUpdate {
            transitions = List.copyOf(transitions);
            objectiveTransitions = List.copyOf(objectiveTransitions);
        }
    }
    /** Durable, one-shot completion committed by Story State. */
    record Completion(UUID playerId, String questKey, String occurrenceId, String causationId) {
        public Completion {
            if (playerId == null) throw new IllegalArgumentException("playerId is required");
            if (questKey == null || questKey.isBlank()) throw new IllegalArgumentException("questKey is required");
            if (occurrenceId == null || occurrenceId.isBlank()) throw new IllegalArgumentException("occurrenceId is required");
            causationId = causationId == null || causationId.isBlank() ? occurrenceId : causationId;
        }
    }

    PlayerProjection projection(UUID playerId);
    Optional<PlayerProjection> cachedProjection(UUID playerId);
    default List<UUID> cachedPlayerIdsAfter(UUID afterExclusive, int limit) { return List.of(); }
    Optional<String> objectiveLine(UUID playerId, String questAlias, String objectiveAlias);
    Optional<String> cachedObjectiveLine(UUID playerId, String questAlias, String objectiveAlias);
    default Registration subscribe(Consumer<ProjectionUpdate> consumer) { return () -> {}; }
    default Registration subscribeCompletions(Consumer<Completion> consumer) { return () -> {}; }
    default void npcInteracted(UUID playerId, String npcKey, String causationId) {}
    /** Memory-only snapshot: progress variables whose sequential Objective is not eligible. */
    default java.util.Set<String> blockedProgressVariables(UUID playerId) { return java.util.Set.of(); }
}
