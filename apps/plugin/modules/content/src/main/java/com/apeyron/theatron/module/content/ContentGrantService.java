package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.content.ContentProvider;
import org.bukkit.Bukkit;
import org.bukkit.command.CommandSender;
import org.bukkit.command.ConsoleCommandSender;
import org.bukkit.entity.Player;
import org.bukkit.inventory.ItemStack;

import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;
import java.util.function.Supplier;

/** Applies one bounded local grant and emits its structured result. */
final class ContentGrantService {
    private final Supplier<ContentProvider> runtime;
    private final Consumer<ContentGrantResult> audit;

    ContentGrantService(Supplier<ContentProvider> runtime, Consumer<ContentGrantResult> audit) {
        this.runtime = runtime;
        this.audit = audit;
    }

    Attempt grant(
        CommandSender sender,
        String playerName,
        String resourceKey,
        Integer amount,
        Integer requestedAmount
    ) {
        ContentProvider current = runtime.get();
        Player target = Bukkit.getPlayerExact(playerName);
        String deploymentId = current == null ? null : current.activeDeploymentId();

        if (amount == null) {
            return finish(ContentGrantResult.Outcome.INVALID_AMOUNT, sender, target, resourceKey,
                requestedAmount, 0, 0, deploymentId);
        }
        if (target == null) {
            return finish(ContentGrantResult.Outcome.PLAYER_NOT_ONLINE, sender, null, resourceKey,
                amount, 0, 0, deploymentId);
        }
        if (current == null || !current.itemKeys().contains(resourceKey)) {
            return finish(ContentGrantResult.Outcome.UNKNOWN_OR_INACTIVE, sender, target, resourceKey,
                amount, 0, 0, deploymentId);
        }

        List<ItemStack> stacks;
        try {
            stacks = createStacks(current, resourceKey, amount);
        } catch (RuntimeException failure) {
            return finish(ContentGrantResult.Outcome.UNKNOWN_OR_INACTIVE, sender, target, resourceKey,
                amount, 0, 0, deploymentId);
        }

        int dropped = 0;
        var leftovers = target.getInventory().addItem(stacks.toArray(ItemStack[]::new));
        for (ItemStack leftover : leftovers.values()) {
            dropped += leftover.getAmount();
            target.getWorld().dropItemNaturally(target.getLocation(), leftover);
        }
        return finish(ContentGrantResult.Outcome.SUCCESS, sender, target, resourceKey,
            amount, amount - dropped, dropped, deploymentId);
    }

    private List<ItemStack> createStacks(ContentProvider current, String key, int amount) {
        List<ItemStack> stacks = new ArrayList<>();
        int remaining = amount;
        while (remaining > 0) {
            ItemStack stack = current.createItem(key, remaining);
            if (stack == null || stack.getAmount() < 1 || stack.getAmount() > remaining) {
                throw new IllegalStateException("content provider returned an invalid grant stack");
            }
            stacks.add(stack);
            remaining -= stack.getAmount();
        }
        return stacks;
    }

    private Attempt finish(
        ContentGrantResult.Outcome outcome,
        CommandSender sender,
        Player target,
        String resourceKey,
        Integer requestedAmount,
        int inserted,
        int dropped,
        String deploymentId
    ) {
        ContentGrantResult result = new ContentGrantResult(
            outcome,
            senderIdentity(sender),
            target == null ? null : target.getUniqueId(),
            resourceKey,
            requestedAmount,
            inserted,
            dropped,
            deploymentId);
        audit.accept(result);
        return new Attempt(result, target);
    }

    private static String senderIdentity(CommandSender sender) {
        return sender instanceof ConsoleCommandSender ? "console" : sender.getName();
    }

    record Attempt(ContentGrantResult result, Player target) {}
}
