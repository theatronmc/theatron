package com.apeyron.theatron.plugin.link;

import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import java.util.List;
import java.util.Map;
import java.util.Set;

final class FramesModulesTest {
    @Test
    void parsesCompleteRequiredModuleArtifacts() {
        var payload = JsonParser.parseString("""
            {"modules":[
              {"kind":"module","id":"content","version":"0.3.0","api":1,
               "key":"plugin-module/theatron/0.3.0/theatron-content.jar",
               "sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
               "size":42,"required":true}
            ]}
            """).getAsJsonObject();

        var modules = Frames.modules(payload);
        assertEquals(1, modules.size());
        assertEquals("content", modules.getFirst().id());
        assertEquals(42, modules.getFirst().size());
    }

    @Test
    void rejectsMalformedCompleteManifestInsteadOfTurningItIntoARemoval() {
        var payload = JsonParser.parseString("""
            {"modules":[{"id":"../content","version":"0.3.0","api":1,
              "key":"plugin-module/content.jar",
              "sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
              "size":42,"required":true}]}
            """).getAsJsonObject();

        assertThrows(IllegalArgumentException.class, () -> Frames.modules(payload));
    }

    @Test
    void rejectsTheWholeDependencyManifestWhenOnePinIsMalformed() {
        var payload = JsonParser.parseString("""
            {"dependencies":[
              {"name":"Dynmap","version":"3.9","key":"provider/dynmap/Dynmap-3.9.jar",
               "sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","required":true},
              {"name":"Citizens","version":"2.0.43","key":"../citizens.jar",
               "sha256":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","required":true}
            ]}
            """).getAsJsonObject();

        assertThrows(IllegalArgumentException.class, () -> Frames.dependencies(payload));
    }

    @Test
    void acceptsTheCertifiedProviderKeyContract() {
        var payload = JsonParser.parseString("""
            {"dependencies":[
              {"name":"PacketEvents","version":"2.13.0",
               "key":"provider/packetevents/2.13.0/packetevents-spigot-2.13.0.jar",
               "sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
               "required":true}
            ]}
            """).getAsJsonObject();

        assertEquals("PacketEvents", Frames.dependencies(payload).getFirst().name());
    }

    @Test
    void parsesProviderCapabilityMetadataBesideLegacyArtifactPins() {
        var payload = JsonParser.parseString("""
            {
              "dependencies":[{
                "name":"FastAsyncWorldEdit","version":"2.15.4",
                "key":"provider/fawe/2.15.4.jar",
                "sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                "required":true,"providesCapabilities":["worldedit.api.v7"]
              }],
              "modules":[{
                "kind":"module","id":"regions","version":"0.3.0","api":1,
                "key":"plugin-module/theatron/0.3.0/theatron-regions.jar",
                "sha256":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
                "size":42,"required":true,"requiresProviders":[{
                  "capability":"worldedit.api.v7",
                  "candidates":["WorldEdit","FastAsyncWorldEdit"],
                  "recommended":"FastAsyncWorldEdit"
                }]
              }]
            }
            """).getAsJsonObject();

        assertEquals(List.of("worldedit.api.v7"),
            Frames.dependencies(payload).getFirst().providesCapabilities());
        var requirement = Frames.modules(payload).getFirst().requiresProviders().getFirst();
        assertEquals("worldedit.api.v7", requirement.capability());
        assertEquals(List.of("FastAsyncWorldEdit", "WorldEdit"), requirement.candidates());
        assertEquals("FastAsyncWorldEdit", requirement.recommended());
    }

    @Test
    void parsesReadyAndConflictPlansWithoutTreatingAConflictAsAnEmptyPlan() {
        var ready = JsonParser.parseString("""
            {"modulePlan":{"state":"ready","hash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","modules":[{},{}]}}
            """).getAsJsonObject();
        assertEquals(true, Frames.modulePlan(ready).ready());
        assertEquals(2, Frames.modulePlan(ready).desiredModules());

        var conflict = JsonParser.parseString("""
            {"modulePlan":{"state":"conflict","code":"missing-module","message":"map unavailable"}}
            """).getAsJsonObject();
        assertEquals(false, Frames.modulePlan(conflict).ready());
        assertEquals("map unavailable", Frames.modulePlan(conflict).message());
    }

    @Test
    void heartbeatRefreshesModuleHealthAfterTheInitialHello() throws Exception {
        var frame = Frames.parse(Frames.heartbeat(2, 20, 256, 1024,
            new Frames.ModuleHealth("a".repeat(64), 3, Set.of("map"), Map.of(),
                Map.of("regions", "quarantined"))));

        assertEquals("link.heartbeat", frame.type());
        assertEquals(3, frame.payload().getAsJsonObject("moduleHealth").get("desired").getAsInt());
        assertEquals("quarantined", frame.payload().getAsJsonObject("moduleHealth")
            .getAsJsonObject("quarantined").get("regions").getAsString());
    }

    @Test
    void helloCarriesCanonicallyOrderedBoundedProviderHealth() throws Exception {
        var providers = List.of(
            new Frames.ProviderHealth(
                "worldedit.api.v7", "unverified", "WorldEdit", "7.3.9", "abcdef123456",
                "2026-09-02T08:30:00Z", "FastAsyncWorldEdit", "2.15.4", null,
                List.of("regions")),
            new Frames.ProviderHealth(
                "luckperms.api.v5", "certified", "LuckPerms", "5.5.53", "123456abcdef",
                "2026-09-02T08:29:00Z", "LuckPerms", "5.5.53", null));

        var frame = Frames.parse(Frames.hello("0.3.0", "1.21.4", "Paper", 0,
            new Frames.ModuleHealth(null, 2, Set.of("permissions", "regions"), Map.of(), Map.of(),
                providers)));

        var health = frame.payload().getAsJsonObject("moduleHealth").getAsJsonArray("providers");
        assertEquals("luckperms.api.v5", health.get(0).getAsJsonObject().get("capability").getAsString());
        assertEquals("worldedit.api.v7", health.get(1).getAsJsonObject().get("capability").getAsString());
        assertEquals("abcdef123456", health.get(1).getAsJsonObject().get("fingerprint").getAsString());
        assertEquals("regions", health.get(1).getAsJsonObject().getAsJsonArray("affectedModules")
            .get(0).getAsString());
    }

    @Test
    void providerHealthRejectsACompleteArtifactDigest() {
        assertThrows(IllegalArgumentException.class, () -> new Frames.ProviderHealth(
            "luckperms.api.v5", "certified", "LuckPerms", "5.5.53", "a".repeat(64),
            "2026-09-02T08:30:00Z", "LuckPerms", "5.5.53", null));
    }

    @Test
    void providerHealthRejectsArtifactSecretsInItsReasonAtTheWireBoundary() {
        assertThrows(IllegalArgumentException.class, () -> new Frames.ProviderHealth(
            "luckperms.api.v5", "incompatible", "LuckPerms", "5.6.1", "abcdef123456",
            "2026-09-02T08:30:00Z", "LuckPerms", "5.5.53",
            "bad bytes " + "a".repeat(64) + " at provider/private/luckperms.jar"));
    }
}
