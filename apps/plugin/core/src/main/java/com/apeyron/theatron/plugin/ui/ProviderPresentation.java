package com.apeyron.theatron.plugin.ui;

import com.apeyron.theatron.api.chat.ChatPresentation;
import com.apeyron.theatron.plugin.provider.ProviderResolution;
import net.kyori.adventure.text.Component;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

/** On-demand Minecraft chat presentation for volatile provider evidence. */
public final class ProviderPresentation {
    private ProviderPresentation() {}

    public static List<Component> status(List<ProviderResolution> resolutions) {
        if (resolutions.isEmpty()) return List.of();
        List<Component> lines = new ArrayList<>();
        lines.add(ChatPresentation.heading("PROVIDER STATUS"));
        for (ProviderResolution resolution : ordered(resolutions)) {
            lines.add(ChatPresentation.listItem(
                tone(resolution.state()), resolution.capability(), resolution.state().wireName()));
            if (resolution.selectedPlugin() != null) {
                String detected = resolution.selectedPlugin()
                    + (resolution.reportedVersion() == null ? "" : " " + resolution.reportedVersion())
                    + (resolution.fingerprint() == null ? "" : " (" + resolution.fingerprint() + ")");
                lines.add(ChatPresentation.detail("Detected", detected));
            }
            lines.add(ChatPresentation.detail(
                resolution.affectedModules().size() == 1 ? "Affected module" : "Affected modules",
                String.join(", ", resolution.affectedModules())));
            if (resolution.reason() != null) {
                lines.add(ChatPresentation.listItem(
                    resolution.state() == ProviderResolution.State.INCOMPATIBLE
                        ? ChatPresentation.Tone.ERROR : ChatPresentation.Tone.WARNING,
                    "Reason", resolution.reason()));
            }
            lines.add(ChatPresentation.detail("Recommended",
                resolution.recommendedPlugin() + " " + resolution.recommendedVersion()));
            lines.add(ChatPresentation.detail("Probed at", resolution.probedAt().toString()));
        }
        return List.copyOf(lines);
    }

    public static List<Component> linkSummary(
        String installationState,
        List<ProviderResolution> resolutions
    ) {
        List<Component> lines = new ArrayList<>();
        if ("ready-with-advisories".equals(installationState)) {
            lines.add(ChatPresentation.warning("Ready with provider advisories"));
        } else if ("degraded".equals(installationState)) {
            lines.add(ChatPresentation.warning("Connected with unavailable features"));
        } else if ("failed".equals(installationState)
            || "failed-rollback".equals(installationState)
            || "plan-conflict".equals(installationState)) {
            lines.add(ChatPresentation.error("Connected, but installation did not complete"));
            lines.add(ChatPresentation.secondary("Run /theatron status for the blocking details."));
        }
        for (ProviderResolution resolution : ordered(resolutions)) {
            if (resolution.state() == ProviderResolution.State.UNVERIFIED) {
                lines.add(ChatPresentation.listItem(ChatPresentation.Tone.WARNING,
                    resolution.capability(), "unverified — " + resolution.selectedPlugin() + " "
                        + resolution.reportedVersion()));
                lines.add(ChatPresentation.secondary(
                    "Use " + resolution.recommendedPlugin() + " " + resolution.recommendedVersion()
                        + " when reproducing problems."));
            } else if (resolution.state() == ProviderResolution.State.INCOMPATIBLE) {
                lines.add(ChatPresentation.error(
                    moduleSubject(resolution.affectedModules())
                        + (resolution.affectedModules().size() == 1 ? " is" : " are")
                        + " unavailable"));
                if (resolution.selectedPlugin() != null) {
                    lines.add(ChatPresentation.detail("Detected conflict",
                        resolution.selectedPlugin()
                            + (resolution.reportedVersion() == null
                                ? "" : " " + resolution.reportedVersion())));
                }
                lines.add(ChatPresentation.secondary("Reason: " + resolution.reason()));
                lines.add(ChatPresentation.detail("Recommended recovery",
                    resolution.recommendedPlugin() + " " + resolution.recommendedVersion()));
                lines.add(ChatPresentation.secondary("Other modules remain available."));
            } else if (resolution.state() == ProviderResolution.State.MISSING) {
                lines.add(ChatPresentation.listItem(ChatPresentation.Tone.WARNING,
                    resolution.capability(), "missing — provisioning "
                        + resolution.recommendedPlugin() + " " + resolution.recommendedVersion()));
            }
        }
        return List.copyOf(lines);
    }

    private static List<ProviderResolution> ordered(List<ProviderResolution> resolutions) {
        return resolutions.stream().sorted(Comparator.comparing(ProviderResolution::capability)).toList();
    }

    private static ChatPresentation.Tone tone(ProviderResolution.State state) {
        return switch (state) {
            case CERTIFIED -> ChatPresentation.Tone.SUCCESS;
            case UNVERIFIED, MISSING -> ChatPresentation.Tone.WARNING;
            case INCOMPATIBLE -> ChatPresentation.Tone.ERROR;
        };
    }

    private static String title(String value) {
        if (value == null || value.isBlank()) return "Module";
        if ("hud".equalsIgnoreCase(value)) return "HUD";
        return Character.toUpperCase(value.charAt(0)) + value.substring(1);
    }

    private static String moduleSubject(List<String> modules) {
        List<String> titles = modules.stream().map(ProviderPresentation::title).toList();
        if (titles.isEmpty()) return "Module";
        if (titles.size() == 1) return titles.getFirst();
        return String.join(", ", titles.subList(0, titles.size() - 1))
            + " and " + titles.getLast();
    }
}
