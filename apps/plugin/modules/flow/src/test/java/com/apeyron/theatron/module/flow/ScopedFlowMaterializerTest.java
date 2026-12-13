package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.runtime.*;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;

class ScopedFlowMaterializerTest {
    private RuntimeResourceView graph(String entry) {
        return new RuntimeResourceView("module:gameplay/test", "theatron:flow.graph", 1,
            JsonParser.parseString("""
                {"compiled":{"nodes":[{"id":"called","entryId":"%s"},{"id":"gift","entryId":"theatron:player.give-item"}]}}
                """.formatted(entry)).getAsJsonObject(), List.of(), List.of());
    }
    private RuntimeResourceView flow() { return flowWith(List.of("event.npc-right-click")); }
    private RuntimeResourceView flowWith(List<String> nodeTypes) {
        var triggers = new StringJoiner(",");
        for (String type : nodeTypes) triggers.add("""
            {"id":"start:%s","nodeType":"%s","config":{"cooldownSeconds":1},
             "program":{"key":"module:gameplay/test","root":"called"},"rewards":{"gift":{"actionKey":"authored:gift","cooldownSeconds":0}}}
            """.formatted(type, type));
        return new RuntimeResourceView("flow:npc/ada", "theatron:flow.scoped", 3, JsonParser.parseString("""
            {"scope":"npc","ownerKey":"ada","ownerLabel":"Ada","triggers":[%s]}
            """.formatted(triggers)).getAsJsonObject(), List.of(), List.of());
    }
    private RuntimeMaterializationContext context(RuntimeResourceView graph) {
        return RuntimeMaterializationContext.local().withResources((kind, key) -> kind.equals(graph.kind()) && key.equals(graph.key()) ? Optional.of(graph) : Optional.empty());
    }
    @Test void changesDeploymentOnlyAtPublicationAndRestoresOnCompensation(@org.junit.jupiter.api.io.TempDir java.io.File folder) throws Exception {
        var state = new FlowStateStore(folder); var store = new ScopedWorkflowStore();
        var executor = new ScopedWorkflowExecutor(() -> null, store, state, NpcFlowTriggerRuntimeTest.MAIN, Runnable::run);
        var materializer = new ScopedFlowMaterializer(store, state, executor, Runnable::run);
        var first = RuntimeMaterializationContext.verified("deployment-a", "a".repeat(64), "paper-1.21.4", "b".repeat(64), null);
        var second = RuntimeMaterializationContext.verified("deployment-b", "c".repeat(64), "paper-1.21.4", "b".repeat(64), null);
        var initial = materializer.prepare(first, List.of()); initial.apply(); initial.publish();
        assertTrue(state.markFirst(state.activeDeploymentId() + ":player:first-entry"));
        var next = materializer.prepare(second, List.of()); next.apply();
        assertEquals("deployment-a", state.activeDeploymentId()); next.publish();
        assertEquals("deployment-b", state.activeDeploymentId());
        assertTrue(state.markFirst(state.activeDeploymentId() + ":player:first-entry"));
        next.compensate(first, List.of()); assertEquals("deployment-a", state.activeDeploymentId());
        assertFalse(state.markFirst(state.activeDeploymentId() + ":player:first-entry"));
    }

    @Test void acceptsOnlyAnExistingProgramWithTheMatchingScopedRootAndRewardNodes() throws Exception {
        var context = context(graph("theatron:gameplay.npc-called"));
        var parsed = ScopedFlowMaterializer.parse(context, List.of(flow())).getFirst();
        assertEquals("module:gameplay/test", parsed.trigger("event.npc-right-click").graphKey());
        assertEquals("authored:gift", parsed.triggers().getFirst().rewards().get("gift").actionKey());
        assertThrows(InvalidRuntimeResourceException.class, () -> ScopedFlowMaterializer.parse(RuntimeMaterializationContext.local(), List.of(flow())));
        assertThrows(InvalidRuntimeResourceException.class, () -> ScopedFlowMaterializer.parse(context(graph("theatron:gameplay.called")), List.of(flow())));
        assertThrows(InvalidRuntimeResourceException.class, () -> ScopedFlowMaterializer.parse(context, List.of(flow(), flow())));
        var body = flow().body(); body.getAsJsonArray("triggers").get(0).getAsJsonObject().getAsJsonObject("rewards").add("called", new JsonObject());
        assertThrows(InvalidRuntimeResourceException.class, () -> ScopedFlowMaterializer.parse(context, List.of(new RuntimeResourceView("flow:npc/ada", "theatron:flow.scoped", 3, body, List.of(), List.of()))));
        assertThrows(InvalidRuntimeResourceException.class, () -> ScopedFlowMaterializer.parse(context, List.of(new RuntimeResourceView("flow:npc/ada", "theatron:flow.scoped", 2, flow().body(), List.of(), List.of()))));
    }

    @Test void acceptsEveryNpcStartOnceAndStillRefusesARepeatedOrUnknownOne() throws Exception {
        var context = context(graph("theatron:gameplay.npc-called"));
        var types = List.of("event.npc-right-click", "event.npc-left-click", "event.npc-damaged", "event.npc-proximity");
        var parsed = ScopedFlowMaterializer.parse(context, List.of(flowWith(types))).getFirst();
        assertEquals(types, parsed.triggers().stream().map(ScopedWorkflow.Trigger::nodeType).toList());
        assertThrows(InvalidRuntimeResourceException.class, () -> ScopedFlowMaterializer.parse(context, List.of(flowWith(List.of("event.npc-left-click", "event.npc-left-click")))));
        assertThrows(InvalidRuntimeResourceException.class, () -> ScopedFlowMaterializer.parse(context, List.of(flowWith(List.of("event.npc-foo")))));
    }
}
