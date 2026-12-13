package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.content.ItemEventsContract;
import com.apeyron.theatron.api.content.ItemInteractionFilter;
import com.apeyron.theatron.api.content.ItemObservation;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.extensions.host.lifecycle.HostScheduler;
import com.apeyron.theatron.extensions.sdk.host.RuntimeGeneration;
import com.apeyron.theatron.extensions.sdk.host.RuntimeGraphProgram;
import com.apeyron.theatron.plugin.extensions.publication.PublishedGraphPrograms;
import com.google.gson.JsonObject;
import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Locale;
import kotlin.Unit;
import static org.junit.jupiter.api.Assertions.*;

/** Uses the production publication dispatcher: every native observation gets a disposable graph call. */
final class PublishedItemPrograms implements AutoCloseable {
    private final PublishedGraphPrograms owner;
    private final RuntimeGeneration observed;
    private final Map<String, JsonObject> graphs;
    private final List<AutoCloseable> subscriptions = new ArrayList<>();
    private final List<RuntimeGraphProgram> calls = new ArrayList<>();

    PublishedItemPrograms(RuntimeGeneration host, ItemEventsContract events, Map<String, JsonObject> graphs) {
        owner = new PublishedGraphPrograms(new HostScheduler() {
            public boolean isServerThread() { return true; }
            public void assertServerThread() {}
            public void execute(Runnable task) { task.run(); }
            public AutoCloseable later(long ticks, Runnable task) { throw new AssertionError("Publication does not schedule timers"); }
        });
        this.graphs = graphs;
        observed = (RuntimeGeneration) Proxy.newProxyInstance(RuntimeGeneration.class.getClassLoader(),
            new Class<?>[] { RuntimeGeneration.class }, (proxy, method, arguments) -> {
                Object result = method.invoke(host, arguments);
                if (result instanceof RuntimeGraphProgram program) calls.add(program);
                return result;
            });
        var publication = owner.prepare(observed, graphs, graphs.keySet(), null, java.util.Set::of, Map.of(), () -> Unit.INSTANCE);
        publication.apply(); publication.finalizePublication(); publication.afterPublish();
        graphs.forEach((key, graph) -> {
            var root = graph.getAsJsonArray("nodes").get(0).getAsJsonObject();
            var config = root.getAsJsonObject("configuration");
            var reference = config.getAsJsonObject("item");
            var item = new RuntimeResourceReference(reference.get("kind").getAsString(), reference.get("key").getAsString());
            var kind = ItemEventsContract.Kind.valueOf(root.get("entryId").getAsString().replace("theatron:item.", "").toUpperCase(Locale.ROOT).replace('-', '_'));
            var filter = ItemInteractionFilter.fromJson(kind == ItemEventsContract.Kind.INTERACT ? config : new JsonObject());
            subscriptions.add(events.subscribe(kind, item, occurrence -> {
                if (filter.matches(occurrence)) owner.invoke(key, root.get("id").getAsString(), ItemObservation.event(occurrence), null);
            }));
        });
    }

    void assertCallsClosed() {
        assertFalse(calls.isEmpty(), "Native events must invoke the published graphs");
        assertTrue(calls.stream().allMatch(RuntimeGraphProgram::getClosed), "Completed published calls must already be closed");
    }

    void republish() {
        var next = owner.prepare(observed, graphs, graphs.keySet(), null, java.util.Set::of, Map.of(), () -> Unit.INSTANCE);
        next.apply(); next.finalizePublication(); next.afterPublish();
    }

    void retire() {
        var next = owner.prepare(null, Map.of(), java.util.Set.of(), null, java.util.Set::of, Map.of(), () -> Unit.INSTANCE);
        next.apply(); next.finalizePublication(); next.afterPublish();
    }

    @Override public void close() throws Exception {
        for (var subscription : subscriptions) subscription.close();
        retire();
    }
}
