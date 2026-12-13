package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.flow.FlowInvocationContract;
import com.apeyron.theatron.api.flow.RetainedFlowInvocationContract;
import com.apeyron.theatron.api.quest.QuestCompletionDispatcher;
import com.apeyron.theatron.api.world.WorldLocation;
import com.apeyron.theatron.extensions.sdk.runtime.EntryValue;
import com.apeyron.theatron.extensions.sdk.runtime.EventOccurrence;
import org.bukkit.Bukkit;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.function.Supplier;

/** Quest owns the durable occurrence; the extension host executes its frozen program. */
final class QuestGraphCompletionDispatcher implements QuestCompletionDispatcher {
    private final StoryStateRuntime story;
    private final MainThread main;
    private final Supplier<RetainedFlowInvocationContract> host;
    QuestGraphCompletionDispatcher(StoryStateRuntime story, MainThread main, Supplier<RetainedFlowInvocationContract> host) {
        this.story = story; this.main = main; this.host = host;
    }
    @Override public CompletionStage<DispatchResult> dispatch(CommittedCompletion completion) {
        var result = new CompletableFuture<DispatchResult>();
        try {
            var saved = QuestCompletionProgram.read(completion.plan());
            String hash = saved.program().publishedGraph().get("graphSha256").getAsString();
            main.execute(() -> {
                try {
                    Map<String, EntryValue> proposed = event(completion, saved.requiresOnline());
                    if (proposed == null || host.get() == null) { result.complete(DispatchResult.REJECTED); return; }
                    story.completionContext(completion, hash, proposed).whenComplete((values, error) -> {
                        if (error != null) { result.completeExceptionally(error); return; }
                        if (values == null) { result.completeExceptionally(new IllegalStateException("Quest completion context could not be recovered")); return; }
                        try { main.execute(() -> {
                            try {
                                var current = host.get();
                                if (current == null) { result.complete(DispatchResult.REJECTED); return; }
                                var journal = new QuestActionJournal(story.completionJournal(completion, hash, saved.retryableActions()), saved.actions());
                                current.invoke(saved.program(), saved.root(), new EventOccurrence(completion.occurrence().playerId(), "out", values), journal)
                                    .whenComplete((outcome, failure) -> {
                                        if (failure != null) result.completeExceptionally(failure);
                                        else if (outcome == FlowInvocationContract.Result.COMPLETED) result.complete(DispatchResult.ACCEPTED);
                                        else result.completeExceptionally(new IllegalStateException("Quest completion program did not complete: " + outcome));
                                    });
                            } catch (RuntimeException failure) { result.completeExceptionally(failure); }
                        }); } catch (RuntimeException failure) { result.completeExceptionally(failure); }
                    });
                } catch (RuntimeException failure) { result.completeExceptionally(failure); }
            });
        } catch (RuntimeException failure) { result.completeExceptionally(failure); }
        return result.minimalCompletionStage();
    }
    private static Map<String, EntryValue> event(CommittedCompletion completion, boolean online) {
        UUID playerId = completion.occurrence().playerId();
        var values = new LinkedHashMap<String, EntryValue>();
        values.put("theatron:quest.player_uuid", new EntryValue.StringValue(playerId.toString()));
        values.put("theatron:quest.key", new EntryValue.StringValue(completion.occurrence().questKey()));
        values.put("theatron:quest.completion", new EntryValue.StringValue(completion.occurrence().occurrenceId()));
        if (online) {
            var player = Bukkit.getPlayer(playerId);
            if (player == null || !player.isOnline()) return null;
            var location = player.getLocation();
            if (location.getWorld() == null) return null;
            values.put("theatron:quest.player_name", new EntryValue.StringValue(player.getName()));
            values.put("theatron:quest.world_name", new EntryValue.StringValue(location.getWorld().getName()));
            values.put("theatron:quest.x", new EntryValue.StringValue(Integer.toString(location.getBlockX())));
            values.put("theatron:quest.y", new EntryValue.StringValue(Integer.toString(location.getBlockY())));
            values.put("theatron:quest.z", new EntryValue.StringValue(Integer.toString(location.getBlockZ())));
            values.put("theatron:quest.origin", new EntryValue.StructuredValue(WorldLocation.TYPE_ID,
                new WorldLocation(location.getWorld().getUID(), location.getX(), location.getY(), location.getZ(), location.getYaw(), location.getPitch()).toJson()));
        }
        return Map.copyOf(values);
    }
}
