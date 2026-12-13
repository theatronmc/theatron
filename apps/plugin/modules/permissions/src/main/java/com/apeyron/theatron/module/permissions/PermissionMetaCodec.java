package com.apeyron.theatron.module.permissions;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.minimessage.MiniMessage;
import net.kyori.adventure.text.minimessage.tag.resolver.TagResolver;
import net.kyori.adventure.text.minimessage.tag.standard.StandardTags;
import net.kyori.adventure.text.serializer.legacy.LegacyComponentSerializer;

/** Safe, provider-neutral boundary between structured permission text and provider strings. */
final class PermissionMetaCodec {
    private static final MiniMessage MINI = MiniMessage.builder().strict(true).tags(TagResolver.builder()
        .resolver(StandardTags.color()).resolver(StandardTags.decorations()).resolver(StandardTags.rainbow()).build()).build();
    private static final MiniMessage ESCAPER = MiniMessage.miniMessage();

    private PermissionMetaCodec() {}

    static String providerValue(JsonObject value) {
        if (value.has("source") && value.get("source").isJsonObject()) {
            JsonObject source = value.getAsJsonObject("source");
            if (source.has("value") && source.get("value").isJsonPrimitive()) return source.get("value").getAsString();
        }
        if (!value.has("style") || !value.get("style").isJsonObject()) {
            return string(value, value.has("value") ? "value" : "text");
        }
        JsonObject style = value.getAsJsonObject("style");
        JsonObject paint = style.getAsJsonObject("paint");
        String paintTag = "rainbow".equals(string(paint, "kind")) ? "rainbow" : "color:" + string(paint, "color").toUpperCase(java.util.Locale.ROOT);
        java.util.List<String> tags = new java.util.ArrayList<>(); tags.add(paintTag);
        JsonObject decorations = style.has("decorations") ? style.getAsJsonObject("decorations") : new JsonObject();
        if (enabled(decorations, "bold")) tags.add("bold");
        if (enabled(decorations, "italic")) tags.add("italic");
        if (enabled(decorations, "underline")) tags.add("underlined");
        if (enabled(decorations, "strikethrough")) tags.add("strikethrough");
        StringBuilder output = new StringBuilder(); tags.forEach(tag -> output.append('<').append(tag).append('>'));
        output.append(ESCAPER.escapeTags(string(style, "text")).replace("<", "\\<").replace(">", "\\>"));
        for (int index = tags.size() - 1; index >= 0; index--) output.append("</").append(tags.get(index).split(":", 2)[0]).append('>');
        return output.toString();
    }

    static Component component(String raw) {
        try {
            if (raw.matches("(?is).*?(?:§|&)k.*")) return Component.text(raw);
            if (raw.indexOf('§') >= 0) return LegacyComponentSerializer.legacySection().deserialize(raw);
            if (raw.matches(".*&(?:[0-9a-fA-F]|[l-oL-O]|[rR]).*")) return LegacyComponentSerializer.legacyAmpersand().deserialize(raw);
            if (raw.indexOf('<') >= 0) return MINI.deserialize(raw);
            return Component.text(raw);
        } catch (RuntimeException unsupported) {
            return Component.text(raw);
        }
    }

    private static boolean enabled(JsonObject object, String key) {
        JsonElement value = object.get(key);
        return value != null && value.isJsonPrimitive() && value.getAsBoolean();
    }

    private static String string(JsonObject object, String key) {
        JsonElement value = object.get(key);
        if (value == null || !value.isJsonPrimitive()) throw new IllegalArgumentException("missing " + key);
        return value.getAsString();
    }
}
