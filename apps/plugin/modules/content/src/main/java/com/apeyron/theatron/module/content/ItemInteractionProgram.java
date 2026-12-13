package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.content.ItemEventsContract.Kind;
import com.apeyron.theatron.api.content.ItemInteractionFilter;
import com.google.gson.JsonObject;
import java.util.ArrayList;

/** Immutable Item route only. The shared host still qualifies and executes the graph. */
record ItemInteractionProgram(String itemKey, String bindingId, String root, Kind kind, ItemInteractionFilter filter) {
    ItemInteractionProgram(String itemKey, String bindingId, String root, Kind kind) {
        this(itemKey, bindingId, root, kind, ItemInteractionFilter.fromJson(new JsonObject()));
    }
    String graphKey() { return "item:interaction/" + itemKey + "/" + bindingId; }

    static ItemInteractionProgram capture(RuntimeMaterializationContext context, String itemKey, String bindingId, boolean consumeOne)
        throws InvalidRuntimeResourceException {
        String key = "item:interaction/" + itemKey + "/" + bindingId;
        var resource = context.resources().find("theatron:flow.graph", key).orElseThrow(() ->
            new InvalidRuntimeResourceException("Missing Item interaction program: " + key));
        try {
            if (!resource.kind().equals("theatron:flow.graph") || !resource.key().equals(key) || resource.schemaVersion() != 1)
                throw new IllegalArgumentException("Program resource identity does not match binding");
            var graph = resource.body().getAsJsonObject("compiled");
            if (!graph.get("scope").getAsString().equals("player"))
                throw new IllegalArgumentException("Item programs require player scope");
            var roots = new ArrayList<JsonObject>();
            var admissions = new ArrayList<JsonObject>();
            var nodes = graph.getAsJsonArray("nodes");
            if (nodes.size() > 256) throw new IllegalArgumentException("Item program node limit exceeded");
            for (var raw : nodes) {
                var node = raw.getAsJsonObject();
                String entry = node.get("entryId").getAsString();
                if (java.util.Arrays.stream(Kind.values()).anyMatch(value -> entryId(value).equals(entry))) roots.add(node);
                if (entry.equals("theatron:item.use")) admissions.add(node);
            }
            if (roots.size() != 1 || admissions.size() != 1)
                throw new IllegalArgumentException("One owning Item event and admission are required");
            var event = roots.getFirst();
            var admission = admissions.getFirst();
            var kind = java.util.Arrays.stream(Kind.values())
                .filter(value -> entryId(value).equals(event.get("entryId").getAsString())).findFirst().orElseThrow();
            if (consumeOne && kind != Kind.INTERACT)
                throw new IllegalArgumentException("Only physical Item interactions may consume another item");
            String root = event.get("id").getAsString();
            if (!root.matches("[a-z][a-zA-Z0-9_]{0,63}") || !owns(event, itemKey) || !owns(admission, itemKey)
                || !admission.getAsJsonObject("configuration").get("bindingId").getAsString().equals(bindingId))
                throw new IllegalArgumentException("Item program does not match binding ownership");
            boolean source = false;
            for (var raw : admission.getAsJsonArray("inputs")) {
                var input = raw.getAsJsonObject();
                if (input.get("context").getAsString().equals("theatron:item.details")) {
                    if (source || !input.get("node").getAsString().equals(root)
                        || !input.get("output").getAsString().equals("details"))
                        throw new IllegalArgumentException("Admission source must be its owning event");
                    source = true;
                }
            }
            if (!source) throw new IllegalArgumentException("Admission source is missing");
            return new ItemInteractionProgram(itemKey, bindingId, root, kind,
                ItemInteractionFilter.fromJson(kind == Kind.INTERACT ? event.getAsJsonObject("configuration") : new JsonObject()));
        } catch (RuntimeException failure) {
            throw new InvalidRuntimeResourceException("Invalid Item interaction program " + key + ": " + failure.getMessage());
        }
    }

    private static String entryId(Kind kind) {
        return "theatron:item." + kind.name().toLowerCase(java.util.Locale.ROOT).replace('_', '-');
    }

    private static boolean owns(JsonObject node, String itemKey) {
        var item = node.getAsJsonObject("configuration").getAsJsonObject("item");
        return item.get("kind").getAsString().equals("theatron:item") && item.get("key").getAsString().equals(itemKey);
    }
}
