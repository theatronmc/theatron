package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.extensions.standard.CanonicalJson;
import com.apeyron.theatron.plugin.extensions.ExtensionCoordinator;
import com.apeyron.theatron.plugin.runtime.RuntimeSnapshot;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;

/** Verified-host publication boundary fixture, not an Engine-authored or sealed deployment. */
final class ItemPublicationFixture {
    private ItemPublicationFixture() {}

    static RuntimeSnapshot snapshot(ExtensionCoordinator coordinator, JsonObject sourceGraph, String id,
                                    boolean consume, String message) throws Exception {
        return snapshot(coordinator, sourceGraph, id, consume, message, 20);
    }

    static RuntimeSnapshot snapshot(ExtensionCoordinator coordinator, JsonObject sourceGraph, String id,
                                    boolean consume, String message, int cooldownTicks) throws Exception {
        return snapshot(coordinator, Map.of("use", prepared(sourceGraph, message)), id, consume, cooldownTicks);
    }

    /** One Item with several bindings, each owning its program exactly as given. */
    static RuntimeSnapshot snapshot(ExtensionCoordinator coordinator, Map<String, JsonObject> programs, String id,
                                    int cooldownTicks) throws Exception {
        return snapshot(coordinator, programs, id, false, cooldownTicks);
    }

    /** As above, with the Item publishing {@code capabilities} (projection-shaped) instead of none. */
    static RuntimeSnapshot snapshot(ExtensionCoordinator coordinator, Map<String, JsonObject> programs, String id,
                                    int cooldownTicks, JsonArray capabilities) throws Exception {
        return snapshot(coordinator, programs, id, false, cooldownTicks, capabilities);
    }

    private static RuntimeSnapshot snapshot(ExtensionCoordinator coordinator, Map<String, JsonObject> programs, String id,
                                            boolean consume, int cooldownTicks) throws Exception {
        return snapshot(coordinator, programs, id, consume, cooldownTicks, new JsonArray());
    }

    private static JsonObject prepared(JsonObject sourceGraph, String message) {
        var graph = sourceGraph.deepCopy();
        var nodes = graph.getAsJsonArray("nodes");
        for (int index = nodes.size() - 1; index >= 0; index--) {
            var node = nodes.get(index).getAsJsonObject();
            String nodeId = node.get("id").getAsString();
            if (nodeId.equals("flag") || nodeId.equals("branch")) nodes.remove(index);
            else if (nodeId.equals("click")) node.add("execution", JsonParser.parseString(
                "[{\"output\":\"out\",\"node\":\"use\",\"input\":\"in\"}]"));
            else if (nodeId.equals("message")) node.getAsJsonObject("configuration").addProperty("message", message);
        }
        var order = new JsonArray();
        for (var node : graph.getAsJsonArray("executionOrder"))
            if (!List.of("flag", "branch").contains(node.getAsString())) order.add(node.deepCopy());
        graph.add("executionOrder", order);
        return graph;
    }

    private static RuntimeSnapshot snapshot(ExtensionCoordinator coordinator, Map<String, JsonObject> programs, String id,
                                            boolean consume, int cooldownTicks, JsonArray capabilities) throws Exception {
        var bindings = new TreeMap<>(programs);
        var content = ContentRuntimeFixture.json();
        var body = content.getAsJsonObject("body");
        for (String key : List.of("mechanics", "recipes")) body.add(key, new JsonArray());
        body.add("capabilities", capabilities.deepCopy());
        var interactions = new JsonArray();
        for (String binding : bindings.keySet()) interactions.add(JsonParser.parseString(
            "{\"id\":\"" + binding + "\",\"cooldownTicks\":" + cooldownTicks + ",\"consumeOne\":" + consume + "}"));
        body.add("interactions", interactions);
        String definitionHash = CanonicalJson.digest(body);
        body.addProperty("definitionSha256", definitionHash);

        var host = coordinator.publicationSnapshot();
        var dependencies = new JsonObject();
        dependencies.addProperty("protocol", 1); dependencies.addProperty("target", host.platform().getTarget());
        var roots = new JsonArray(); var releases = new JsonArray();
        var contracts = new TreeMap<String, JsonObject>();
        for (var artifact : host.artifacts()) {
            String releaseId = UUID.randomUUID().toString();
            roots.add(releaseId);
            var release = new JsonObject();
            release.addProperty("releaseId", releaseId); release.addProperty("extensionId", artifact.getId());
            release.addProperty("version", artifact.getVersion()); release.addProperty("artifactSha256", artifact.getArtifactSha256());
            release.addProperty("manifestSha256", artifact.getManifestSha256()); releases.add(release);
            artifact.manifest().getAsJsonArray("modules").forEach(raw -> {
                var contract = raw.getAsJsonObject(); contracts.put(contract.get("id").getAsString(), contract);
            });
        }
        var modules = new JsonArray(); contracts.values().forEach(modules::add);
        dependencies.add("roots", roots); dependencies.add("releases", releases); dependencies.add("modules", modules);
        var lock = new JsonObject(); lock.addProperty("protocol", 1); lock.addProperty("runtimeAbi", 7);
        lock.add("dependencyLock", dependencies);
        var references = new JsonArray(); var reference = new JsonObject();
        reference.addProperty("kind", "theatron:item"); reference.addProperty("key", content.get("key").getAsString());
        reference.addProperty("sha256", definitionHash); references.add(reference); lock.add("resources", references);
        String lockHash = CanonicalJson.digest(lock); lock.addProperty("lockSha256", lockHash);
        var context = RuntimeMaterializationContext.verified(id, "f".repeat(64), host.platform().getTarget(),
            ContentRuntimeFixture.PRESENTATION_HASH, ContentRuntimeFixture.context().resourcePack().orElseThrow());
        var resources = new ArrayList<RuntimeSnapshot.RuntimeResource>(List.of(
            new RuntimeSnapshot.RuntimeResource(content.get("key").getAsString(), "theatron:content.item", 1, body,
                List.of("content", "content:item-runtime-v1"), List.of()),
            new RuntimeSnapshot.RuntimeResource("server:extension-lock", "theatron:extensions.lock", 1, lock, List.of("flow:extensions-v1"), List.of())));
        for (var program : bindings.entrySet()) {
            var published = new JsonObject(); published.addProperty("protocol", 1); published.addProperty("lockSha256", lockHash);
            published.addProperty("graphSha256", CanonicalJson.digest(program.getValue())); published.add("compiled", program.getValue());
            resources.add(new RuntimeSnapshot.RuntimeResource("item:interaction/" + content.get("key").getAsString() + "/" + program.getKey(),
                "theatron:flow.graph", 1, published, List.of("flow:extensions-v1"), List.of()));
        }
        return new RuntimeSnapshot(2, List.copyOf(resources), List.of(), List.of("content", "content:item-runtime-v1", "flow:extensions-v1"),
            "f".repeat(64), context);
    }
}
