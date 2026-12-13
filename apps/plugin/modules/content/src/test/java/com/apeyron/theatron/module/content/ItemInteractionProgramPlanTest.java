package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import java.util.List;
import java.util.Optional;
import static org.junit.jupiter.api.Assertions.*;

final class ItemInteractionProgramPlanTest {
    private static final String ITEM = "theatron:lightning_sword";
    private static final String PROGRAM = "item:interaction/" + ITEM + "/use";

    @Test void canonicalRootSelectsEachItemEventWithoutSeparateTriggerMetadata() throws Exception {
        MockBukkit.mock();
        try {
            for (var kind : com.apeyron.theatron.api.content.ItemEventsContract.Kind.values()) {
                var graph = program();
                graph.getAsJsonObject("compiled").getAsJsonArray("nodes").get(0).getAsJsonObject()
                    .addProperty("entryId", "theatron:item." + kind.name().toLowerCase(java.util.Locale.ROOT).replace('_', '-'));
                var plan = parse(graph);
                assertEquals(kind, plan.interactionPrograms().getFirst().kind());
                assertEquals("clicked", plan.interactionPrograms().getFirst().root());
                if (kind != com.apeyron.theatron.api.content.ItemEventsContract.Kind.INTERACT)
                    assertThrows(InvalidRuntimeResourceException.class, () -> parse(graph, true));
            }
        } finally { MockBukkit.unmock(); }
    }

    @Test void capturesRootSelectionAndRefusesUnknownFilters() throws Exception {
        MockBukkit.mock();
        try {
            var graph = program();
            var configuration = graph.getAsJsonObject("compiled").getAsJsonArray("nodes").get(0)
                .getAsJsonObject().getAsJsonObject("configuration");
            configuration.addProperty("hand", "off"); configuration.addProperty("button", "right");
            configuration.addProperty("target", "entity");
            var route = parse(graph).interactionPrograms().getFirst();
            assertEquals(new com.apeyron.theatron.api.content.ItemInteractionFilter("off", "right", "entity"), route.filter());
            configuration.addProperty("hand", "both");
            assertThrows(InvalidRuntimeResourceException.class, () -> parse(graph));
            assertEquals("off", route.filter().hand());
        } finally { MockBukkit.unmock(); }
    }

    @Test void capturesOnlyImmutableRouteFromCandidateAndKeepsPolicySeparate() throws Exception {
        MockBukkit.mock();
        try {
            var graph = program();
            var plan = parse(graph);
            assertEquals(List.of(new ItemInteractionProgram(ITEM, "use", "clicked",
                com.apeyron.theatron.api.content.ItemEventsContract.Kind.INTERACT)), plan.interactionPrograms());
            assertEquals(PROGRAM, plan.interactionPrograms().getFirst().graphKey());
            assertEquals(List.of(new ContentPlan.InteractionBinding("use", Optional.empty(), 0, false)),
                plan.items().get(ITEM).interactionBindings());
            graph.getAsJsonObject("compiled").getAsJsonArray("nodes").get(0).getAsJsonObject().addProperty("id", "changed");
            assertEquals("clicked", plan.interactionPrograms().getFirst().root());
            assertThrows(UnsupportedOperationException.class, () -> plan.interactionPrograms().clear());
        } finally { MockBukkit.unmock(); }
    }

    @Test void rejectsMalformedScopeRootAdmissionAndSource() throws Exception {
        MockBukkit.mock();
        try {
            List<java.util.function.Consumer<com.google.gson.JsonObject>> corruptions = List.of(
                graph -> graph.addProperty("scope", "server"),
                graph -> graph.remove("nodes"),
                graph -> graph.getAsJsonArray("nodes").remove(0),
                graph -> graph.getAsJsonArray("nodes").add(graph.getAsJsonArray("nodes").get(0).deepCopy()),
                graph -> graph.getAsJsonArray("nodes").remove(1),
                graph -> graph.getAsJsonArray("nodes").add(graph.getAsJsonArray("nodes").get(1).deepCopy()),
                graph -> graph.getAsJsonArray("nodes").get(0).getAsJsonObject().addProperty("id", "bad-root"),
                graph -> graph.getAsJsonArray("nodes").get(1).getAsJsonObject().getAsJsonObject("configuration")
                    .addProperty("bindingId", "other"),
                graph -> graph.getAsJsonArray("nodes").get(1).getAsJsonObject().getAsJsonObject("configuration")
                    .getAsJsonObject("item").addProperty("kind", "theatron:other"),
                graph -> graph.getAsJsonArray("nodes").get(1).getAsJsonObject().add("inputs", new com.google.gson.JsonArray()),
                graph -> graph.getAsJsonArray("nodes").get(1).getAsJsonObject().getAsJsonArray("inputs")
                    .get(0).getAsJsonObject().addProperty("node", "other"),
                graph -> graph.getAsJsonArray("nodes").get(1).getAsJsonObject().getAsJsonArray("inputs")
                    .get(0).getAsJsonObject().addProperty("output", "item"),
                graph -> { var inputs = graph.getAsJsonArray("nodes").get(1).getAsJsonObject().getAsJsonArray("inputs");
                    inputs.add(inputs.get(0).deepCopy()); });
            for (var corrupt : corruptions) {
                var graph = program(); corrupt.accept(graph.getAsJsonObject("compiled"));
                assertThrows(InvalidRuntimeResourceException.class, () -> parse(graph));
            }
        } finally { MockBukkit.unmock(); }
    }

    @Test void refusesProgramRootOwnedByAnotherItem() throws Exception {
        MockBukkit.mock();
        try {
            var graph = program();
            graph.getAsJsonObject("compiled").getAsJsonArray("nodes").get(0).getAsJsonObject()
                .getAsJsonObject("configuration").getAsJsonObject("item").addProperty("key", "theatron:other");
            assertThrows(InvalidRuntimeResourceException.class, () -> parse(graph));
        } finally { MockBukkit.unmock(); }
    }

    @Test void refusesBindingWhoseProgramIsMissingFromCandidateSnapshot() throws Exception {
        MockBukkit.mock();
        try {
            var item = ContentRuntimeFixture.json();
            item.getAsJsonObject("body").add("interactions", JsonParser.parseString("""
                [{"id":"use","cooldownTicks":0,"consumeOne":false}]
                """));
            assertThrows(InvalidRuntimeResourceException.class, () -> ContentPlanParser.parse(
                ContentRuntimeFixture.context(), List.of(ContentRuntimeFixture.resource(item)), ContentRuntimeFixture::resolveTag));
        } finally { MockBukkit.unmock(); }
    }

    private static ContentPlan parse(com.google.gson.JsonObject graph) throws Exception {
        return parse(graph, false);
    }

    private static ContentPlan parse(com.google.gson.JsonObject graph, boolean consumeOne) throws Exception {
        var item = ContentRuntimeFixture.json();
        item.getAsJsonObject("body").add("interactions", JsonParser.parseString("""
            [{"id":"use","cooldownTicks":0,"consumeOne":false}]
            """));
        item.getAsJsonObject("body").getAsJsonArray("interactions").get(0).getAsJsonObject().addProperty("consumeOne", consumeOne);
        var resource = new RuntimeResourceView(PROGRAM, "theatron:flow.graph", 1, graph, List.of(), List.of());
        var context = ContentRuntimeFixture.context().withResources((kind, key) ->
            kind.equals(resource.kind()) && key.equals(resource.key()) ? Optional.of(resource) : Optional.empty());
        return ContentPlanParser.parse(context, List.of(ContentRuntimeFixture.resource(item)), ContentRuntimeFixture::resolveTag);
    }

    static com.google.gson.JsonObject program() {
        return JsonParser.parseString("""
            {"compiled":{"scope":"player","nodes":[
              {"id":"clicked","entryId":"theatron:item.interact","configuration":{"item":{"kind":"theatron:item","key":"theatron:lightning_sword"}},"execution":[{"output":"out","node":"admit","input":"in"}],"inputs":[]},
              {"id":"admit","entryId":"theatron:item.use","configuration":{"item":{"kind":"theatron:item","key":"theatron:lightning_sword"},"bindingId":"use"},"execution":[],"inputs":[{"context":"theatron:item.details","node":"clicked","output":"details"}]}
            ]}}
            """).getAsJsonObject();
    }
}
