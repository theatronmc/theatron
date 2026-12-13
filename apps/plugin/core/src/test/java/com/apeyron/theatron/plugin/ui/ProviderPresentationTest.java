package com.apeyron.theatron.plugin.ui;

import com.apeyron.theatron.plugin.provider.ProviderResolution;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class ProviderPresentationTest {
    private static final PlainTextComponentSerializer PLAIN = PlainTextComponentSerializer.plainText();

    @Test
    void statusShowsBoundedEvidenceAndFeatureScopedRecoveryWithoutArtifactSecrets() {
        ProviderResolution provider = resolution(
            ProviderResolution.State.INCOMPATIBLE,
            "LuckPerms",
            "5.6.1",
            "123456abcdef",
            "Provider probe failed: User manager unavailable");

        String text = plain(ProviderPresentation.status(List.of(provider)));

        assertTrue(text.contains("PROVIDER STATUS"));
        assertTrue(text.contains("luckperms.api.v5: incompatible"));
        assertTrue(text.contains("Detected: LuckPerms 5.6.1 (123456abcdef)"));
        assertTrue(text.contains("Affected module: permissions"));
        assertTrue(text.contains("Recommended: LuckPerms 5.5.53"));
        assertTrue(text.contains("Probed at: 2026-09-02T12:00:00Z"));
        assertTrue(text.contains("User manager unavailable"));
        assertFalse(text.contains("provider/luckperms"));
        assertFalse(text.matches("(?s).*[a-f0-9]{64}.*"));
    }

    @Test
    void linkTreatsUnverifiedAsAReadyAdvisoryAndProbeFailureAsScopedDegradation() {
        String advisory = plain(ProviderPresentation.linkSummary(
            "ready-with-advisories",
            List.of(resolution(ProviderResolution.State.UNVERIFIED, "LuckPerms", "5.6.1",
                "123456abcdef", "Basic checks passed, but these bytes are not the certified build."))));
        String degraded = plain(ProviderPresentation.linkSummary(
            "degraded",
            List.of(resolution(ProviderResolution.State.INCOMPATIBLE, "LuckPerms", "5.6.1",
                "123456abcdef", "Provider probe failed: User manager unavailable"))));

        assertTrue(advisory.contains("Ready with provider advisories"));
        assertTrue(advisory.contains("unverified"));
        assertFalse(advisory.contains("Link failed"));
        assertTrue(degraded.contains("Permissions is unavailable"));
        assertTrue(degraded.contains("Detected conflict: LuckPerms 5.6.1"));
        assertTrue(degraded.contains("Recommended recovery: LuckPerms 5.5.53"));
        assertTrue(degraded.contains("Other modules remain available"));
    }

    @Test
    void sharedProviderIsPresentedOnceWithEveryAffectedModule() {
        ProviderResolution shared = resolution(
            ProviderResolution.State.INCOMPATIBLE, "packetevents", "2.14.0",
            "123456abcdef", "Provider probe failed: event manager unavailable")
            .withAffectedModules(List.of("conversation", "hud"));

        String status = plain(ProviderPresentation.status(List.of(shared)));
        String link = plain(ProviderPresentation.linkSummary("degraded", List.of(shared)));

        assertTrue(status.contains("Affected modules: conversation, hud"));
        assertTrue(link.contains("Conversation and HUD are unavailable"));
        assertEquals(1, occurrences(status, "luckperms.api.v5"));
    }

    private static ProviderResolution resolution(
        ProviderResolution.State state,
        String selected,
        String version,
        String fingerprint,
        String reason
    ) {
        return new ProviderResolution(
            "luckperms.api.v5", state, selected, version, fingerprint,
            Instant.parse("2026-09-02T12:00:00Z"), "LuckPerms", "5.5.53", "permissions",
            reason, false, state == ProviderResolution.State.INCOMPATIBLE ? null
                : ProviderPresentationTest.class.getClassLoader());
    }

    private static String plain(List<Component> components) {
        return components.stream().map(PLAIN::serialize).reduce("", (left, right) -> left + "\n" + right);
    }

    private static int occurrences(String value, String needle) {
        return (value.length() - value.replace(needle, "").length()) / needle.length();
    }
}
