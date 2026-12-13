package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.content.ContentProvider;
import org.bukkit.Material;
import org.bukkit.entity.Player;
import org.bukkit.inventory.ItemStack;

import java.util.LinkedHashMap;
import java.util.Map;

final class QuestRewardStrategyRegistry {
    @FunctionalInterface
    private interface Strategy<T extends QuestReward> {
        void apply(DeliveryContext context, T reward);
    }

    record DeliveryContext(String receiptId, Player player) {}

    private final Map<Class<? extends QuestReward>, Strategy<? extends QuestReward>> strategies = new LinkedHashMap<>();
    private final java.util.function.Supplier<ContentProvider> content;

    QuestRewardStrategyRegistry(java.util.function.Supplier<ContentProvider> content) {
        this.content = content == null ? () -> null : content;
        register(QuestReward.Item.class, this::giveItem);
        register(QuestReward.Experience.class, QuestRewardStrategyRegistry::giveExperience);
    }

    private <T extends QuestReward> void register(Class<T> type, Strategy<T> strategy) {
        strategies.put(type, strategy);
    }

    @SuppressWarnings("unchecked")
    void deliver(String receiptId, Player player, QuestReward reward) {
        Strategy<QuestReward> strategy = (Strategy<QuestReward>) strategies.get(reward.getClass());
        if (strategy == null) throw new IllegalArgumentException("Unsupported Quest Reward: " + reward.getClass().getName());
        strategy.apply(new DeliveryContext(receiptId, player), reward);
    }

    private void giveItem(DeliveryContext context, QuestReward.Item reward) {
        Player player = context.player();
        ContentProvider provider = content.get();
        ItemStack item = provider != null && provider.itemKeys().contains(reward.itemKey())
            ? provider.createItem(reward.itemKey(), reward.amount()) : null;
        if (item != null) {
            Map<Integer, ItemStack> overflow = player.getInventory().addItem(item);
            overflow.values().forEach(stack -> player.getWorld().dropItemNaturally(player.getLocation(), stack));
            return;
        }
        Material material = Material.matchMaterial(reward.itemKey());
        if (material == null || !material.isItem()) {
            throw new IllegalArgumentException("Unknown Minecraft item: " + reward.itemKey());
        }
        Map<Integer, ItemStack> overflow = player.getInventory().addItem(new ItemStack(material, reward.amount()));
        overflow.values().forEach(stack -> player.getWorld().dropItemNaturally(player.getLocation(), stack));
    }

    private static void giveExperience(DeliveryContext context, QuestReward.Experience reward) {
        Player player = context.player();
        if (reward.mode() == QuestReward.ExperienceMode.LEVELS) player.giveExpLevels(reward.amount());
        else player.giveExp(reward.amount());
    }
}
