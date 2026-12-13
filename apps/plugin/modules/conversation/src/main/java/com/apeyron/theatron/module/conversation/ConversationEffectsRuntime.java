package com.apeyron.theatron.module.conversation;

import com.apeyron.theatron.api.conversation.ConversationAnchor;
import com.apeyron.theatron.api.conversation.ConversationEffectsContract;
import com.apeyron.theatron.api.conversation.ConversationProvider;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.function.BooleanSupplier;
import java.util.function.Function;
import org.bukkit.entity.Player;

final class ConversationEffectsRuntime implements ConversationEffectsContract, AutoCloseable {
    private final ConversationProvider conversations;
    private final Function<UUID, Player> players;
    private final BooleanSupplier serverThread;
    private boolean active = true;
    ConversationEffectsRuntime(ConversationProvider conversations, Function<UUID, Player> players, BooleanSupplier serverThread) {
        this.conversations = Objects.requireNonNull(conversations); this.players = Objects.requireNonNull(players); this.serverThread = Objects.requireNonNull(serverThread);
    }
    @Override public EffectOperation<Result> submit(Request request) {
        if (!active || !serverThread.getAsBoolean()) throw new IllegalStateException("Conversation effects require the active server thread");
        Objects.requireNonNull(request); var completion = new CompletableFuture<Result>();
        var operation = new EffectOperation<Result>(UUID.randomUUID(), completion);
        var player = players.apply(request.playerId());
        if (player == null || !player.isOnline()) { completion.complete(Result.REJECTED); return operation; }
        var location = request.location();
        var anchor = new ConversationAnchor() {
            @Override public String id() { return request.anchorKey(); }
            @Override public Optional<Position> position() { return Optional.of(new Position(location.worldId(), location.x(), location.y(), location.z())); }
        };
        try {
            if (!conversations.openAndThen(player, request.conversation().key(), request.speaker(), anchor,
                () -> completion.complete(Result.COMPLETED), () -> completion.complete(Result.INTERRUPTED))) completion.complete(Result.REJECTED);
        } catch (RuntimeException failure) { completion.completeExceptionally(failure); }
        return operation;
    }
    @Override public void close() { active = false; }
}
