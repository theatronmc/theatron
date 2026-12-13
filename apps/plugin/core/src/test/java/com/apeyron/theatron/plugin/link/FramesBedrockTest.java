package com.apeyron.theatron.plugin.link;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;

/** The additive Bedrock Support fields on the link (ADR-0147); gateway protocol stays 1. */
final class FramesBedrockTest {

    @Test
    void aModuleReportRidesModuleHealthUnderItsIdAndNeverReplacesAKernelField() throws Exception {
        var bedrock = JsonParser.parseString("{\"state\":\"active\",\"geyserEnabled\":true,"
            + "\"floodgateEnabled\":true,\"listeningPort\":25565}").getAsJsonObject();
        var health = new Frames.ModuleHealth("a".repeat(64), 1, Set.of("bedrock"), Map.of(), Map.of(),
            List.of(), Map.of("bedrock", bedrock, "loaded", new JsonObject()));

        var hello = Frames.parse(Frames.hello("0.3.8", "1.21.4", "Paper", 0, health)).payload();
        var heartbeat = Frames.parse(Frames.heartbeat(0, 20, 1, 2, health)).payload();

        for (JsonObject payload : List.of(hello, heartbeat)) {
            var moduleHealth = payload.getAsJsonObject("moduleHealth");
            assertEquals(bedrock, moduleHealth.getAsJsonObject("bedrock"));
            assertTrue(moduleHealth.get("loaded").isJsonArray(), "a kernel field is never a module's");
        }
    }

    @Test
    void anUpstreamUrlIsReadFromThePinAndAbsentOtherwise() {
        var payload = JsonParser.parseString("""
            {"dependencies":[
              {"kind":"plugin","name":"ViaVersion","version":"5.12.0","key":"provider/viaversion/ViaVersion-5.12.0.jar",
               "upstreamUrl":"https://hangarcdn.papermc.io/plugins/ViaVersion/ViaVersion/versions/5.12.0/PAPER/ViaVersion-5.12.0.jar",
               "sha256":"%s","required":true},
              {"kind":"plugin","name":"Geyser-Spigot","version":"2.11.3","key":"provider/geyser/geyser-2.11.3-1246.jar",
               "sha256":"%s","required":true}
            ]}""".formatted("a".repeat(64), "b".repeat(64))).getAsJsonObject();

        var dependencies = Frames.dependencies(payload);

        assertTrue(dependencies.get(0).upstreamUrl().startsWith("https://hangarcdn.papermc.io/"));
        assertNull(dependencies.get(1).upstreamUrl());
    }

    @Test
    void onlyASetMemberInABedrockPlanMayBeOptional() {
        String pins = """
            {%s"dependencies":[
              {"kind":"plugin","name":"Geyser-Spigot","version":"2.11.3","key":"provider/geyser/g.jar",
               "sha256":"%s","required":false}
            ]}""";
        String sha = "a".repeat(64);
        String bedrockPlan = "\"modulePlan\":{\"state\":\"ready\",\"hash\":\"" + "b".repeat(64)
            + "\",\"bedrock\":{\"setId\":\"s\"}},";

        var optional = Frames.dependencies(JsonParser.parseString(pins.formatted(bedrockPlan, sha)).getAsJsonObject());
        assertFalse(optional.getFirst().required());

        assertThrows(IllegalArgumentException.class, () -> Frames.dependencies(
            JsonParser.parseString(pins.formatted("", sha)).getAsJsonObject()), "no bedrock section");
        assertThrows(IllegalArgumentException.class, () -> Frames.dependencies(JsonParser.parseString(
            pins.formatted(bedrockPlan, sha).replace("provider/geyser/", "provider/citizens/")).getAsJsonObject()),
            "not a Set member");
    }

    @Test
    void aReadyPlanKeepsItsBedrockSectionAndRejectsAMalformedOne() {
        var plan = new JsonObject();
        plan.addProperty("state", "ready");
        plan.addProperty("hash", "c".repeat(64));
        plan.add("modules", new JsonArray());
        var payload = new JsonObject();
        payload.add("modulePlan", plan);
        assertNull(Frames.modulePlan(payload).bedrock());

        var bedrock = new JsonObject();
        bedrock.addProperty("setId", "set-1");
        plan.add("bedrock", bedrock);
        assertEquals("set-1", Frames.modulePlan(payload).bedrock().get("setId").getAsString());

        plan.add("bedrock", new JsonObject());
        assertThrows(IllegalArgumentException.class, () -> Frames.modulePlan(payload));
    }
}
