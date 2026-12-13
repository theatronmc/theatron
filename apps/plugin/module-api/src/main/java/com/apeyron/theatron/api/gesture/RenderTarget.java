package com.apeyron.theatron.api.gesture;

import java.util.EnumSet;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

/**
 * Detached, immutable description of one live player-shaped entity that can anchor a projection
 * (ADR-0112): a player NPC or a player, named by its {@link Subject}.
 *
 * <p>The values are intentionally transport- and provider-neutral. In particular, no live
 * Citizens or Bukkit object is retained by this snapshot.</p>
 */
public record RenderTarget(
    Subject subject,
    int entityNetworkId,
    UUID entityId,
    WorldIdentity world,
    Transform anchor,
    BodyOrientation bodyOrientation,
    VisibleMetadata metadata,
    Map<EquipmentSlot, EquipmentItem> equipment,
    long generation,
    Optional<SkinTexture> skin
) {
    public RenderTarget(Subject subject, int entityNetworkId, UUID entityId,
        WorldIdentity world, Transform anchor, BodyOrientation bodyOrientation, VisibleMetadata metadata,
        Map<EquipmentSlot, EquipmentItem> equipment, long generation) {
        this(subject, entityNetworkId, entityId, world, anchor, bodyOrientation, metadata,
            equipment, generation, Optional.empty());
    }

    public RenderTarget {
        Objects.requireNonNull(subject, "subject");
        Objects.requireNonNull(entityId, "entityId");
        Objects.requireNonNull(world, "world");
        Objects.requireNonNull(anchor, "anchor");
        Objects.requireNonNull(bodyOrientation, "bodyOrientation");
        Objects.requireNonNull(metadata, "metadata");
        equipment = Map.copyOf(Objects.requireNonNull(equipment, "equipment"));
        EnumSet<EquipmentSlot> requiredSlots = EnumSet.allOf(EquipmentSlot.class);
        requiredSlots.remove(EquipmentSlot.NONE);
        if (!equipment.keySet().equals(requiredSlots)) {
            throw new IllegalArgumentException("equipment must contain every visible slot and no NONE slot");
        }
        if (generation < 1) throw new IllegalArgumentException("generation must be positive");
        skin = Objects.requireNonNull(skin, "skin");
    }

    /** Who the entity is. Gesture sessions, projections and leases are keyed on its {@link #id()}. */
    public sealed interface Subject permits Npc, Player {
        /** The subject's stable id: the NPC id or the player's UUID. */
        UUID id();
    }

    /** A Citizens player NPC, resolved again through its canonical placement key. */
    public record Npc(String placementKey, UUID npcId) implements Subject {
        public Npc {
            if (placementKey == null || placementKey.isBlank()) {
                throw new IllegalArgumentException("placementKey is required");
            }
            Objects.requireNonNull(npcId, "npcId");
        }

        @Override public UUID id() { return npcId; }
    }

    /** An online player, performing on their own avatar. */
    public record Player(UUID playerId) implements Subject {
        public Player {
            Objects.requireNonNull(playerId, "playerId");
        }

        @Override public UUID id() { return playerId; }
    }

    /**
     * The skin the entity wears (ADR-0112): its Mojang texture id and arm model. The Gesture module
     * downloads the texture by id, so only textures Mojang hosts are representable.
     */
    public record SkinTexture(String textureId, String model) {
        private static final java.util.regex.Pattern MOJANG_TEXTURE =
            java.util.regex.Pattern.compile("https?://textures\\.minecraft\\.net/texture/([0-9a-f]{1,128})");

        public SkinTexture {
            if (textureId == null || !textureId.matches("[0-9a-f]{1,128}")
                || !Set.of("classic", "slim").contains(model)) throw new IllegalArgumentException("Invalid skin texture");
        }

        /**
         * The skin in a Mojang {@code textures} profile property value (base64 JSON), the form both a
         * player's profile and a Citizens skin trait carry. Empty when there is no skin, Mojang does
         * not host it, or the value is malformed.
         */
        public static Optional<SkinTexture> fromProperty(String value) {
            if (value == null || value.isBlank()) return Optional.empty();
            try {
                var textures = com.google.gson.JsonParser.parseString(new String(
                    java.util.Base64.getDecoder().decode(value), java.nio.charset.StandardCharsets.UTF_8))
                    .getAsJsonObject().getAsJsonObject("textures");
                var skin = textures == null ? null : textures.getAsJsonObject("SKIN");
                if (skin == null || !skin.has("url")) return Optional.empty();
                var match = MOJANG_TEXTURE.matcher(skin.get("url").getAsString());
                if (!match.matches()) return Optional.empty();
                var metadata = skin.getAsJsonObject("metadata");
                boolean slim = metadata != null && metadata.has("model") && "slim".equals(metadata.get("model").getAsString());
                return Optional.of(new SkinTexture(match.group(1), slim ? "slim" : "classic"));
            } catch (RuntimeException malformed) {
                return Optional.empty();
            }
        }
    }

    public record WorldIdentity(UUID id, String key) {
        public WorldIdentity {
            Objects.requireNonNull(id, "id");
            if (key == null || key.isBlank()) throw new IllegalArgumentException("world key is required");
        }
    }

    /** Root position plus the entity's head-facing yaw and pitch. */
    public record Transform(double x, double y, double z, float yaw, float pitch) { }

    /** Body yaw is kept separate because Citizens may turn the head without rotating the torso. */
    public record BodyOrientation(float bodyYaw, float headYaw, float headPitch) { }

    /** Complete provider-neutral values needed to reproduce and restore player-visible metadata. */
    public record VisibleMetadata(
        boolean onFire,
        boolean crouching,
        boolean sprinting,
        boolean swimming,
        boolean invisible,
        boolean glowing,
        boolean gliding,
        boolean riptiding,
        int airSupply,
        double scale,
        Optional<ComponentSnapshot> customName,
        boolean customNameVisible,
        boolean silent,
        boolean gravity,
        String pose,
        Optional<BlockPosition> sleepingPosition,
        int frozenTicks,
        boolean usingItem,
        EquipmentSlot activeHand,
        double health,
        double absorption,
        int displayedScore,
        int arrowsInBody,
        int beeStingersInBody,
        MainHand mainHand,
        Optional<ShoulderEntity> leftShoulder,
        Optional<ShoulderEntity> rightShoulder,
        Set<StatusEffect> statusEffects,
        Set<SkinLayer> visibleSkinLayers
    ) {
        public VisibleMetadata {
            if (!Double.isFinite(scale) || scale <= 0) {
                throw new IllegalArgumentException("scale must be finite and positive");
            }
            Objects.requireNonNull(customName, "customName");
            if (pose == null || pose.isBlank()) throw new IllegalArgumentException("pose is required");
            Objects.requireNonNull(sleepingPosition, "sleepingPosition");
            Objects.requireNonNull(activeHand, "activeHand");
            Objects.requireNonNull(mainHand, "mainHand");
            Objects.requireNonNull(leftShoulder, "leftShoulder");
            Objects.requireNonNull(rightShoulder, "rightShoulder");
            statusEffects = Set.copyOf(Objects.requireNonNull(statusEffects, "statusEffects"));
            visibleSkinLayers = Set.copyOf(
                Objects.requireNonNull(visibleSkinLayers, "visibleSkinLayers"));
        }
    }

    /** Adventure component encoded as lossless JSON without exporting an Adventure API type. */
    public record ComponentSnapshot(String json) {
        public ComponentSnapshot {
            if (json == null || json.isBlank()) {
                throw new IllegalArgumentException("component json is required");
            }
        }
    }

    /** Sleeping block in the render target's world. */
    public record BlockPosition(int x, int y, int z) { }

    /** Detached shoulder entity state; the opaque state is provider data, not packet metadata. */
    public record ShoulderEntity(String typeKey, String serializedState) {
        public ShoulderEntity {
            if (typeKey == null || typeKey.isBlank()) {
                throw new IllegalArgumentException("shoulder entity typeKey is required");
            }
            serializedState = serializedState == null ? "" : serializedState;
        }
    }

    /** Detached active-effect state from which visible player metadata can be reconstructed. */
    public record StatusEffect(
        String typeKey,
        int amplifier,
        int durationTicks,
        boolean ambient,
        boolean particles,
        boolean icon
    ) {
        public StatusEffect {
            if (typeKey == null || typeKey.isBlank()) throw new IllegalArgumentException("typeKey is required");
            if (amplifier < 0) throw new IllegalArgumentException("amplifier cannot be negative");
        }
    }

    /** Full serialized item state is base64 so mutable item objects never cross the module seam. */
    public record EquipmentItem(String typeKey, int amount, String serializedState) {
        public EquipmentItem {
            if (typeKey == null || typeKey.isBlank()) throw new IllegalArgumentException("typeKey is required");
            if (amount < 0) throw new IllegalArgumentException("amount cannot be negative");
            serializedState = serializedState == null ? "" : serializedState;
        }

        public static EquipmentItem empty() {
            return new EquipmentItem("minecraft:air", 0, "");
        }

        public boolean isEmpty() {
            return amount == 0;
        }
    }

    public enum EquipmentSlot { MAIN_HAND, OFF_HAND, HEAD, CHEST, LEGS, FEET, NONE }
    public enum MainHand { LEFT, RIGHT }
    public enum SkinLayer { CAPE, HAT, JACKET, LEFT_PANTS, LEFT_SLEEVE, RIGHT_PANTS, RIGHT_SLEEVE }
}
