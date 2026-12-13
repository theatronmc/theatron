package com.apeyron.theatron.module.ui;

import com.github.retrooper.packetevents.PacketEvents;
import com.github.retrooper.packetevents.event.PacketListenerAbstract;
import com.github.retrooper.packetevents.event.PacketListenerPriority;
import com.github.retrooper.packetevents.event.PacketSendEvent;
import com.github.retrooper.packetevents.protocol.chat.message.ChatMessage_v1_19_3;
import com.github.retrooper.packetevents.protocol.packettype.PacketType;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerChatMessage;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerDisguisedChat;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerSystemChatMessage;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.TextComponent;
import org.bukkit.entity.Player;

import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;

final class PacketChatTransport extends PacketListenerAbstract implements ChatTransport {
    private final Map<UUID, PlayerChatHistory> histories = new ConcurrentHashMap<>();
    private final Set<UUID> active = ConcurrentHashMap.newKeySet();
    private final Map<UUID, AtomicInteger> bypass = new ConcurrentHashMap<>();
    private final Consumer<Throwable> failureReporter;

    PacketChatTransport(Consumer<Throwable> failureReporter) {
        super(PacketListenerPriority.HIGH);
        this.failureReporter = failureReporter;
    }

    void register() {
        PacketEvents.getAPI().getEventManager().registerListener(this);
    }

    void unregister() {
        PacketEvents.getAPI().getEventManager().unregisterListener(this);
    }

    @Override
    public void onPacketSend(PacketSendEvent event) {
        runSafely(() -> handlePacketSend(event), failureReporter);
    }

    private void handlePacketSend(PacketSendEvent event) {
        UUID playerId = event.getUser() == null ? null : event.getUser().getUUID();
        if (playerId == null) return;
        if (consumeBypass(playerId)) return;
        Component message = decode(event);
        if (message == null) return;
        if (isSyntheticDialogue(message)) return;
        remember(playerId, message);
        if (active.contains(playerId)) event.setCancelled(true);
    }

    @Override
    public void begin(Player player) {
        active.add(player.getUniqueId());
    }

    @Override
    public void display(Player player, Component dialogue) {
        player.sendMessage(history(player.getUniqueId()).composeActive(dialogue));
    }

    @Override
    public void finish(Player player) {
        UUID playerId = player.getUniqueId();
        active.remove(playerId);
        send(player, history(playerId).composeRestore());
    }

    @Override
    public void forget(Player player) {
        active.remove(player.getUniqueId());
        histories.remove(player.getUniqueId());
        bypass.remove(player.getUniqueId());
    }

    private void send(Player player, Component message) {
        bypass.computeIfAbsent(player.getUniqueId(), ignored -> new AtomicInteger()).incrementAndGet();
        player.sendMessage(message);
    }

    private boolean consumeBypass(UUID playerId) {
        AtomicInteger count = bypass.get(playerId);
        if (count == null || count.get() <= 0) return false;
        if (count.decrementAndGet() == 0) bypass.remove(playerId, count);
        return true;
    }

    private void remember(UUID playerId, Component message) {
        history(playerId).remember(message);
    }

    private PlayerChatHistory history(UUID playerId) {
        return histories.computeIfAbsent(playerId, ignored -> new PlayerChatHistory());
    }

    private static boolean isSyntheticDialogue(Component message) {
        return message instanceof TextComponent text
            && text.content().startsWith(PlayerChatHistory.NO_INDEX_MARKER);
    }

    static void runSafely(Runnable callback, Consumer<Throwable> failureReporter) {
        try {
            callback.run();
        } catch (RuntimeException | LinkageError failure) {
            failureReporter.accept(failure);
        }
    }

    private static Component decode(PacketSendEvent event) {
        if (event.getPacketType() == PacketType.Play.Server.SYSTEM_CHAT_MESSAGE) {
            WrapperPlayServerSystemChatMessage packet = new WrapperPlayServerSystemChatMessage(event);
            return packet.isOverlay() ? null : packet.getMessage();
        }
        if (event.getPacketType() == PacketType.Play.Server.DISGUISED_CHAT) {
            WrapperPlayServerDisguisedChat packet = new WrapperPlayServerDisguisedChat(event);
            return packet.getChatFormatting().getType().getChatDecoration()
                .decorate(packet.getMessage(), packet.getChatFormatting());
        }
        if (event.getPacketType() == PacketType.Play.Server.CHAT_MESSAGE) {
            var chat = new WrapperPlayServerChatMessage(event).getMessage();
            if (chat instanceof ChatMessage_v1_19_3 signed) {
                Component content = signed.getUnsignedChatContent().orElseGet(signed::getChatContent);
                return signed.getChatFormatting().getType().getChatDecoration()
                    .decorate(content, signed.getChatFormatting());
            }
            return chat.getChatContent();
        }
        return null;
    }
}
