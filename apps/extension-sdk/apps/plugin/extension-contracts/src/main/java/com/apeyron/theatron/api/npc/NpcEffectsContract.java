package com.apeyron.theatron.api.npc;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.WorldLocation;
import com.apeyron.theatron.extensions.sdk.runtime.AtMostOnceModuleContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.extensions.sdk.runtime.EffectRequest;
import java.util.Objects;
import java.util.UUID;

/** Provider-neutral NPC commands; accepted navigation starts work rather than waiting for arrival. */
public interface NpcEffectsContract extends AtMostOnceModuleContract {
    String VERSION = "2.0.0";
    String NPC_KIND = "theatron:npc";
    Capability<NpcEffectsContract> CAPABILITY = new Capability<>("theatron:npc-effects", NpcEffectsContract.class);
    enum Result { APPLIED, REJECTED }
    enum PresenceOperation { SHOW, HIDE }
    enum MovementOperation { REACH_PLAYER, FOLLOW_PLAYER, STOP }
    enum AnimationOperation { SWING_MAIN, SWING_OFFHAND, HURT_REACTION, CROUCH, STAND, WAKE, SLEEP, JUMP }
    sealed interface Request extends EffectRequest permits Presence, Rename, Movement, Teleport, TeleportPoint, Animation, Combat { RuntimeResourceReference npc(); }
    record Presence(UUID playerId, RuntimeResourceReference npc, PresenceOperation operation) implements Request {
        public Presence { identity(playerId, npc); Objects.requireNonNull(operation); }
    }
    record Rename(UUID playerId, RuntimeResourceReference npc, String name) implements Request {
        public Rename { identity(playerId, npc); if (name == null || name.length() > 64) throw new IllegalArgumentException("NPC name exceeds 64 characters"); }
    }
    record Movement(UUID playerId, RuntimeResourceReference npc, MovementOperation operation, double stopDistance) implements Request {
        public Movement { identity(playerId, npc); Objects.requireNonNull(operation); finite(stopDistance, 0, 128); }
    }
    record Teleport(UUID playerId, RuntimeResourceReference npc, WorldLocation destination) implements Request {
        public Teleport { identity(playerId, npc); Objects.requireNonNull(destination); }
    }
    record TeleportPoint(UUID playerId, RuntimeResourceReference npc, RuntimeResourceReference point) implements Request {
        public TeleportPoint { identity(playerId, npc); Objects.requireNonNull(point); if (!"theatron:world-point".equals(point.kind())) throw new IllegalArgumentException("Map point reference required"); }
    }
    record Animation(UUID playerId, RuntimeResourceReference npc, AnimationOperation operation) implements Request {
        public Animation { identity(playerId, npc); Objects.requireNonNull(operation); }
    }
    record Combat(UUID playerId, RuntimeResourceReference npc, boolean attack, double chaseDistance) implements Request {
        public Combat { identity(playerId, npc); finite(chaseDistance, 4, 64); }
    }
    EffectOperation<Result> submit(Request request);
    private static void identity(UUID player, RuntimeResourceReference npc) {
        Objects.requireNonNull(player); Objects.requireNonNull(npc);
        if (!NPC_KIND.equals(npc.kind())) throw new IllegalArgumentException("NPC reference required");
    }
    private static void finite(double value, double min, double max) {
        if (!Double.isFinite(value) || value < min || value > max) throw new IllegalArgumentException("NPC distance is outside its supported range");
    }
}
