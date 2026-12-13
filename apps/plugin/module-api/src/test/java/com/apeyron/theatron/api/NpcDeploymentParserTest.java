package com.apeyron.theatron.api;

import com.apeyron.theatron.api.npc.NpcDeploymentParser;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

final class NpcDeploymentParserTest {
    private static final String VALID = """
        {"schemaVersion":1,"replace":true,"definitions":[{
          "schemaVersion":2,"id":"academy:ada","name":"Ada","entityType":"minecraft:player",
          "lifecycle":{"mode":"persistent","respawn":{"enabled":true,"delaySeconds":30}},
          "properties":{"theatron:npc.navigation.speed":{"type":"decimal","value":1.2}},
          "traits":[]
        }],"placements":[{
          "key":"ada-yard","definitionKey":"academy:ada","worldKey":"world",
          "position":{"x":1,"y":null,"z":2,"yaw":90,"pitch":0}
        }]}
        """;

    @Test void parsesTypedDocumentAndPreservesGroundResolution() {
        var deployment = NpcDeploymentParser.parse(JsonParser.parseString(VALID).getAsJsonObject());
        assertEquals("academy:ada", deployment.definitions().getFirst().id());
        assertEquals(1.2, deployment.definitions().getFirst().properties()
            .get("theatron:npc.navigation.speed").value().getAsDouble());
        assertNull(deployment.placements().getFirst().position().y());
    }

    @Test void ignoresTheRetiredInteractionsAnOlderSnapshotStillHolds() {
        var payload = JsonParser.parseString(VALID).getAsJsonObject();
        payload.getAsJsonArray("definitions").get(0).getAsJsonObject().add("interactions", JsonParser.parseString("""
            [{"id":"hello","trigger":"right-click","movement":"continue","cooldownSeconds":1,"radiusBlocks":4,
              "actions":[{"type":"message","text":"Ciao"}]}]
            """));
        var withKey = NpcDeploymentParser.parse(payload);
        var withoutKey = NpcDeploymentParser.parse(JsonParser.parseString(VALID).getAsJsonObject());
        assertEquals(withoutKey, withKey);
    }

    @Test void rejectsDanglingReferencesBeforeRuntime() {
        var payload = JsonParser.parseString(VALID).getAsJsonObject();
        payload.getAsJsonArray("placements").get(0).getAsJsonObject().addProperty("definitionKey", "academy:missing");
        assertThrows(IllegalArgumentException.class, () -> NpcDeploymentParser.parse(payload));
    }

    @Test void rejectsDuplicatePlacementKeys() {
        var payload = JsonParser.parseString(VALID).getAsJsonObject();
        payload.getAsJsonArray("placements").add(payload.getAsJsonArray("placements").get(0).deepCopy());
        assertThrows(IllegalArgumentException.class, () -> NpcDeploymentParser.parse(payload));
    }

    @Test void rejectsEmbeddedPlacementGraphs() {
        var payload = JsonParser.parseString(VALID).getAsJsonObject();
        payload.add("flows", JsonParser.parseString("""
            [{"placementKey":"ada-yard","nodes":[
              {"id":"event","nodeType":"event.npc-interaction","config":{"trigger":"right-click"}},
              {"id":"message","nodeType":"action.message","config":{"message":"Ciao"}}
            ],"edges":[{"source":"event","target":"message"}]}]
            """));
        assertThrows(IllegalArgumentException.class, () -> NpcDeploymentParser.parse(payload));
    }

    @Test void rejectsFlowForUnknownPlacement() {
        var payload = JsonParser.parseString(VALID).getAsJsonObject();
        payload.add("flows", JsonParser.parseString("""
            [{"placementKey":"missing","nodes":[],"edges":[]}]
            """));
        assertThrows(IllegalArgumentException.class, () -> NpcDeploymentParser.parse(payload));
    }

    @Test void normalizesEquivalentYawAndKeepsFractionalPitch() {
        var payload = JsonParser.parseString(VALID).getAsJsonObject();
        var position = payload.getAsJsonArray("placements").get(0).getAsJsonObject().getAsJsonObject("position");
        position.addProperty("yaw", 360.5);
        position.addProperty("pitch", -12.5);
        var parsed = NpcDeploymentParser.parse(payload);
        assertEquals(0.5f, parsed.placements().getFirst().position().yaw());
        assertEquals(-12.5f, parsed.placements().getFirst().position().pitch());
    }

    @Test void rejectsPitchOutsideLookRange() {
        var payload = JsonParser.parseString(VALID).getAsJsonObject();
        payload.getAsJsonArray("placements").get(0).getAsJsonObject()
            .getAsJsonObject("position").addProperty("pitch", 90.1);
        assertThrows(IllegalArgumentException.class, () -> NpcDeploymentParser.parse(payload));
    }

    @Test void rejectsConflictingFlatAndNestedAngles() {
        var payload = JsonParser.parseString(VALID).getAsJsonObject();
        var placement = payload.getAsJsonArray("placements").get(0).getAsJsonObject();
        placement.addProperty("yaw", 10);
        assertThrows(IllegalArgumentException.class, () -> NpcDeploymentParser.parse(payload));
    }
}
