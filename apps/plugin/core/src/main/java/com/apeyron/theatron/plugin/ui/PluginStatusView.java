package com.apeyron.theatron.plugin.ui;

import com.apeyron.theatron.plugin.link.GatewayContract;
import com.apeyron.theatron.plugin.link.LinkClient;
import com.apeyron.theatron.plugin.module.ModuleManager;
import com.apeyron.theatron.plugin.provisioning.Provisioner;
import com.apeyron.theatron.plugin.resourcepack.ResourcePackRuntimeCoordinator;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import net.kyori.adventure.text.format.TextColor;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** Renders the operator-facing runtime status without coupling it to plugin lifecycle code. */
public final class PluginStatusView {

    private PluginStatusView() {}

    public static List<Component> render(
            String version,
            LinkClient link,
            ModuleManager modules,
            Provisioner provisioner,
            ResourcePackRuntimeCoordinator resourcePacks) {
        return render(version, link, modules, provisioner, resourcePacks, null);
    }

    /** {@code extensions} is the local-admission line (ADR-0121), or null when nothing runs on local trust. */
    public static List<Component> render(
            String version,
            LinkClient link,
            ModuleManager modules,
            Provisioner provisioner,
            ResourcePackRuntimeCoordinator resourcePacks,
            String extensions) {
        List<Component> lines = new ArrayList<>();
        lines.add(Branding.bannerLine().append(Component.text(
            "  v" + version + "  (link protocol v" + GatewayContract.PROTOCOL_VERSION + ")",
            NamedTextColor.GRAY)));

        LinkClient.State state = link.state();
        lines.add(Component.text("  Link:   ", NamedTextColor.GRAY)
            .append(Component.text(describe(state), colourFor(state))));
        lines.add(Component.text("  Engine: ", NamedTextColor.GRAY)
            .append(Component.text(link.engineUrl(), NamedTextColor.WHITE)));

        if (state == LinkClient.State.LINKED) {
            lines.add(Component.text("  Server: ", NamedTextColor.GRAY)
                .append(Component.text(String.valueOf(link.serverName()), NamedTextColor.WHITE)));
            lines.add(Component.text("  Up for: ", NamedTextColor.GRAY)
                .append(Component.text(link.linkedForSeconds() + "s", NamedTextColor.WHITE)));
        } else if (link.lastError() != null) {
            lines.add(Component.text("  Reason: ", NamedTextColor.GRAY)
                .append(Component.text(link.lastError(), NamedTextColor.YELLOW)));
        }

        if (extensions != null) {
            lines.add(Component.text("  Extensions: ", NamedTextColor.GRAY)
                .append(Component.text(extensions, NamedTextColor.YELLOW)));
        }
        appendModules(lines, modules);
        appendResourcePack(lines, resourcePacks);
        appendProvisioning(lines, modules, provisioner);
        return lines;
    }

    private static void appendModules(List<Component> lines, ModuleManager modules) {
        if (modules == null) return;

        Map<String, String> failedModules = modules.failedReasons();
        Map<String, String> quarantinedModules = modules.quarantinedReasons();
        lines.add(Component.text("  Modules: ", NamedTextColor.GRAY)
            .append(Component.text(modules.enabledIds().size() + " loaded, "
                + failedModules.size() + " failed, " + quarantinedModules.size()
                + " quarantined", failedModules.isEmpty() && quarantinedModules.isEmpty()
                    ? NamedTextColor.GREEN : NamedTextColor.YELLOW)));
        failedModules.forEach((id, reason) -> lines.add(Component.text(
            "    - " + id + " [failed]: " + reason, NamedTextColor.YELLOW)));
        quarantinedModules.forEach((id, reason) -> lines.add(Component.text(
            "    - " + id + " [quarantined]: " + reason, NamedTextColor.RED)));
        modules.slowCallbacks().forEach((callback, count) -> lines.add(Component.text(
            "    - " + callback + " [slow]: " + count + " budget violations/60s",
            NamedTextColor.YELLOW)));
    }

    private static void appendResourcePack(
            List<Component> lines, ResourcePackRuntimeCoordinator resourcePacks) {
        if (resourcePacks == null) return;

        List<String> diagnostics = resourcePacks.diagnosticLines();
        lines.add(Component.text("  Pack:    ", NamedTextColor.GRAY)
            .append(Component.text(diagnostics.get(0), NamedTextColor.WHITE)));
        for (int index = 1; index < diagnostics.size(); index++) {
            lines.add(Component.text("    " + diagnostics.get(index), NamedTextColor.GRAY));
        }
    }

    private static void appendProvisioning(
            List<Component> lines, ModuleManager modules, Provisioner provisioner) {
        if (provisioner == null) return;

        if (provisioner.planHash() != null) {
            lines.add(Component.text("  Plan:    ", NamedTextColor.GRAY)
                .append(Component.text(provisioner.planHash(), NamedTextColor.WHITE)));
            lines.add(Component.text("    desired " + provisioner.desiredModuleCount()
                + ", installed " + provisioner.installedModuleCount()
                + ", loaded " + (modules == null ? 0 : modules.enabledIds().size())
                + ", restart-staged " + provisioner.stagedModules().size(), NamedTextColor.GRAY));
        }
        lines.add(Component.text("  Install: ", NamedTextColor.GRAY)
            .append(Component.text(provisioner.installationState(),
                provisioner.lastFailures().isEmpty() ? NamedTextColor.WHITE : NamedTextColor.RED)));
        if (!provisioner.stagedModules().isEmpty()) {
            lines.add(Component.text("    staged: " + provisioner.stagedModules().size() + " ("
                + String.join(", ", provisioner.stagedModules()) + ")", NamedTextColor.YELLOW));
        }
        if (!provisioner.lastFailures().isEmpty()) {
            lines.add(Component.text("    failed: " + String.join(", ", provisioner.lastFailures()),
                NamedTextColor.RED));
        }
    }

    private static String describe(LinkClient.State state) {
        return switch (state) {
            case NOT_CONFIGURED -> "not configured";
            case CONNECTING -> "connecting";
            case LINKED -> "connected";
            case RETRYING -> "reconnecting";
            case STOPPED -> "stopped";
        };
    }

    private static TextColor colourFor(LinkClient.State state) {
        return switch (state) {
            case LINKED -> Branding.LIME;
            case CONNECTING, RETRYING -> NamedTextColor.YELLOW;
            case NOT_CONFIGURED, STOPPED -> NamedTextColor.RED;
        };
    }
}
