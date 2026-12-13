package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.chat.ChatPresentation;
import com.mojang.brigadier.Command;
import com.mojang.brigadier.arguments.StringArgumentType;
import com.mojang.brigadier.builder.LiteralArgumentBuilder;
import io.papermc.paper.command.brigadier.CommandSourceStack;
import io.papermc.paper.command.brigadier.Commands;
import java.nio.file.Path;
import java.util.function.Consumer;

/** Bounded, explicit operator surface for Quest-owned recovery state. */
final class QuestStateCommand {
    private final StoryStateRuntime state;
    private final Path recoveryDirectory;
    private final Consumer<Runnable> mainThread;

    QuestStateCommand(StoryStateRuntime state, Path recoveryDirectory, Consumer<Runnable> mainThread) {
        this.state = state;
        this.recoveryDirectory = recoveryDirectory;
        this.mainThread = mainThread;
    }

    LiteralArgumentBuilder<CommandSourceStack> command() {
        var status = Commands.literal("status").executes(context -> {
            var sender = context.getSource().getSender();
            state.quarantineCount().thenCombine(state.rewardDiagnostics(), Status::new)
                .whenComplete((result, error) -> mainThread.accept(() -> {
                if (error != null) failure(sender, error);
                else {
                    sender.sendMessage(ChatPresentation.info("Story State status"));
                    sender.sendMessage(ChatPresentation.detail("Namespace", state.activeNamespace()));
                    sender.sendMessage(ChatPresentation.detail(
                        "Quarantined rows", String.valueOf(result.quarantine())));
                    sender.sendMessage(ChatPresentation.detail(
                        "Rewards authorized", String.valueOf(result.rewards().authorized())));
                    sender.sendMessage(ChatPresentation.detail(
                        "Rewards delivering", String.valueOf(result.rewards().delivering())));
                    sender.sendMessage(ChatPresentation.detail(
                        "Rewards failed", String.valueOf(result.rewards().failed())));
                    sender.sendMessage(ChatPresentation.detail(
                        "Rewards ambiguous", String.valueOf(result.rewards().ambiguous())));
                }
            }));
            return Command.SINGLE_SUCCESS;
        });
        var export = Commands.literal("export").executes(context -> {
            var sender = context.getSource().getSender();
            Path destination = recoveryDirectory.resolve("quarantine-" + System.currentTimeMillis() + ".jsonl");
            state.exportQuarantine(destination).whenComplete((result, error) -> mainThread.accept(() -> {
                if (error != null) failure(sender, error);
                else {
                    sender.sendMessage(ChatPresentation.success("Quarantine exported"));
                    sender.sendMessage(ChatPresentation.detail("Rows", String.valueOf(result.rows())));
                    sender.sendMessage(ChatPresentation.detail("File", result.path().toString()));
                }
            }));
            return Command.SINGLE_SUCCESS;
        });
        var purge = Commands.literal("purge")
            .then(Commands.argument("storyNamespace", StringArgumentType.word()).executes(context -> {
                var sender = context.getSource().getSender();
                String confirmation = StringArgumentType.getString(context, "storyNamespace");
                state.purgeQuarantine(confirmation).whenComplete((count, error) -> mainThread.accept(() -> {
                    if (error != null) failure(sender, error);
                    else {
                        sender.sendMessage(ChatPresentation.success("Quarantine purged"));
                        sender.sendMessage(ChatPresentation.detail("Rows", String.valueOf(count)));
                    }
                }));
                return Command.SINGLE_SUCCESS;
            }));
        var quarantine = Commands.literal("quarantine").then(export).then(purge);
        var receipt = Commands.literal("receipt")
            .then(Commands.argument("receiptId", StringArgumentType.word()).executes(context -> {
                var sender = context.getSource().getSender();
                String receiptId = StringArgumentType.getString(context, "receiptId");
                state.rewardReceipt(receiptId).whenComplete((result, error) -> mainThread.accept(() -> {
                    if (error != null) {
                        failure(sender, error);
                    } else if (result.isEmpty()) {
                        sender.sendMessage(ChatPresentation.warning("Reward receipt not found"));
                        sender.sendMessage(ChatPresentation.detail("Receipt ID", receiptId));
                    } else {
                        StoryStateDatabase.RewardReceiptDetail detail = result.orElseThrow();
                        sender.sendMessage(ChatPresentation.info("Reward receipt"));
                        sender.sendMessage(ChatPresentation.detail(
                            "Story namespace", detail.storyNamespace()));
                        sender.sendMessage(ChatPresentation.detail(
                            "Player", detail.playerId().toString()));
                        sender.sendMessage(ChatPresentation.detail("Quest", detail.questKey()));
                        sender.sendMessage(ChatPresentation.detail("Reward", detail.rewardKey()));
                        sender.sendMessage(ChatPresentation.detail(
                            "Type", detail.rewardType() == null ? "Unavailable" : detail.rewardType()));
                        sender.sendMessage(ChatPresentation.detail("Outcome", detail.outcome()));
                        sender.sendMessage(ChatPresentation.detail(
                            "Created", detail.createdAt().toString()));
                        sender.sendMessage(ChatPresentation.detail(
                            "Updated", detail.updatedAt().toString()));
                        sender.sendMessage(ChatPresentation.detail("Receipt ID", detail.receiptId()));
                        if (detail.detail() != null) {
                            sender.sendMessage(ChatPresentation.detail("Detail", detail.detail()));
                        }
                    }
                }));
                return Command.SINGLE_SUCCESS;
            }));
        var rewards = Commands.literal("rewards").executes(context -> {
            var sender = context.getSource().getSender();
            state.rewardDiagnostics().whenComplete((diagnostics, error) -> mainThread.accept(() -> {
                if (error != null) {
                    failure(sender, error);
                    return;
                }
                sender.sendMessage(ChatPresentation.info("Reward delivery status"));
                sender.sendMessage(ChatPresentation.detail(
                    "Authorized", String.valueOf(diagnostics.authorized())));
                sender.sendMessage(ChatPresentation.detail(
                    "Delivering", String.valueOf(diagnostics.delivering())));
                sender.sendMessage(ChatPresentation.detail(
                    "Failed", String.valueOf(diagnostics.failed())));
                sender.sendMessage(ChatPresentation.detail(
                    "Ambiguous", String.valueOf(diagnostics.ambiguous())));
                if (!diagnostics.issues().isEmpty()) {
                    sender.sendMessage(ChatPresentation.warning("Reward delivery issues"));
                }
                diagnostics.issues().forEach(issue -> sender.sendMessage(ChatPresentation.listItem(
                    "ambiguous".equals(issue.outcome())
                        ? ChatPresentation.Tone.WARNING : ChatPresentation.Tone.ERROR,
                    issue.outcome(),
                    issue.storyNamespace() + " | " + issue.playerId() + " | " + issue.questKey()
                        + " | " + issue.rewardKey() + " ("
                        + (issue.rewardType() == null ? "Unavailable" : issue.rewardType())
                        + ") | created " + issue.createdAt() + " | updated " + issue.updatedAt()
                        + " | receipt " + issue.receiptId()
                        + (issue.detail() == null ? "" : " | " + issue.detail()))));
            }));
            return Command.SINGLE_SUCCESS;
        }).then(receipt);
        return Commands.literal("quest").then(Commands.literal("state")
            .requires(source -> source.getSender().hasPermission("theatron.quest.state"))
            .then(status).then(quarantine).then(rewards));
    }

    private static void failure(net.kyori.adventure.audience.Audience sender, Throwable error) {
        Throwable cause = error.getCause() == null ? error : error.getCause();
        sender.sendMessage(ChatPresentation.error("Story State operation failed"));
        sender.sendMessage(ChatPresentation.detail("Reason", String.valueOf(cause.getMessage())));
    }

    private record Status(int quarantine, StoryStateDatabase.RewardDiagnostics rewards) {}
}
