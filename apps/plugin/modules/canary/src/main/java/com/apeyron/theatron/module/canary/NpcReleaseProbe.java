package com.apeyron.theatron.module.canary;

import com.apeyron.theatron.api.npc.NpcProvider;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;

import java.util.List;
import java.util.Map;
import java.util.Base64;
import java.nio.charset.StandardCharsets;

final class NpcReleaseProbe {
    static final String OWNER = "release-probe";

    private NpcReleaseProbe() {}

    static NpcProvider.ApplyResult run(NpcProvider provider) {
        NpcProvider.Definition mojang = definition("release-probe:mojang", "Release Mojang", Map.of(
            "theatron:npc.skin.account", new NpcProvider.PropertyValue("text", new JsonPrimitive("Notch"))
        ));
        JsonObject signed = new JsonObject();
        signed.addProperty("cacheKey", "release-probe-signed-texture");
        signed.addProperty("model", "classic");
        String textureDocument = "{\"timestamp\":0,\"profileId\":\"00000000000000000000000000000000\","
            + "\"profileName\":\"ReleaseProbe\",\"textures\":{\"SKIN\":{\"url\":"
            + "\"https://textures.minecraft.net/texture/" + "a".repeat(64) + "\"}}}";
        signed.addProperty("value", Base64.getEncoder().encodeToString(
            textureDocument.getBytes(StandardCharsets.UTF_8)));
        signed.addProperty("signature", "c2lnbmF0dXJl");
        NpcProvider.Definition preset = definition("release-probe:preset", "Release Preset", Map.of(
            "theatron:npc.skin.signed-texture", new NpcProvider.PropertyValue("object", signed)
        ));
        return provider.replaceOwned(OWNER, new NpcProvider.Deployment(
            List.of(mojang, preset),
            List.of(
                placement("release-probe-mojang", mojang.id(), 0),
                placement("release-probe-preset", preset.id(), 2)
            )));
    }

    static boolean ready(NpcProvider provider) {
        return provider.ownedDeploymentReady(OWNER);
    }

    static final class Completion {
        private int consecutiveReady;

        boolean observe(boolean ready) {
            consecutiveReady = ready ? consecutiveReady + 1 : 0;
            return consecutiveReady >= 2;
        }
    }

    private static NpcProvider.Definition definition(
        String id,
        String name,
        Map<String, NpcProvider.PropertyValue> properties
    ) {
        return new NpcProvider.Definition(
            2, id, name, "minecraft:player", "persistent", null, true, 20,
            properties, List.of(), Map.of()
        );
    }

    private static NpcProvider.Placement placement(String key, String definitionKey, double x) {
        return new NpcProvider.Placement(
            key, definitionKey, "world", new NpcProvider.Position(x, 80.0, 0, 0, 0), Map.of()
        );
    }
}
