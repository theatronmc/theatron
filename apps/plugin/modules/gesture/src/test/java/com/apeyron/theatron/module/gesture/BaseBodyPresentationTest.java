package com.apeyron.theatron.module.gesture;

import com.apeyron.theatron.api.gesture.RenderTarget;
import com.github.retrooper.packetevents.event.PacketListenerAbstract;
import com.github.retrooper.packetevents.protocol.entity.data.EntityData;
import com.github.retrooper.packetevents.protocol.entity.data.EntityDataType;
import com.github.retrooper.packetevents.protocol.entity.data.EntityDataTypes;
import com.github.retrooper.packetevents.protocol.entity.pose.EntityPose;
import com.github.retrooper.packetevents.protocol.item.ItemStack;
import com.github.retrooper.packetevents.protocol.nbt.NBTCompound;
import com.github.retrooper.packetevents.protocol.player.ClientVersion;
import com.github.retrooper.packetevents.protocol.player.EquipmentSlot;
import com.github.retrooper.packetevents.protocol.player.HumanoidArm;
import com.github.retrooper.packetevents.wrapper.PacketWrapper;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerEntityMetadata;
import com.google.gson.JsonParser;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DynamicTest;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestFactory;
import static org.junit.jupiter.api.Assertions.*;

/** The masking presentation against the player watcher of the lane under test. */
final class BaseBodyPresentationTest {
    /**
     * One representative value per watcher type, so the complete watcher follows whatever layout the lane
     * compiles. Built on demand: {@code EntityDataTypes} must not initialize before the PacketEvents fixture.
     */
    private static Map<EntityDataType<?>, Object> samples() {
        return Map.ofEntries(
            Map.entry(EntityDataTypes.BYTE, (byte) 0),
            Map.entry(EntityDataTypes.INT, 0),
            Map.entry(EntityDataTypes.FLOAT, 0f),
            Map.entry(EntityDataTypes.BOOLEAN, false),
            Map.entry(EntityDataTypes.OPTIONAL_ADV_COMPONENT, Optional.empty()),
            Map.entry(EntityDataTypes.ENTITY_POSE, EntityPose.STANDING),
            Map.entry(EntityDataTypes.PARTICLES, List.of()),
            Map.entry(EntityDataTypes.OPTIONAL_BLOCK_POSITION, Optional.empty()),
            Map.entry(EntityDataTypes.HUMANOID_ARM, HumanoidArm.RIGHT),
            Map.entry(EntityDataTypes.OPTIONAL_INT, Optional.of(2)),
            Map.entry(EntityDataTypes.NBT, new NBTCompound()));
    }

    @BeforeAll static void mappings() { TargetPacketFixture.install(); }

    @Test void acceptsTheCompletePlayerWatcherBeforeAnyGestureIsProjected() {
        assertEquals(21, BaseBodyPresentation.PLAYER_WATCHER.size());
        assertDoesNotThrow(() -> new BaseBodyPresentation.BaseEntityState(metadata(), equipment(), new int[0]));
    }

    @Test void refusesAForeignTypeAMissingIndexAndAnExtraIndex() {
        var foreign = metadata();
        foreign.put(15, new EntityData<>(15, EntityDataTypes.STRING, ""));
        var refused = assertThrows(IllegalArgumentException.class,
            () -> new BaseBodyPresentation.BaseEntityState(foreign, equipment(), new int[0]));
        assertTrue(refused.getMessage().contains("index 15"), refused.getMessage());
        var incomplete = metadata();
        incomplete.remove(20);
        assertThrows(IllegalArgumentException.class,
            () -> new BaseBodyPresentation.BaseEntityState(incomplete, equipment(), new int[0]));
        var extra = metadata();
        extra.put(21, new EntityData<>(21, EntityDataTypes.BYTE, (byte) 0));
        assertThrows(IllegalArgumentException.class,
            () -> new BaseBodyPresentation.BaseEntityState(extra, equipment(), new int[0]));
    }

    @TestFactory
    Stream<DynamicTest> projectsEveryBundledPlayerGestureAndRestoresWatcher() throws Exception {
        var root = Path.of(System.getProperty("theatron.gesture.fixtureRoot"));
        var clips = CompiledGesture.decode(
            JsonParser.parseString(Files.readString(root.resolve("rig.json"))).getAsJsonObject(),
            JsonParser.parseString(Files.readString(root.resolve("clips.json"))).getAsJsonObject());
        assertTrue(clips.containsKey("theatron:backflip"));
        return clips.entrySet().stream().map(entry -> DynamicTest.dynamicTest(entry.getKey(), () -> {
            var base = GestureModuleLifecycleTest.validSpikeRequest().target();
            var target = new RenderTarget(
                new RenderTarget.Player(base.entityId()), base.entityNetworkId(), base.entityId(),
                base.world(), base.anchor(), base.bodyOrientation(), base.metadata(), base.equipment(), base.generation(), base.skin());
            var key = new ProjectionKey(1, 1, target.subject().id(), target.generation(), UUID.randomUUID(), 1, 1, 1);
            var packets = new PresentationPackets();
            var projection = packets.allocate(key, target);
            var clip = entry.getValue();
            var evaluator = clip.evaluator();
            packets.spawn(projection, target, CompiledGesturePacketsTest.dressed(), evaluator.sample(0, CompiledGesture.Mode.ONCE, 1, 0, 0));
            for (int ms = 50; ms <= clip.durationMs(); ms += 50)
                packets.pose(projection, target, evaluator.sample(ms, CompiledGesture.Mode.ONCE, 1, 0, 0));
            packets.destroy(projection, true);
            var restored = packets.batches.getLast().stream()
                .filter(WrapperPlayServerEntityMetadata.class::isInstance)
                .map(WrapperPlayServerEntityMetadata.class::cast)
                .filter(packet -> packet.getEntityId() == target.entityNetworkId()).findFirst().orElseThrow();
            assertEquals(BaseBodyPresentation.PLAYER_WATCHER.size(), restored.getEntityMetadata().size());
            for (var value : restored.getEntityMetadata()) {
                assertSame(metadata().get(value.getIndex()).getType(), value.getType());
                assertEquals(metadata().get(value.getIndex()).getValue(), value.getValue());
            }
        }));
    }

    private static final class PresentationPackets extends CompiledGesturePackets {
        private int next = 1000;
        final List<List<PacketWrapper<?>>> batches = new ArrayList<>();
        final BaseBodyPresentation presentation = new BaseBodyPresentation(
            (target, viewer) -> new BaseBodyPresentation.BaseEntityState(
                BaseBodyPresentationTest.metadata(), BaseBodyPresentationTest.equipment(), new int[0]));
        @Override String target() { return System.getProperty("theatron.target"); }
        @Override ClientVersion protocol() { return TargetPacketFixture.protocol(); }
        @Override PacketListenerAbstract listener() { return new PacketListenerAbstract() {}; }
        @Override int nextEntityId(RenderTarget target) { return ++next; }
        @Override Map<EquipmentSlot, ItemStack> held(RenderTarget target) { return BaseBodyPresentationTest.equipment(); }
        @Override List<PacketWrapper<?>> mask(ProjectionKey key, RenderTarget target, int[] mounted) {
            return presentation.activate(key, target, mounted);
        }
        @Override List<PacketWrapper<?>> restore(ProjectionKey key) { return presentation.beginDeactivate(key).restorePackets(); }
        @Override List<PacketWrapper<?>> remask(ProjectionKey key) { return presentation.remask(key); }
        @Override void retired(ProjectionKey key) { presentation.completeDeactivate(key); }
        @Override void send(UUID viewer, List<PacketWrapper<?>> packets) { batches.add(List.copyOf(packets)); }
    }

    @SuppressWarnings({"rawtypes", "unchecked"})
    static Map<Integer, EntityData<?>> metadata() {
        Map<Integer, EntityData<?>> result = new LinkedHashMap<>();
        var watcher = BaseBodyPresentation.PLAYER_WATCHER;
        var samples = samples();
        for (int index = 0; index < watcher.size(); index++) {
            Object sample = samples.get(watcher.get(index));
            assertNotNull(sample, "no sample value for watcher type " + watcher.get(index).getName());
            result.put(index, new EntityData(index, watcher.get(index), sample));
        }
        return result;
    }

    static Map<EquipmentSlot, ItemStack> equipment() {
        var result = new EnumMap<EquipmentSlot, ItemStack>(EquipmentSlot.class);
        BaseBodyPresentation.PLAYER_EQUIPMENT_SLOTS.forEach(slot -> result.put(slot, ItemStack.EMPTY));
        return result;
    }
}
