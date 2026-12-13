package com.apeyron.theatron.api.quest;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Consumer;

/** Fresh module transitions only; subscribing never replays a current or historical Quest state. */
public interface QuestEventsContract {
    String VERSION = "1.0.0";
    Capability<QuestEventsContract> CAPABILITY = new Capability<>("theatron:quest-events", QuestEventsContract.class);
    Registration subscribe(Kind kind, RuntimeResourceReference quest, Consumer<Occurrence> listener);
    enum Kind { STARTED, STATUS_CHANGED, OBJECTIVE_PROGRESSED, OBJECTIVE_COMPLETED, COMPLETED }
    record Occurrence(Kind kind, UUID playerId, RuntimeResourceReference quest,
                      String objectiveKey, long previousProgress, long progress, String completionId) {
        public Occurrence {
            Objects.requireNonNull(kind, "kind"); Objects.requireNonNull(playerId, "playerId");
            Objects.requireNonNull(quest, "quest"); Objects.requireNonNull(objectiveKey, "objectiveKey");
            Objects.requireNonNull(completionId, "completionId");
            if (!QuestReadContract.QUEST_KIND.equals(quest.kind())) throw new IllegalArgumentException("Quest reference required");
        }
    }
}
