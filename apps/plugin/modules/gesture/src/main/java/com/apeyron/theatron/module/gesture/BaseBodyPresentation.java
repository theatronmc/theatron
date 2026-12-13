package com.apeyron.theatron.module.gesture;

import com.apeyron.theatron.api.gesture.RenderTarget;
import com.github.retrooper.packetevents.protocol.entity.data.EntityData;
import com.github.retrooper.packetevents.protocol.entity.data.EntityDataType;
import com.github.retrooper.packetevents.protocol.entity.data.EntityDataTypes;
import com.github.retrooper.packetevents.protocol.item.ItemStack;
import com.github.retrooper.packetevents.protocol.nbt.NBT;
import com.github.retrooper.packetevents.protocol.player.Equipment;
import com.github.retrooper.packetevents.protocol.player.EquipmentSlot;
import com.github.retrooper.packetevents.wrapper.PacketWrapper;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerEntityEquipment;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerEntityMetadata;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerSetPassengers;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Stream;

/**
 * Masks a gesture target's own body for one viewer while the projection's displays perform, then
 * restores it. Packet callbacks supply only detached values; Citizens and Bukkit state are
 * prepared outside the PacketEvents listener. Every lane runs this class; only its player watcher
 * layout comes from the lane's source family. Package-private; wired through {@link TargetGesturePackets}.
 */
final class BaseBodyPresentation {
    static final List<EquipmentSlot> PLAYER_EQUIPMENT_SLOTS = List.of(
        EquipmentSlot.MAIN_HAND, EquipmentSlot.OFF_HAND, EquipmentSlot.BOOTS,
        EquipmentSlot.LEGGINGS, EquipmentSlot.CHEST_PLATE, EquipmentSlot.HELMET);
    private static final byte INVISIBLE = 0x20;
    private static final byte GLOWING = 0x40;

    /** Entity 0–7 and LivingEntity 8–14, identical on every supported lane; the list index is the watcher index. */
    private static final List<EntityDataType<?>> LIVING_ENTITY_FIELDS = List.of(
        EntityDataTypes.BYTE,                    // 0 shared flags
        EntityDataTypes.INT,                     // 1 air supply
        EntityDataTypes.OPTIONAL_ADV_COMPONENT,  // 2 custom name
        EntityDataTypes.BOOLEAN,                 // 3 custom name visible
        EntityDataTypes.BOOLEAN,                 // 4 silent
        EntityDataTypes.BOOLEAN,                 // 5 no gravity
        EntityDataTypes.ENTITY_POSE,             // 6 pose
        EntityDataTypes.INT,                     // 7 frozen ticks
        EntityDataTypes.BYTE,                    // 8 living flags
        EntityDataTypes.FLOAT,                   // 9 health
        EntityDataTypes.PARTICLES,               // 10 effect particles (a list since 1.20.5, not a packed colour)
        EntityDataTypes.BOOLEAN,                 // 11 ambient effects
        EntityDataTypes.INT,                     // 12 arrows
        EntityDataTypes.INT,                     // 13 bee stingers
        EntityDataTypes.OPTIONAL_BLOCK_POSITION); // 14 sleeping position

    /** This lane's complete player watcher: the shared living-entity fields, then the family's indices 15–20. */
    static final List<EntityDataType<?>> PLAYER_WATCHER = Stream.concat(
        LIVING_ENTITY_FIELDS.stream(), PlayerWatcherLayout.PLAYER_FIELDS.stream()).toList();

    private final BaseStateSource baseStates;
    private final Map<ProjectionKey, ActivePresentation> activeByKey = new LinkedHashMap<>();

    BaseBodyPresentation(BaseStateSource baseStates) {
        this.baseStates = Objects.requireNonNull(baseStates, "baseStates");
    }

    /** {@code mounted} are the projection's displays, carried as extra passengers of the masked entity (ADR-0112). */
    synchronized List<PacketWrapper<?>> activate(ProjectionKey key, RenderTarget target, int[] mounted) {
        Objects.requireNonNull(key, "key");
        Objects.requireNonNull(target, "target");
        if (findAnySubject(key.viewerId(), key.subjectId()) != null) {
            throw new IllegalStateException("viewer already owns a presentation for this subject");
        }
        BaseEntityState base = Objects.requireNonNull(
            baseStates.snapshot(target, key.viewerId()), "complete base state");
        ActivePresentation state = new ActivePresentation(key, target, base, false,
            Objects.requireNonNull(mounted, "mounted").clone());
        activeByKey.put(key, state);
        return maskPackets(target.entityNetworkId(), base, state.mounted());
    }

    synchronized Optional<WrapperPlayServerEntityMetadata> rewriteMetadata(UUID viewerId,
        WrapperPlayServerEntityMetadata outbound) {
        Objects.requireNonNull(viewerId, "viewerId");
        Objects.requireNonNull(outbound, "outbound");
        ActivePresentation current = findBase(viewerId, outbound.getEntityId());
        if (current == null) return Optional.empty();
        BaseEntityState updated = current.base().mergeMetadata(outbound.getEntityMetadata());
        activeByKey.put(current.key(), current.withBase(updated));
        return Optional.of(new WrapperPlayServerEntityMetadata(outbound.getEntityId(),
            maskMetadata(outbound.getEntityMetadata())));
    }

    synchronized Optional<WrapperPlayServerEntityEquipment> rewriteEquipment(UUID viewerId,
        WrapperPlayServerEntityEquipment outbound) {
        Objects.requireNonNull(viewerId, "viewerId");
        Objects.requireNonNull(outbound, "outbound");
        ActivePresentation current = findBase(viewerId, outbound.getEntityId());
        if (current == null) return Optional.empty();
        BaseEntityState updated = current.base().mergeEquipment(outbound.getEquipment());
        activeByKey.put(current.key(), current.withBase(updated));
        return Optional.of(new WrapperPlayServerEntityEquipment(outbound.getEntityId(),
            outbound.getEquipment().stream()
                .map(value -> new Equipment(value.getSlot(), ItemStack.EMPTY.copy())).toList()));
    }

    /** Keeps the mounted displays riding when the server sends the masked entity's real passengers. */
    synchronized Optional<WrapperPlayServerSetPassengers> rewritePassengers(UUID viewerId,
        WrapperPlayServerSetPassengers outbound) {
        Objects.requireNonNull(viewerId, "viewerId");
        Objects.requireNonNull(outbound, "outbound");
        ActivePresentation current = findBase(viewerId, outbound.getEntityId());
        if (current == null) return Optional.empty();
        activeByKey.put(current.key(), current.withBase(current.base().withPassengers(outbound.getPassengers())));
        return Optional.of(new WrapperPlayServerSetPassengers(outbound.getEntityId(),
            riders(outbound.getPassengers(), current.mounted())));
    }

    /** Empties the masked entity's equipment again; a performer's own client refills it from inventory updates. */
    synchronized List<PacketWrapper<?>> remask(ProjectionKey key) {
        ActivePresentation current = activeByKey.get(key);
        if (current == null || current.retiring()) return List.of();
        return List.of(new WrapperPlayServerEntityEquipment(current.target().entityNetworkId(), emptyEquipment()));
    }

    synchronized Deactivation beginDeactivate(ProjectionKey key) {
        ActivePresentation current = activeByKey.get(key);
        if (current == null) return Deactivation.NONE;
        ActivePresentation retiring = current.retiring() ? current : current.asRetiring();
        activeByKey.put(key, retiring);
        return new Deactivation(restorePackets(retiring.target().entityNetworkId(), retiring.base()));
    }

    synchronized void completeDeactivate(ProjectionKey key) {
        ActivePresentation current = activeByKey.get(key);
        if (current != null) activeByKey.remove(key, current);
    }

    private ActivePresentation findBase(UUID viewerId, int entityId) {
        for (ActivePresentation candidate : activeByKey.values()) {
            if (candidate.key().viewerId().equals(viewerId)
                && candidate.target().entityNetworkId() == entityId) {
                return candidate;
            }
        }
        return null;
    }

    private ActivePresentation findAnySubject(UUID viewerId, UUID subjectId) {
        for (ActivePresentation candidate : activeByKey.values()) {
            if (candidate.key().viewerId().equals(viewerId)
                && candidate.key().subjectId().equals(subjectId)) return candidate;
        }
        return null;
    }

    private static List<PacketWrapper<?>> maskPackets(int entityId, BaseEntityState state, int[] mounted) {
        return List.of(new WrapperPlayServerEntityMetadata(entityId,
                maskMetadata(state.metadata.values())),
            new WrapperPlayServerEntityEquipment(entityId, emptyEquipment()),
            new WrapperPlayServerSetPassengers(entityId, riders(state.passengers(), mounted)));
    }

    private static List<PacketWrapper<?>> restorePackets(int entityId, BaseEntityState state) {
        return List.of(new WrapperPlayServerEntityMetadata(entityId,
                state.metadata.values().stream().map(BaseBodyPresentation::copyData).toList()),
            new WrapperPlayServerEntityEquipment(entityId, state.equipmentPackets()),
            new WrapperPlayServerSetPassengers(entityId, state.passengers()));
    }

    private static int[] riders(int[] passengers, int[] mounted) {
        int[] riders = java.util.Arrays.copyOf(passengers, passengers.length + mounted.length);
        System.arraycopy(mounted, 0, riders, passengers.length, mounted.length);
        return riders;
    }

    private static List<EntityData<?>> maskMetadata(Iterable<EntityData<?>> source) {
        ArrayList<EntityData<?>> masked = new ArrayList<>();
        for (EntityData<?> value : source) {
            if (value.getIndex() == 0 && value.getType() == EntityDataTypes.BYTE) {
                byte flags = (byte) value.getValue();
                masked.add(new EntityData<>(0, EntityDataTypes.BYTE,
                    (byte) ((flags | INVISIBLE) & ~GLOWING)));
            } else {
                masked.add(copyData(value));
            }
        }
        return List.copyOf(masked);
    }

    private static List<Equipment> emptyEquipment() {
        return PLAYER_EQUIPMENT_SLOTS.stream()
            .map(slot -> new Equipment(slot, ItemStack.EMPTY.copy())).toList();
    }

    @SuppressWarnings({"rawtypes", "unchecked"})
    private static EntityData<?> copyData(EntityData<?> source) {
        return new EntityData(source.getIndex(), source.getType(), detachedValue(source.getValue()));
    }

    private static <T extends com.github.retrooper.packetevents.protocol.particle.data.ParticleData> Object detachedParticle(
        com.github.retrooper.packetevents.protocol.particle.Particle<T> particle) {
        return new com.github.retrooper.packetevents.protocol.particle.Particle<>(particle.getType(), particle.getData());
    }

    private static Object detachedValue(Object value) {
        if (value == null || value instanceof String || value instanceof Number
            || value instanceof Boolean || value instanceof Character || value instanceof UUID
            || value instanceof Enum<?> || value instanceof net.kyori.adventure.text.Component) return value;
        if (value instanceof ItemStack item) return item.copy();
        if (value instanceof NBT nbt) return nbt.copy();
        // Effect particles (index 10) are mutable holders; keep the type and data but not the instance.
        if (value instanceof com.github.retrooper.packetevents.protocol.particle.Particle<?> particle) {
            return detachedParticle(particle);
        }
        if (value instanceof Optional<?> optional) {
            return optional.map(BaseBodyPresentation::detachedValue);
        }
        if (value instanceof byte[] array) return array.clone();
        if (value instanceof short[] array) return array.clone();
        if (value instanceof int[] array) return array.clone();
        if (value instanceof long[] array) return array.clone();
        if (value instanceof float[] array) return array.clone();
        if (value instanceof double[] array) return array.clone();
        if (value instanceof char[] array) return array.clone();
        if (value instanceof boolean[] array) return array.clone();
        if (value instanceof Object[] array) {
            Object[] copy = array.clone();
            for (int index = 0; index < copy.length; index++) copy[index] = detachedValue(copy[index]);
            return copy;
        }
        if (value instanceof List<?> values) {
            return values.stream().map(BaseBodyPresentation::detachedValue).toList();
        }
        if (value instanceof Set<?> values) {
            HashSet<Object> copy = new HashSet<>();
            values.forEach(item -> copy.add(detachedValue(item)));
            return Set.copyOf(copy);
        }
        if (value instanceof Map<?, ?> values) {
            LinkedHashMap<Object, Object> copy = new LinkedHashMap<>();
            values.forEach((key, item) -> copy.put(detachedValue(key), detachedValue(item)));
            return java.util.Collections.unmodifiableMap(copy);
        }
        if (value instanceof com.github.retrooper.packetevents.util.Vector3i vector) {
            return new com.github.retrooper.packetevents.util.Vector3i(
                vector.getX(), vector.getY(), vector.getZ());
        }
        if (value instanceof com.github.retrooper.packetevents.util.Vector3f vector) {
            return new com.github.retrooper.packetevents.util.Vector3f(
                vector.getX(), vector.getY(), vector.getZ());
        }
        if (value instanceof com.github.retrooper.packetevents.util.Quaternion4f quaternion) {
            return new com.github.retrooper.packetevents.util.Quaternion4f(
                quaternion.getX(), quaternion.getY(), quaternion.getZ(), quaternion.getW());
        }
        throw new IllegalArgumentException("unsupported mutable metadata value: "
            + value.getClass().getName());
    }

    @FunctionalInterface interface BaseStateSource {
        BaseEntityState snapshot(RenderTarget target, UUID viewerId);
    }

    static final class BaseEntityState {
        private final Map<Integer, EntityData<?>> metadata;
        private final Map<EquipmentSlot, ItemStack> equipment;
        private final int[] passengers;

        BaseEntityState(Map<Integer, EntityData<?>> metadata,
            Map<EquipmentSlot, ItemStack> equipment, int[] passengers) {
            this.passengers = Objects.requireNonNull(passengers, "passengers").clone();
            LinkedHashMap<Integer, EntityData<?>> copiedMetadata = new LinkedHashMap<>();
            Objects.requireNonNull(metadata, "metadata").entrySet().stream()
                .sorted(Map.Entry.comparingByKey()).forEach(entry -> {
                    if (entry.getKey() != entry.getValue().getIndex()) {
                        throw new IllegalArgumentException("metadata index and map key differ");
                    }
                    copiedMetadata.put(entry.getKey(), copyData(entry.getValue()));
                });
            for (int index = 0; index < PLAYER_WATCHER.size(); index++) {
                EntityData<?> value = copiedMetadata.get(index);
                if (value == null) {
                    throw new IllegalArgumentException("player watcher metadata is missing index " + index);
                }
                if (value.getType() != PLAYER_WATCHER.get(index)) {
                    throw new IllegalArgumentException("player watcher index " + index + " is "
                        + value.getType().getName() + ", this lane expects " + PLAYER_WATCHER.get(index).getName());
                }
            }
            if (copiedMetadata.size() != PLAYER_WATCHER.size()) {
                throw new IllegalArgumentException("player watcher metadata has indices beyond "
                    + (PLAYER_WATCHER.size() - 1));
            }
            EnumMap<EquipmentSlot, ItemStack> copiedEquipment = new EnumMap<>(EquipmentSlot.class);
            for (EquipmentSlot slot : PLAYER_EQUIPMENT_SLOTS) {
                ItemStack item = Objects.requireNonNull(equipment, "equipment").get(slot);
                if (item == null) throw new IllegalArgumentException("complete equipment missing " + slot);
                copiedEquipment.put(slot, item.copy());
            }
            if (equipment.size() != PLAYER_EQUIPMENT_SLOTS.size()) {
                throw new IllegalArgumentException("complete player equipment contains unsupported slots");
            }
            this.metadata = java.util.Collections.unmodifiableMap(copiedMetadata);
            this.equipment = java.util.Collections.unmodifiableMap(copiedEquipment);
        }

        BaseEntityState mergeMetadata(List<EntityData<?>> updates) {
            LinkedHashMap<Integer, EntityData<?>> merged = new LinkedHashMap<>(metadata);
            for (EntityData<?> update : updates) merged.put(update.getIndex(), copyData(update));
            return new BaseEntityState(merged, equipment, passengers);
        }

        BaseEntityState mergeEquipment(List<Equipment> updates) {
            EnumMap<EquipmentSlot, ItemStack> merged = new EnumMap<>(EquipmentSlot.class);
            equipment.forEach((slot, item) -> merged.put(slot, item.copy()));
            for (Equipment update : updates) {
                if (!PLAYER_EQUIPMENT_SLOTS.contains(update.getSlot())) {
                    throw new IllegalArgumentException("unsupported player equipment slot");
                }
                merged.put(update.getSlot(), update.getItem().copy());
            }
            return new BaseEntityState(metadata, merged, passengers);
        }

        BaseEntityState withPassengers(int[] value) { return new BaseEntityState(metadata, equipment, value); }

        int[] passengers() { return passengers.clone(); }

        List<Equipment> equipmentPackets() {
            return PLAYER_EQUIPMENT_SLOTS.stream()
                .map(slot -> new Equipment(slot, equipment.get(slot).copy())).toList();
        }
    }

    record Deactivation(List<PacketWrapper<?>> restorePackets) {
        private static final Deactivation NONE = new Deactivation(List.of());
        Deactivation {
            restorePackets = List.copyOf(Objects.requireNonNull(restorePackets, "restorePackets"));
        }
    }

    private record ActivePresentation(
        ProjectionKey key,
        RenderTarget target,
        BaseEntityState base,
        boolean retiring,
        int[] mounted
    ) {
        private ActivePresentation withBase(BaseEntityState value) {
            return new ActivePresentation(key, target, value, retiring, mounted);
        }
        private ActivePresentation asRetiring() {
            return new ActivePresentation(key, target, base, true, mounted);
        }
    }
}
