package com.apeyron.theatron.api.quest;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.extensions.sdk.runtime.ReadOnlyModuleContract;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

/** Current module-owned Quest state. Reads never initialize players, invoke providers or write state. */
public interface QuestReadContract extends ReadOnlyModuleContract {
    String VERSION = "1.0.0";
    String QUEST_KIND = "theatron:quest";
    Capability<QuestReadContract> CAPABILITY = new Capability<>("theatron:quest-queries", QuestReadContract.class);
    Snapshot read(UUID playerId, RuntimeResourceReference quest);

    record Objective(String key, long progress, long target, boolean completed, boolean visible) {}
    record Snapshot(QuestRuntime.Status status, List<Objective> objectives) {
        public Snapshot {
            Objects.requireNonNull(status, "status");
            objectives = List.copyOf(objectives);
        }
    }
}
