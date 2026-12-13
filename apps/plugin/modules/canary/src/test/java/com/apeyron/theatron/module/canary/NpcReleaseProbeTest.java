package com.apeyron.theatron.module.canary;

import com.apeyron.theatron.api.npc.NpcProvider;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Base64;
import java.nio.charset.StandardCharsets;
import com.google.gson.JsonParser;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class NpcReleaseProbeTest {
    @Test
    void exercisesMojangAndSignedTextureThroughTheProviderNeutralPort() {
        CapturingProvider provider = new CapturingProvider();

        NpcProvider.ApplyResult result = NpcReleaseProbe.run(provider);

        assertEquals(2, result.created());
        assertEquals("release-probe", provider.owner);
        assertEquals(2, provider.deployment.definitions().size());
        var mojang = provider.deployment.definitions().get(0).properties();
        assertTrue(mojang.containsKey("theatron:npc.skin.account"));
        assertFalse(mojang.containsKey("theatron:npc.skin.signed-texture"));
        var preset = provider.deployment.definitions().get(1).properties();
        assertFalse(preset.containsKey("theatron:npc.skin.account"));
        assertTrue(preset.containsKey("theatron:npc.skin.signed-texture"));
        String encoded = preset.get("theatron:npc.skin.signed-texture").value()
            .getAsJsonObject().get("value").getAsString();
        String decoded = new String(Base64.getDecoder().decode(encoded), StandardCharsets.UTF_8);
        String textureUrl = JsonParser.parseString(decoded).getAsJsonObject()
            .getAsJsonObject("textures").getAsJsonObject("SKIN").get("url").getAsString();
        assertTrue(textureUrl.matches("https://textures[.]minecraft[.]net/texture/[a-f0-9]{64}"));
        assertEquals(2, provider.deployment.placements().size());
    }

    @Test
    void waitsForTwoConsecutiveSettledObservationsBeforeReportingSuccess() {
        CapturingProvider provider = new CapturingProvider();
        NpcReleaseProbe.Completion completion = new NpcReleaseProbe.Completion();

        assertFalse(NpcReleaseProbe.ready(provider));
        assertFalse(completion.observe(false));
        provider.ready = true;
        assertFalse(completion.observe(NpcReleaseProbe.ready(provider)));
        assertTrue(completion.observe(NpcReleaseProbe.ready(provider)));
    }

    private static final class CapturingProvider implements NpcProvider {
        private String owner;
        private Deployment deployment;
        private boolean ready;

        @Override public ApplyResult replace(Deployment deployment) {
            return replaceOwned("deployment", deployment);
        }

        @Override public ApplyResult replaceOwned(String owner, Deployment deployment) {
            this.owner = owner;
            this.deployment = deployment;
            return new ApplyResult(2, 0, 0, List.of());
        }

        @Override public boolean ownedDeploymentReady(String owner) { return ready; }

        @Override public String describe() { return "fake"; }
    }
}
