package com.apeyron.theatron.module.conversation;

import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.apeyron.theatron.api.conversation.ConversationText;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import org.bukkit.entity.Player;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

final class ConversationMaterializerTest {

    @Test void resolvesConversationIdentityAndRefusesDuplicateTargets() throws Exception {
        var materializer = new ConversationMaterializer(new ConversationRuntime());
        var reference = new com.apeyron.theatron.api.runtime.RuntimeResourceReference("theatron:conversation", "conversation_ada");
        var context = com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local();
        var resources = List.of(resource("conversation_ada", body()));
        var expected = java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(
            "{\"id\":\"conversation_ada\"}".getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        assertEquals(java.util.Map.of(reference, expected), materializer.resolveReferences(context, resources, java.util.Set.of(reference)));
        assertEquals(java.util.Map.of(), materializer.resolveReferences(context, List.of(), java.util.Set.of(reference)));
        assertThrows(InvalidRuntimeResourceException.class, () -> materializer.resolveReferences(context, List.of(resources.getFirst(), resources.getFirst()), java.util.Set.of(reference)));
    }

    @Test
    void keepsTheLiveRuntimeUntouchedUntilSuccessfulFinalization() throws Exception {
        ConversationRuntime runtime = new ConversationRuntime();
        ConversationRuntimeTest.RecordingSurface surface = new ConversationRuntimeTest.RecordingSurface();
        runtime.bindUi(surface);
        // A visible conversation shows when the live runtime is replaced: its prompt closes.
        runtime.replaceAll(ConversationMaterializer.parse(List.of(resource("conversation_ada", body()))));
        Player player = ConversationRuntimeTest.player(java.util.UUID.randomUUID());
        runtime.open(player, "conversation_ada", "Ada", ConversationRuntimeTest.anchor("npc_ada"));
        var prepared = new ConversationMaterializer(runtime).prepare(
            com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(),
            List.of(resource("conversation_ada", body())));

        prepared.apply();
        assertEquals(0, surface.clears());

        prepared.publish();
        assertEquals(0, surface.clears());
        prepared.finalizePublication();
        assertEquals(1, surface.clears());
        runtime.open(player, "conversation_ada", "Ada", ConversationRuntimeTest.anchor("npc_ada"));
        prepared.compensate(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of());
        assertEquals(2, surface.clears());
        runtime.open(player, "conversation_ada", "Ada", ConversationRuntimeTest.anchor("npc_ada"));
        prepared.compensate(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), List.of());
        assertEquals(2, surface.clears());
    }

    @Test
    void parsesConversationResourcesIntoRuntimeDefinitions() throws Exception {
        List<ConversationDefinition> parsed = ConversationMaterializer.parse(List.of(resource("conversation_ada", body())));

        ConversationDefinition definition = parsed.getFirst();
        assertEquals("conversation_ada", definition.key());
        assertEquals("conversation_ada", definition.id());
        assertEquals("Ada", definition.title());
        assertEquals("message_root", definition.rootMessageId());
        assertEquals(List.of("reply_yes"), definition.children().get("message_root"));
        assertEquals(List.of("message_after_yes"), definition.children().get("reply_yes"));
        assertEquals("Ci sto", ((ConversationText.TextSegment) definition.nodes().get("reply_yes")
            .text().segments().getFirst()).text());
        assertEquals("Ciao", ((ConversationText.TextSegment) definition.nodes().get("message_root")
            .text().segments().getFirst()).text());
    }

    @Test
    void refusesTheRetiredV3ResourceWithoutInterpretingIt() {
        JsonObject body = body();
        body.addProperty("schemaVersion", 3);
        assertThrows(InvalidRuntimeResourceException.class, () -> ConversationMaterializer.parse(List.of(
            new RuntimeResourceView("conversation_ada", "conversation", 3, body, List.of(), List.of()))));
    }

    @Test
    void parsesConversationPlaceholdersAsTypedValueSegmentsBetweenProseInOneFormatting() throws Exception {
        JsonObject body = body();
        JsonArray segments = new JsonArray();
        JsonObject bold = new JsonObject();
        bold.addProperty("bold", true);
        JsonObject before = part("text", "text", "Ciao ");
        before.add("decorations", bold.deepCopy());
        JsonObject player = part("value", "value", "player");
        player.add("decorations", bold.deepCopy());
        JsonObject after = part("text", "text", ", sono ");
        after.add("decorations", bold.deepCopy());
        segments.add(before); segments.add(player); segments.add(after); segments.add(part("value", "value", "npc"));
        body.getAsJsonArray("nodes").get(0).getAsJsonObject().getAsJsonObject("text").add("segments", segments);
        JsonArray reply = new JsonArray();
        reply.add(part("text", "text", "Grazie, "));
        reply.add(part("value", "value", "npc"));
        body.getAsJsonArray("nodes").get(1).getAsJsonObject().add("text", reply);

        var nodes = ConversationMaterializer.parse(List.of(resource("conversation_ada", body))).getFirst().nodes();

        List<ConversationText.Segment> message = nodes.get("message_root").text().segments();
        assertEquals(new ConversationText.ValueSegment(ConversationText.Value.PLAYER,
            new ConversationText.Decorations(true, false, false, false), null), message.get(1));
        assertEquals(ConversationText.Value.NPC, ((ConversationText.ValueSegment) message.get(3)).value());
        assertEquals(ConversationText.Value.NPC,
            ((ConversationText.ValueSegment) nodes.get("reply_yes").text().segments().get(1)).value());
    }

    @Test
    void parsesStoryValueSegmentsInMessagesAndRepliesAndRefusesMalformedKeys() throws Exception {
        JsonObject body = body();
        JsonArray segments = new JsonArray();
        JsonObject bold = new JsonObject();
        bold.addProperty("bold", true);
        JsonObject coins = part("variable", "key", "story:coins");
        coins.add("decorations", bold);
        segments.add(part("text", "text", "Hai ")); segments.add(coins); segments.add(part("external", "key", "papi:rank"));
        body.getAsJsonArray("nodes").get(0).getAsJsonObject().getAsJsonObject("text").add("segments", segments);
        JsonArray reply = new JsonArray();
        reply.add(part("text", "text", "Paga "));
        reply.add(part("external", "key", "papi:rank"));
        body.getAsJsonArray("nodes").get(1).getAsJsonObject().add("text", reply);

        var nodes = ConversationMaterializer.parse(List.of(resource("conversation_ada", body))).getFirst().nodes();

        List<ConversationText.Segment> message = nodes.get("message_root").text().segments();
        assertEquals(new ConversationText.StoryValueSegment(ConversationText.StoryRef.VARIABLE, "story:coins",
            new ConversationText.Decorations(true, false, false, false), null), message.get(1));
        assertEquals(new ConversationText.StoryValueSegment(ConversationText.StoryRef.EXTERNAL, "papi:rank",
            ConversationText.Decorations.NONE, null), message.get(2));
        assertEquals(new ConversationText.StoryValueSegment(ConversationText.StoryRef.EXTERNAL, "papi:rank",
            ConversationText.Decorations.NONE, null), nodes.get("reply_yes").text().segments().get(1));

        JsonObject badPaint = part("external", "key", "papi:rank");
        badPaint.addProperty("paint", "red");
        for (JsonObject bad : List.of(part("variable", "key", "Coins"), part("variable", "value", "story:coins"), badPaint)) {
            JsonObject invalid = body();
            JsonArray only = new JsonArray(); only.add(bad);
            invalid.getAsJsonArray("nodes").get(0).getAsJsonObject().getAsJsonObject("text").add("segments", only);
            assertThrows(InvalidRuntimeResourceException.class, () -> ConversationMaterializer.parse(List.of(resource("conversation_ada", invalid))));
        }
        JsonObject badReply = body();
        JsonArray parts = new JsonArray();
        JsonObject styled = part("variable", "key", "story:coins"); styled.add("decorations", new JsonObject());
        parts.add(styled);
        badReply.getAsJsonArray("nodes").get(1).getAsJsonObject().add("text", parts);
        assertThrows(InvalidRuntimeResourceException.class, () -> ConversationMaterializer.parse(List.of(resource("conversation_ada", badReply))));
    }

    @Test
    void acceptsAMessageMadeOnlyOfAPlaceholderAndRefusesUnknownValues() throws Exception {
        JsonObject only = body();
        JsonArray segments = new JsonArray();
        segments.add(part("value", "value", "player"));
        only.getAsJsonArray("nodes").get(0).getAsJsonObject().getAsJsonObject("text").add("segments", segments);
        assertEquals(1, ConversationMaterializer.parse(List.of(resource("conversation_ada", only))).getFirst()
            .nodes().get("message_root").text().segments().size());

        JsonObject unknownMessage = body();
        JsonArray unknown = new JsonArray();
        unknown.add(part("value", "value", "world"));
        unknownMessage.getAsJsonArray("nodes").get(0).getAsJsonObject().getAsJsonObject("text").add("segments", unknown);
        assertThrows(InvalidRuntimeResourceException.class, () -> ConversationMaterializer.parse(List.of(resource("conversation_ada", unknownMessage))));

        JsonObject unknownReply = body();
        JsonArray parts = new JsonArray();
        parts.add(part("value", "value", "player.name"));
        unknownReply.getAsJsonArray("nodes").get(1).getAsJsonObject().add("text", parts);
        assertThrows(InvalidRuntimeResourceException.class, () -> ConversationMaterializer.parse(List.of(resource("conversation_ada", unknownReply))));

        JsonObject plainReply = body();
        plainReply.getAsJsonArray("nodes").get(1).getAsJsonObject().addProperty("text", "Ci sto");
        assertThrows(InvalidRuntimeResourceException.class, () -> ConversationMaterializer.parse(List.of(resource("conversation_ada", plainReply))));
    }

    @Test
    void countsTheSegmentBudgetAsAuthoredSoPlaceholdersNeverExceedIt() throws Exception {
        // One authored segment with 33 placeholders compiles to 65 runtime segments; publication accepts it.
        JsonObject many = body();
        JsonArray compiled = new JsonArray();
        for (int index = 0; index < 33; index++) {
            if (index > 0) compiled.add(part("text", "text", " "));
            compiled.add(part("value", "value", "player"));
        }
        many.getAsJsonArray("nodes").get(0).getAsJsonObject().getAsJsonObject("text").add("segments", compiled);
        assertEquals(65, ConversationMaterializer.parse(List.of(resource("conversation_ada", many))).getFirst()
            .nodes().get("message_root").text().segments().size());

        // 65 authored segments still exceed it: alternate formatting so no two neighbours share a run.
        JsonObject tooMany = body();
        JsonArray segments = new JsonArray();
        for (int index = 0; index < 65; index++) {
            JsonObject segment = part("text", "text", "A");
            if (index % 2 == 1) {
                JsonObject bold = new JsonObject(); bold.addProperty("bold", true); segment.add("decorations", bold);
            }
            segments.add(segment);
        }
        tooMany.getAsJsonArray("nodes").get(0).getAsJsonObject().getAsJsonObject("text").add("segments", segments);
        assertThrows(InvalidRuntimeResourceException.class, () -> ConversationMaterializer.parse(List.of(resource("conversation_ada", tooMany))));
    }

    @Test
    void keepsReplyLineBreaksPlainAsPublicationAllowsThem() throws Exception {
        JsonObject body = body();
        JsonArray parts = new JsonArray();
        parts.add(part("text", "text", "Sì\nNo "));
        parts.add(part("value", "value", "npc"));
        body.getAsJsonArray("nodes").get(1).getAsJsonObject().add("text", parts);
        assertEquals("Sì\nNo ", ((ConversationText.TextSegment) ConversationMaterializer.parse(List.of(resource("conversation_ada", body)))
            .getFirst().nodes().get("reply_yes").text().segments().getFirst()).text());
    }

    @Test
    void rejectsRetiredReplyVisibility() throws Exception {
        JsonObject legacy = body();
        for (var element : legacy.getAsJsonArray("nodes")) {
            JsonObject node = element.getAsJsonObject();
            if ("reply".equals(node.get("kind").getAsString())) node.addProperty("visibleWhen", "retired");
        }
        assertThrows(InvalidRuntimeResourceException.class, () -> ConversationMaterializer.parse(List.of(resource("conversation_ada", legacy))));
    }

    @Test
    void parsesOneLevelOrderedListsWithFormattedItems() throws Exception {
        JsonObject body = body();
        JsonObject text = body.getAsJsonArray("nodes").get(0).getAsJsonObject().getAsJsonObject("text");
        JsonObject list = new JsonObject();
        list.addProperty("kind", "list");
        list.addProperty("listType", "ordered");
        JsonArray items = new JsonArray();
        for (String prose : List.of("Prima", "Seconda")) {
            JsonObject item = new JsonObject();
            JsonArray segments = new JsonArray();
            JsonObject segment = new JsonObject();
            segment.addProperty("kind", "text");
            segment.addProperty("text", prose);
            segments.add(segment);
            item.add("segments", segments);
            items.add(item);
        }
        list.add("items", items);
        JsonArray segments = new JsonArray();
        segments.add(list);
        text.add("segments", segments);

        ConversationText.ListSegment parsed = (ConversationText.ListSegment) ConversationMaterializer
            .parse(List.of(resource("conversation_ada", body))).getFirst().nodes().get("message_root")
            .text().segments().getFirst();

        assertEquals(ConversationText.ListKind.ORDERED, parsed.kind());
        assertEquals("Seconda", ((ConversationText.TextSegment) parsed.items().get(1).getFirst()).text());
    }

    @Test
    void parsesCompiledActionReferences() throws Exception {
        JsonObject body = body();
        JsonObject action = node("action_sound", "action", "");
        JsonObject program = new JsonObject();
        program.addProperty("key", "module:conversation/" + "a".repeat(64) + "/" + "c".repeat(64));
        program.addProperty("root", "called" + "b".repeat(24));
        action.add("program", program);
        body.getAsJsonArray("nodes").add(action);
        body.getAsJsonArray("edges").add(edge("message_after_yes", "action_sound"));

        ConversationDefinition.Node parsed = ConversationMaterializer
            .parse(List.of(resource("conversation_ada", body)))
            .getFirst().nodes().get("action_sound");

        assertEquals(program.get("key").getAsString(), parsed.action().graphKey());
        assertEquals(program.get("root").getAsString(), parsed.action().root());
    }

    @Test
    void rejectsConversationResourcesWithoutAValidRoot() {
        JsonObject body = body();
        body.addProperty("rootMessageId", "message_missing");

        InvalidRuntimeResourceException error = assertThrows(
            InvalidRuntimeResourceException.class,
            () -> ConversationMaterializer.parse(List.of(resource("conversation_ada", body))));

        assertEquals("Il dialogo \"Ada\" non ha un nodo iniziale valido.", error.getMessage());
    }

    @Test
    void rejectsMessagesWithMoreThanFourReplies() {
        JsonObject body = body();
        JsonArray nodes = body.getAsJsonArray("nodes");
        JsonArray edges = body.getAsJsonArray("edges");
        for (int index = 1; index < 5; index++) {
            String id = "reply_" + index;
            nodes.add(node(id, "reply", "Scelta " + index));
            edges.add(edge("message_root", id));
        }

        InvalidRuntimeResourceException error = assertThrows(
            InvalidRuntimeResourceException.class,
            () -> ConversationMaterializer.parse(List.of(resource("conversation_ada", body))));

        assertEquals("Il messaggio \"message_root\" supera il limite di 4 risposte.", error.getMessage());
    }

    @Test
    void rejectsResourcesOutsideTheCurrentSchema() {
        RuntimeResourceView incompatible = new RuntimeResourceView(
            "conversation_ada", "conversation", 1, body(), List.of(), List.of());

        InvalidRuntimeResourceException error = assertThrows(
            InvalidRuntimeResourceException.class,
            () -> ConversationMaterializer.parse(List.of(incompatible)));

        assertEquals("La conversazione \"conversation_ada\" non rispetta la versione corrente del contratto runtime.", error.getMessage());
    }

    @Test
    void rejectsAResourceWhoseEmbeddedConversationSchemaIsNotV2() {
        JsonObject body = body();
        body.addProperty("schemaVersion", 1);

        assertThrows(InvalidRuntimeResourceException.class,
            () -> ConversationMaterializer.parse(List.of(resource("conversation_ada", body))));
    }

    @Test
    void rejectsMalformedConversationText() {
        JsonObject body = body();
        JsonObject text = body.getAsJsonArray("nodes").get(0).getAsJsonObject().getAsJsonObject("text");
        text.getAsJsonArray("segments").get(0).getAsJsonObject().addProperty("text", "A\u2028B");

        assertThrows(InvalidRuntimeResourceException.class,
            () -> ConversationMaterializer.parse(List.of(resource("conversation_ada", body))));
    }

    @Test
    void acceptsTheExpandedMessageLengthAndLineBreakLimits() throws Exception {
        JsonObject body = body();
        JsonObject text = body.getAsJsonArray("nodes").get(0).getAsJsonObject().getAsJsonObject("text");
        JsonArray segments = new JsonArray();
        for (int index = 0; index < 24; index++) {
            JsonObject prose = new JsonObject();
            prose.addProperty("kind", "text");
            prose.addProperty("text", "A".repeat(80));
            segments.add(prose);
            JsonObject lineBreak = new JsonObject();
            lineBreak.addProperty("kind", "lineBreak");
            segments.add(lineBreak);
        }
        JsonObject finalProse = new JsonObject();
        finalProse.addProperty("kind", "text");
        finalProse.addProperty("text", "A".repeat(80));
        segments.add(finalProse);
        text.add("segments", segments);

        assertEquals(1, ConversationMaterializer.parse(List.of(resource("conversation_ada", body))).size());
    }

    @Test
    void rejectsAConversationMessageBeyondTheExpandedLineBreakLimit() {
        JsonObject body = body();
        JsonObject text = body.getAsJsonArray("nodes").get(0).getAsJsonObject().getAsJsonObject("text");
        JsonArray segments = new JsonArray();
        for (int index = 0; index < 25; index++) {
            JsonObject prose = new JsonObject();
            prose.addProperty("kind", "text");
            prose.addProperty("text", "A");
            segments.add(prose);
            JsonObject lineBreak = new JsonObject();
            lineBreak.addProperty("kind", "lineBreak");
            segments.add(lineBreak);
        }
        JsonObject finalProse = new JsonObject();
        finalProse.addProperty("kind", "text");
        finalProse.addProperty("text", "A");
        segments.add(finalProse);
        text.add("segments", segments);

        assertThrows(InvalidRuntimeResourceException.class,
            () -> ConversationMaterializer.parse(List.of(resource("conversation_ada", body))));
    }

    @Test
    void countsAUnicodeGraphemeOnceWhenFormattingSplitsItAcrossRuns() throws Exception {
        JsonObject body = body();
        JsonArray segments = body.getAsJsonArray("nodes").get(0).getAsJsonObject()
            .getAsJsonObject("text").getAsJsonArray("segments");
        segments.get(0).getAsJsonObject().addProperty("text", "A".repeat(499) + "e");
        JsonObject accent = new JsonObject();
        accent.addProperty("kind", "text");
        accent.addProperty("text", "\u0301");
        JsonObject decorations = new JsonObject();
        decorations.addProperty("italic", true);
        accent.add("decorations", decorations);
        segments.add(accent);

        assertEquals(2, ConversationMaterializer.parse(List.of(resource("conversation_ada", body)))
            .getFirst().nodes().get("message_root").text().segments().size());
    }

    @Test
    void restoresBothBranchesAndRejectsAmbiguousOrCyclicPlans() throws Exception {
        JsonObject body = branchingBody();
        var parsed = ConversationMaterializer.parse(List.of(resource("branches", body))).getFirst();
        assertEquals("yes", parsed.branchChild("gate", true));
        assertEquals("no", parsed.branchChild("gate", false));
        // Preparing the same protected bytes after a restart reconstructs the same branch index.
        assertEquals(parsed.branches(), ConversationMaterializer.parse(List.of(resource("branches", body))).getFirst().branches());
        body.getAsJsonArray("edges").get(2).getAsJsonObject().addProperty("branch", "true");
        assertThrows(InvalidRuntimeResourceException.class, () -> ConversationMaterializer.parse(List.of(resource("branches", body))));
        JsonObject cyclic = branchingBody();
        cyclic.getAsJsonArray("edges").add(edge("yes", "gate"));
        assertThrows(InvalidRuntimeResourceException.class, () -> ConversationMaterializer.parse(List.of(resource("branches", cyclic))));
        JsonObject invalid = branchingBody();
        invalid.getAsJsonArray("nodes").get(1).getAsJsonObject().remove("condition");
        assertThrows(InvalidRuntimeResourceException.class, () -> ConversationMaterializer.parse(List.of(resource("branches", invalid))));
    }

    private static JsonObject branchingBody() {
        JsonObject body = body();
        JsonArray nodes = new JsonArray();
        nodes.add(node("message_root", "message", "Hello"));
        JsonObject gate = new JsonObject(); gate.addProperty("id", "gate"); gate.addProperty("kind", "condition");
        gate.add("condition", com.google.gson.JsonParser.parseString("{\"op\":\"eq\",\"left\":{\"kind\":\"variable\",\"variableKey\":\"story:trusted\"},\"right\":{\"kind\":\"literal\",\"value\":true}}"));
        nodes.add(gate); nodes.add(node("yes", "message", "Yes")); nodes.add(node("no", "message", "No"));
        body.add("nodes", nodes);
        JsonArray edges = new JsonArray(); edges.add(edge("message_root", "gate"));
        JsonObject yes = edge("gate", "yes"); yes.addProperty("branch", "true"); edges.add(yes);
        JsonObject no = edge("gate", "no"); no.addProperty("branch", "false"); edges.add(no);
        body.add("edges", edges); return body;
    }

    private static RuntimeResourceView resource(String key, JsonObject body) {
        return new RuntimeResourceView(key, "conversation", 4, body, List.of(), List.of());
    }

    private static JsonObject body() {
        JsonObject body = new JsonObject();
        body.addProperty("schemaVersion", 4);
        body.addProperty("id", "conversation_ada");
        body.addProperty("title", "Ada");
        body.addProperty("rootMessageId", "message_root");
        JsonArray nodes = new JsonArray();
        nodes.add(node("message_root", "message", "Ciao"));
        nodes.add(node("reply_yes", "reply", "Ci sto"));
        nodes.add(node("message_after_yes", "message", "Andiamo"));
        body.add("nodes", nodes);
        JsonArray edges = new JsonArray();
        edges.add(edge("message_root", "reply_yes"));
        edges.add(edge("reply_yes", "message_after_yes"));
        body.add("edges", edges);
        return body;
    }

    private static JsonObject node(String id, String kind, String text) {
        JsonObject node = new JsonObject();
        node.addProperty("id", id);
        node.addProperty("kind", kind);
        if ("message".equals(kind)) {
            JsonObject structured = new JsonObject();
            JsonArray segments = new JsonArray();
            JsonObject segment = new JsonObject();
            segment.addProperty("kind", "text");
            segment.addProperty("text", text);
            segments.add(segment);
            structured.add("segments", segments);
            node.add("text", structured);
        } else if ("reply".equals(kind)) {
            JsonArray parts = new JsonArray();
            parts.add(part("text", "text", text));
            node.add("text", parts);
        }
        return node;
    }

    private static JsonObject part(String kind, String field, String value) {
        JsonObject part = new JsonObject();
        part.addProperty("kind", kind);
        part.addProperty(field, value);
        return part;
    }

    private static JsonObject edge(String source, String target) {
        JsonObject edge = new JsonObject();
        edge.addProperty("source", source);
        edge.addProperty("target", target);
        return edge;
    }
}
