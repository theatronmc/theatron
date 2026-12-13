package com.apeyron.theatron.module.permissions;

import com.google.gson.JsonObject;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

final class PermissionMetaCodecTest {
    private static final PlainTextComponentSerializer PLAIN = PlainTextComponentSerializer.plainText();

    @Test
    void preservesImportedSourceAndSerializesEditedStyleCanonically() {
        JsonObject imported = meta("[Admin]", "#FF5555", true);
        JsonObject source = new JsonObject(); source.addProperty("syntax", "legacy_ampersand");
        source.addProperty("value", "&c&l[Admin]"); imported.add("source", source);
        assertEquals("&c&l[Admin]", PermissionMetaCodec.providerValue(imported));

        imported.remove("source");
        assertEquals("<color:#FF5555><bold>[Admin]</bold></color>", PermissionMetaCodec.providerValue(imported));
    }

    @Test
    void escapesAuthoredTagsAndRendersOnlyTheAcceptedProfile() {
        JsonObject authored = meta("<Admin>", "#55FF55", false);
        assertEquals("<color:#55FF55>\\<Admin\\></color>", PermissionMetaCodec.providerValue(authored));
        assertEquals("VIP", PLAIN.serialize(PermissionMetaCodec.component("<rainbow><italic>VIP</italic></rainbow>")));
        assertEquals("<click:run_command:'/op me'>Admin</click>",
            PLAIN.serialize(PermissionMetaCodec.component("<click:run_command:'/op me'>Admin</click>")));
    }

    @Test
    void readsLegacyValuesAndKeepsLegacyResourcesUnchanged() {
        JsonObject legacy = new JsonObject(); legacy.addProperty("value", "§cAdmin");
        assertEquals("§cAdmin", PermissionMetaCodec.providerValue(legacy));
        assertEquals("Admin", PLAIN.serialize(PermissionMetaCodec.component("§cAdmin")));
        assertEquals("&kHidden", PLAIN.serialize(PermissionMetaCodec.component("&kHidden")));
        assertEquals("§kHidden", PLAIN.serialize(PermissionMetaCodec.component("§kHidden")));
    }

    private static JsonObject meta(String text, String color, boolean bold) {
        JsonObject value = new JsonObject(); value.addProperty("value", text);
        JsonObject style = new JsonObject(); style.addProperty("text", text);
        JsonObject paint = new JsonObject(); paint.addProperty("kind", "solid"); paint.addProperty("color", color);
        style.add("paint", paint);
        if (bold) { JsonObject decorations = new JsonObject(); decorations.addProperty("bold", true); style.add("decorations", decorations); }
        value.add("style", style);
        return value;
    }
}
