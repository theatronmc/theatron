package com.apeyron.theatron.plugin.extensions;

import com.apeyron.theatron.extensions.host.ProviderIssue;
import com.mojang.brigadier.Command;
import com.mojang.brigadier.arguments.StringArgumentType;
import com.mojang.brigadier.builder.LiteralArgumentBuilder;
import io.papermc.paper.command.brigadier.CommandSourceStack;
import io.papermc.paper.command.brigadier.Commands;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Supplier;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import org.bukkit.command.CommandSender;

/** {@code /theatron extensions [reload | <id>]}: what loaded, from where, and why anything does not run. */
public final class ExtensionsCommand {
    private ExtensionsCommand() {}

    public static LiteralArgumentBuilder<CommandSourceStack> node(Supplier<ExtensionCoordinator> host, String permission) {
        return Commands.literal("extensions")
            .requires(source -> source.getSender().hasPermission(permission))
            .executes(ctx -> {
                lines(host.get()).forEach(ctx.getSource().getSender()::sendMessage);
                return Command.SINGLE_SUCCESS;
            })
            .then(Commands.literal("reload").executes(ctx -> {
                reload(ctx.getSource().getSender(), host.get());
                return Command.SINGLE_SUCCESS;
            }))
            .then(Commands.argument("id", StringArgumentType.greedyString())
                .suggests((ctx, builder) -> {
                    var coordinator = host.get();
                    if (coordinator != null) {
                        coordinator.extensionRows().forEach(row -> builder.suggest(row.artifact().getId()));
                        coordinator.installationSnapshot().local().refused().forEach(refusal -> {
                            if (refusal.getId() != null) builder.suggest(refusal.getId());
                        });
                    }
                    return builder.buildFuture();
                })
                .executes(ctx -> {
                    detail(host.get(), StringArgumentType.getString(ctx, "id")).forEach(ctx.getSource().getSender()::sendMessage);
                    return Command.SINGLE_SUCCESS;
                }));
    }

    private static void reload(CommandSender sender, ExtensionCoordinator host) {
        if (host == null) { sender.sendMessage(Component.text("Extensions are not running yet.", NamedTextColor.YELLOW)); return; }
        sender.sendMessage(Component.text("Reloading local extensions...", NamedTextColor.GRAY));
        host.reloadLocal().whenComplete((ignored, failure) -> {
            if (failure != null) {
                sender.sendMessage(Component.text("Local reload failed: " + rootMessage(failure), NamedTextColor.RED));
                return;
            }
            var local = host.installationSnapshot().local();
            long blocked = local.loaded().stream().filter(it -> it.blocked() != null).count();
            sender.sendMessage(Component.text((local.loaded().size() - blocked) + " active, " + blocked + " blocked, "
                + local.refused().size() + " refused. First-party extensions change only at a server restart.",
                blocked + local.refused().size() == 0 ? NamedTextColor.GREEN : NamedTextColor.YELLOW));
        });
    }

    static List<Component> lines(ExtensionCoordinator host) {
        var lines = new ArrayList<Component>();
        if (host == null) { lines.add(Component.text("Extensions are not running yet.", NamedTextColor.YELLOW)); return lines; }
        var snapshot = host.installationSnapshot();
        var rows = host.extensionRows();
        lines.add(Component.text("Extensions (" + rows.size() + ")" + (snapshot.restartRequired() ? " - restart required" : ""),
            NamedTextColor.GOLD));
        if (rows.isEmpty() && snapshot.local().refused().isEmpty())
            lines.add(Component.text(" None. Drop a jar in plugins/Theatron/extensions/local/ and run /theatron extensions reload.", NamedTextColor.GRAY));
        for (var row : rows) {
            var artifact = row.artifact();
            lines.add(Component.text(" " + artifact.getId() + " " + artifact.getVersion() + " ", NamedTextColor.WHITE)
                .append(Component.text(row.origin() + " ", NamedTextColor.GRAY))
                .append(state(row.blocked()))
                .append(Component.text(row.file() == null ? "" : " " + row.file(), NamedTextColor.DARK_GRAY)));
        }
        for (var refusal : snapshot.local().refused())
            lines.add(Component.text(" " + refusal.getFile() + " ", NamedTextColor.WHITE)
                .append(Component.text("local refused: " + refusal.getReason().getWireName() + " - " + refusal.getDetail(), NamedTextColor.RED)));
        if (!snapshot.skippedGraphs().isEmpty())
            lines.add(Component.text(" " + snapshot.skippedGraphs().size() + " published graph(s) do not run; /theatron extensions <id> names them.",
                NamedTextColor.YELLOW));
        return lines;
    }

    static List<Component> detail(ExtensionCoordinator host, String id) {
        var lines = new ArrayList<Component>();
        if (host == null) { lines.add(Component.text("Extensions are not running yet.", NamedTextColor.YELLOW)); return lines; }
        var snapshot = host.installationSnapshot();
        var skipped = snapshot.skippedBy().entrySet().stream().filter(it -> it.getValue().contains(id)).map(Map.Entry::getKey).toList();
        var row = host.extensionRows().stream().filter(it -> it.artifact().getId().equals(id)).findFirst().orElse(null);
        if (row == null) {
            var refusals = snapshot.local().refused().stream().filter(it -> id.equals(it.getId()) || id.equals(it.getFile())).toList();
            if (refusals.isEmpty()) lines.add(Component.text(skipped.isEmpty() ? "No extension " + id + "." : id + " is not active.", NamedTextColor.RED));
            for (var refusal : refusals)
                lines.add(Component.text(refusal.getFile() + " (" + (refusal.getId() == null ? "no readable ID" : refusal.getId())
                    + ") was refused: " + refusal.getReason().getWireName() + " - " + refusal.getDetail(), NamedTextColor.RED));
            if (!skipped.isEmpty()) lines.add(field("Skipped graphs", String.join(", ", skipped)));
            return lines;
        }
        var artifact = row.artifact();
        lines.add(Component.text(artifact.getId() + " " + artifact.getVersion(), NamedTextColor.GOLD));
        lines.add(field("Origin", row.origin() + (row.file() == null ? "" : " (" + row.file() + ")")));
        lines.add(Component.text(" State: ", NamedTextColor.GRAY).append(state(row.blocked())));
        lines.add(field("Artifact SHA-256", artifact.getArtifactSha256()));
        lines.add(field("Manifest SHA-256", artifact.getManifestSha256()));
        var dependencies = artifact.getDependencies().stream().map(it -> it.getId() + "@" + it.getVersion()).toList();
        lines.add(field("Dependencies", dependencies.isEmpty() ? "none" : String.join(", ", dependencies)));
        var issues = row.blocked() == null ? List.<ProviderIssue>of() : row.blocked().issues();
        var providers = artifact.getProviders().stream().map(provider -> provider.getPlugin()
            + (provider.getVersions() == null ? "" : " " + provider.getVersions())
            + " (" + providerState(provider.getPlugin(), issues) + ")").toList();
        if (!providers.isEmpty()) lines.add(field("Providers", String.join(", ", providers)));
        lines.add(field("Skipped graphs", skipped.isEmpty() ? "none" : String.join(", ", skipped)));
        return lines;
    }

    private static String providerState(String plugin, List<ProviderIssue> issues) {
        for (var issue : issues) {
            if (!issue.getPlugin().equalsIgnoreCase(plugin)) continue;
            return issue.getFoundVersion() == null ? issue.getState().getWireName()
                : issue.getState().getWireName() + ", found " + issue.getFoundVersion();
        }
        return "ok";
    }

    private static Component state(ExtensionCoordinator.BlockedEvidence blocked) {
        if (blocked == null) return Component.text("active", NamedTextColor.GREEN);
        return Component.text("blocked: " + blocked.reason() + describe(blocked.issues()), NamedTextColor.RED);
    }

    static String describe(List<ProviderIssue> issues) {
        var parts = new ArrayList<String>();
        for (var issue : issues) parts.add(issue.getPlugin() + " " + issue.getState().getWireName()
            + (issue.getFoundVersion() == null ? "" : " (found " + issue.getFoundVersion() + ")")
            + (issue.getRequired() == null ? "" : " (needs " + issue.getRequired() + ")"));
        return parts.isEmpty() ? "" : " - " + String.join("; ", parts);
    }

    private static Component field(String label, String value) {
        return Component.text(" " + label + ": ", NamedTextColor.GRAY).append(Component.text(value, NamedTextColor.WHITE));
    }

    private static String rootMessage(Throwable failure) {
        Throwable root = failure;
        while (root.getCause() != null) root = root.getCause();
        return root.getMessage() == null ? root.getClass().getSimpleName() : root.getMessage();
    }
}
