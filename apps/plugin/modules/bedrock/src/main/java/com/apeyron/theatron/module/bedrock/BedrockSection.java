package com.apeyron.theatron.module.bedrock;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.util.ArrayList;
import java.util.List;

/**
 * Java mirror of {@code BedrockPlanSection}: what this module needs besides the jars, as the plan
 * carries it. Field names are the wire names. {@code members} is local only: the Paper plugin names
 * of the Set's pins in the same plan, so a Set is claimed as running only while they all run.
 */
record BedrockSection(
    String setId,
    long seq,
    String geyserJavaVersion,
    List<String> bedrockVersions,
    String adapter,
    List<String> viaBlockVersions,
    List<String> members
) {
    private static final java.util.regex.Pattern SET_MEMBER_KEY =
        java.util.regex.Pattern.compile("^provider/(geyser|floodgate|viaversion|viabackwards)/");

    BedrockSection(String setId, long seq, String geyserJavaVersion, List<String> bedrockVersions,
                   String adapter, List<String> viaBlockVersions) {
        this(setId, seq, geyserJavaVersion, bedrockVersions, adapter, viaBlockVersions, List.of());
    }

    BedrockSection {
        members = members == null ? List.of() : List.copyOf(members);
        if (setId == null || setId.isBlank()) throw new IllegalArgumentException("bedrock section has no setId");
        bedrockVersions = bedrockVersions == null ? List.of() : List.copyOf(bedrockVersions);
        viaBlockVersions = viaBlockVersions == null ? null : List.copyOf(viaBlockVersions);
    }

    static BedrockSection parse(JsonObject section) {
        return new BedrockSection(
            string(section, "setId"),
            section.has("seq") && section.get("seq").isJsonPrimitive() ? section.get("seq").getAsLong() : 0,
            string(section, "geyserJavaVersion"),
            strings(section.get("bedrockVersions")),
            string(section, "adapter"),
            section.has("viaBlockVersions") ? strings(section.get("viaBlockVersions")) : null,
            strings(section.get("members")));
    }

    /** The section of a committed plan, with its Set members read from the plan's own pins. */
    static BedrockSection fromPlan(JsonObject section, JsonObject plan) {
        List<String> members = new ArrayList<>();
        JsonElement pins = plan.get("dependencies");
        if (pins != null && pins.isJsonArray()) {
            for (JsonElement pin : pins.getAsJsonArray()) {
                if (!pin.isJsonObject()) continue;
                String key = string(pin.getAsJsonObject(), "key");
                String name = string(pin.getAsJsonObject(), "name");
                if (key != null && name != null && SET_MEMBER_KEY.matcher(key).find()) members.add(name);
            }
        }
        BedrockSection parsed = parse(section);
        return new BedrockSection(parsed.setId(), parsed.seq(), parsed.geyserJavaVersion(),
            parsed.bedrockVersions(), parsed.adapter(), parsed.viaBlockVersions(), members);
    }

    JsonObject toJson() {
        JsonObject json = new JsonObject();
        json.addProperty("setId", setId);
        json.addProperty("seq", seq);
        if (geyserJavaVersion != null) json.addProperty("geyserJavaVersion", geyserJavaVersion);
        json.add("bedrockVersions", array(bedrockVersions));
        if (adapter != null) json.addProperty("adapter", adapter);
        if (viaBlockVersions != null) json.add("viaBlockVersions", array(viaBlockVersions));
        if (!members.isEmpty()) json.add("members", array(members));
        return json;
    }

    private static String string(JsonObject json, String field) {
        JsonElement value = json.get(field);
        return value != null && value.isJsonPrimitive() ? value.getAsString() : null;
    }

    private static List<String> strings(JsonElement value) {
        List<String> out = new ArrayList<>();
        if (value == null || !value.isJsonArray()) return out;
        for (JsonElement item : value.getAsJsonArray()) {
            if (item.isJsonPrimitive()) out.add(item.getAsString());
        }
        return out;
    }

    private static JsonArray array(List<String> values) {
        JsonArray array = new JsonArray();
        values.forEach(array::add);
        return array;
    }
}
