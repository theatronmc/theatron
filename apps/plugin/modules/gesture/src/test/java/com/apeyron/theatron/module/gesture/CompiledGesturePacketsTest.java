package com.apeyron.theatron.module.gesture;

import com.apeyron.theatron.api.gesture.RenderTarget;
import com.github.retrooper.packetevents.event.PacketListenerAbstract;
import com.github.retrooper.packetevents.protocol.color.Color;
import com.github.retrooper.packetevents.protocol.component.ComponentTypes;
import com.github.retrooper.packetevents.protocol.item.ItemStack;
import com.github.retrooper.packetevents.protocol.item.type.ItemTypes;
import com.github.retrooper.packetevents.protocol.player.ClientVersion;
import com.github.retrooper.packetevents.protocol.player.EquipmentSlot;
import com.github.retrooper.packetevents.util.Vector3f;
import com.github.retrooper.packetevents.wrapper.PacketWrapper;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerBundle;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerEntityMetadata;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerSpawnEntity;
import com.google.gson.JsonParser;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

final class CompiledGesturePacketsTest {
    @BeforeAll static void mappings() { TargetPacketFixture.install(); }

    @Test void mountsDressedBonesAndHeldItemsThenSendsOnlyChangedTransformsWithGenerationOwnedCleanup() throws Exception {
        var target = GestureModuleLifecycleTest.validSpikeRequest().target();
        var key = new ProjectionKey(1, 1, target.subject().id(), target.generation(), UUID.randomUUID(), 1, 1, 1);
        var packets = new Packets();
        var projection = packets.allocate(key, target);
        var evaluator = talk().evaluator();
        var skin = dressed();
        var pose = evaluator.sample(0, CompiledGesture.Mode.LOOP, 1, 0, 0);
        packets.spawn(projection, target, skin, pose);
        var spawned = packets.batches.getFirst();
        assertEquals(CompiledGesturePackets.DISPLAYS - 1, spawned.stream().filter(WrapperPlayServerSpawnEntity.class::isInstance).count(),
            "ten bones and two hands; the root is never spawned");
        int display = 1;
        for (var packet : spawned) if (packet instanceof WrapperPlayServerEntityMetadata metadata) {
            ItemStack item = (ItemStack) field(metadata, 23);
            if (display < CompiledGesturePackets.RIGHT_HAND) {
                var bone = skin.get(display - 1);
                assertEquals(bone.itemModel(), item.getComponent(ComponentTypes.ITEM_MODEL).orElseThrow().getModelLocation().toString());
                assertEquals(TargetPacketFixture.protocol(), item.getVersion());
                var tints = item.getComponent(ComponentTypes.CUSTOM_MODEL_DATA_LISTS).orElseThrow();
                assertEquals(List.of(0x112233, 0x445566), tints.getColors().stream().map(Color::asRGB).toList());
                assertEquals(List.of(2f), tints.getFloats());
                assertEquals((byte) 8, field(metadata, 24));
            } else {
                assertEquals(display == CompiledGesturePackets.RIGHT_HAND ? ItemTypes.STICK : ItemTypes.TORCH, item.getType(),
                    "a right-handed target holds its main-hand item on the right");
                assertEquals(display == CompiledGesturePackets.RIGHT_HAND ? (byte) 2 : (byte) 1, field(metadata, 24));
            }
            display++;
        }
        assertEquals(CompiledGesturePackets.DISPLAYS, display);
        assertArrayEquals(Arrays.copyOfRange(projection.ids, 1, CompiledGesturePackets.DISPLAYS), packets.mounted,
            "every display rides the target");
        packets.pose(projection, target, pose); assertEquals(1, packets.batches.size());
        packets.pose(projection, target, evaluator.sample(1000, CompiledGesture.Mode.LOOP, 1, 0, 0));
        assertEquals(2, packets.batches.size());
        var posed = packets.batches.getLast();
        assertTrue(posed.stream().allMatch(packet -> packet instanceof WrapperPlayServerEntityMetadata || packet instanceof WrapperPlayServerBundle),
            "a mounted projection is never teleported");
        assertTrue(posed.stream().filter(WrapperPlayServerEntityMetadata.class::isInstance).count() < CompiledGesturePackets.DISPLAYS - 1);
        assertThrows(IllegalArgumentException.class, () -> packets.destroy(new CompiledProjection(key, projection.ids), true));
        packets.destroy(projection, true); packets.destroy(projection, true);
        assertEquals(3, packets.batches.size());
        assertThrows(IllegalArgumentException.class, () -> packets.pose(projection, target, pose));
    }

    @Test void followsASneakingTargetByLoweringTheRiderOffsetAndRefreshesAChangedHandItem() throws Exception {
        var standing = GestureModuleLifecycleTest.validSpikeRequest().target();
        var packets = new Packets();
        var projection = packets.allocate(new ProjectionKey(1, 1, standing.subject().id(), standing.generation(), UUID.randomUUID(), 1, 1, 1), standing);
        var pose = talk().evaluator().sample(0, CompiledGesture.Mode.LOOP, 1, 0, 0);
        packets.spawn(projection, standing, dressed(), pose);
        var sneaking = with(standing, "SNEAKING", standing.equipment());
        packets.pose(projection, sneaking, pose);
        var moved = metadata(packets.batches.getLast());
        assertEquals(CompiledGesturePackets.DISPLAYS - 1, moved.size(), "a lower passenger point moves every display");
        var torso = (Vector3f) field(moved.getFirst(), 11);
        assertEquals(pose[CompiledGesture.STRIDE + 1] * CompiledGesturePackets.renderScale(sneaking) - 1.5, torso.getY(), 1e-5);

        var armed = new EnumMap<>(sneaking.equipment());
        armed.put(RenderTarget.EquipmentSlot.MAIN_HAND, new RenderTarget.EquipmentItem("minecraft:iron_sword", 1, "sword"));
        packets.held.put(EquipmentSlot.MAIN_HAND, ItemStack.builder().type(ItemTypes.IRON_SWORD).amount(1).build());
        packets.pose(projection, with(sneaking, "SNEAKING", armed), pose);
        assertEquals(List.of(ItemTypes.IRON_SWORD, ItemTypes.TORCH),
            metadata(packets.batches.getLast()).stream().map(value -> ((ItemStack) field(value, 23)).getType()).toList(),
            "only the hand displays are refreshed, each with its current item");
        assertEquals(1, packets.remasks, "a changed item masks the body again, so no real item shows beside the avatar");
    }

    @Test void rejectsIdReuseBeforeAnyBodyMask() {
        var target = GestureModuleLifecycleTest.validSpikeRequest().target(); var packets = new Packets();
        packets.allocate(new ProjectionKey(1, 1, target.subject().id(), target.generation(), UUID.randomUUID(), 1, 1, 1), target);
        packets.next = 1000;
        assertThrows(IllegalArgumentException.class, () -> packets.allocate(
            new ProjectionKey(1, 1, target.subject().id(), target.generation(), UUID.randomUUID(), 2, 2, 2), target));
        assertTrue(packets.batches.isEmpty());
    }

    /** The main-thread cost at spawn (Sprint 140.2): one session's bone items are built once, not once per viewer. */
    @Test void aSecondViewersSpawnReusesTheBoneItemsOfTheSameDressedSkin() throws Exception {
        var target = GestureModuleLifecycleTest.validSpikeRequest().target();
        var packets = new Packets();
        var pose = talk().evaluator().sample(0, CompiledGesture.Mode.LOOP, 1, 0, 0);
        var skin = dressed();
        for (long viewer = 1; viewer <= 2; viewer++) packets.spawn(packets.allocate(new ProjectionKey(1, 1, target.subject().id(),
            target.generation(), UUID.randomUUID(), viewer, viewer, viewer), target), target, skin, pose);
        var first = boneItems(packets.batches.get(0));
        var second = boneItems(packets.batches.get(1));
        assertEquals(CompiledGesture.BONES.size() - 1, first.size());
        for (int bone = 0; bone < first.size(); bone++)
            assertSame(first.get(bone), second.get(bone), "the second viewer's spawn does not rebuild bone " + bone);
        packets.spawn(packets.allocate(new ProjectionKey(1, 1, target.subject().id(), target.generation(), UUID.randomUUID(), 3, 3, 3),
            target), target, dressed(), pose);
        assertNotSame(first.getFirst(), boneItems(packets.batches.get(2)).getFirst(), "another dressing builds its own items");
    }

    private static List<ItemStack> boneItems(List<PacketWrapper<?>> batch) {
        return metadata(batch).subList(0, CompiledGesturePackets.RIGHT_HAND - 1).stream().map(value -> (ItemStack) field(value, 23)).toList();
    }

    @Test void cancelledDisconnectRemainsUnconfirmed() {
        UUID viewer = UUID.randomUUID();
        var player = org.mockito.Mockito.mock(org.bukkit.entity.Player.class);
        org.mockito.Mockito.when(player.isOnline()).thenReturn(true);
        try (var bukkit = org.mockito.Mockito.mockStatic(org.bukkit.Bukkit.class)) {
            bukkit.when(() -> org.bukkit.Bukkit.getPlayer(viewer)).thenReturn(player);
            assertThrows(IllegalStateException.class, () -> new Packets().disconnect(viewer));
            org.mockito.Mockito.when(player.isOnline()).thenReturn(false);
            assertDoesNotThrow(() -> new Packets().disconnect(viewer));
        }
    }

    /**
     * Pins the display orientation proven in the 2026-09-11 owner rehearsal. Every display keeps
     * entity yaw 0 and the body yaw turns the bone offset and rotation inside the transformation:
     * the client's DisplayRenderer would otherwise rotate the offset a second time and scatter the
     * rig, and a 180-degree entity turn instead mirrors the body left/right. The displays ride the
     * target's passenger point, so the height of that point comes off every translation.
     */
    @Test void appliesBodyYawInsideTheTransformationWithEntityYawZero() {
        var base = GestureModuleLifecycleTest.validSpikeRequest().target();
        for (float yaw : new float[] {0f, 90f, 180f}) {
            var target = new RenderTarget(base.subject(), base.entityNetworkId(), base.entityId(),
                base.world(), base.anchor(), new RenderTarget.BodyOrientation(yaw, yaw, 0), base.metadata(),
                base.equipment(), base.generation(), base.skin());
            var packets = new Packets();
            var projection = packets.allocate(new ProjectionKey(1, 1, target.subject().id(), target.generation(), UUID.randomUUID(), 1, 1, 1), target);
            double[] pose = new double[CompiledGesture.BONES.size() * CompiledGesture.STRIDE];
            for (int bone = 0; bone < CompiledGesture.BONES.size(); bone++) {
                int o = bone * CompiledGesture.STRIDE;
                pose[o + 6] = 1;
                pose[o + 7] = pose[o + 8] = pose[o + 9] = 1;
            }
            pose[CompiledGesture.STRIDE] = 1; // bone 1 sits one block along +X in rig space
            packets.spawn(projection, target, dressed(), pose);

            var batch = packets.batches.getFirst();
            batch.stream().filter(WrapperPlayServerSpawnEntity.class::isInstance).map(WrapperPlayServerSpawnEntity.class::cast)
                .forEach(spawn -> assertEquals(0f, spawn.getYaw(), "display entity yaw must stay 0 at body yaw " + yaw));
            var first = metadata(batch).getFirst();
            var translation = (Vector3f) field(first, 11);
            var rotation = (com.github.retrooper.packetevents.util.Quaternion4f) field(first, 13);
            double scale = CompiledGesturePackets.renderScale(target), angle = -Math.toRadians(yaw);
            assertEquals(scale * Math.cos(angle), translation.getX(), 1e-5);
            assertEquals(-CompiledGesturePackets.passengerHeight(target), translation.getY(), 1e-5);
            assertEquals(-scale * Math.sin(angle), translation.getZ(), 1e-5);
            assertEquals(0, rotation.getX(), 1e-6);
            assertEquals(Math.sin(angle / 2), rotation.getY(), 1e-6);
            assertEquals(0, rotation.getZ(), 1e-6);
            assertEquals(Math.cos(angle / 2), rotation.getW(), 1e-6);
        }
    }

    /** Ten pixel-model bones dressed in a skin the way the UV index dresses them (ADR-0112). */
    static List<SkinIndex.Dressed> dressed() {
        return CompiledGesture.BONES.subList(1, CompiledGesture.BONES.size()).stream()
            .map(bone -> new SkinIndex.Dressed("theatron:gesture/pixel/classic/" + bone, new int[] { 0x112233, 0x445566 }, new float[] { 2f }))
            .toList();
    }

    private static CompiledGesture talk() throws Exception {
        Path root = Path.of(System.getProperty("theatron.gesture.fixtureRoot"));
        return CompiledGesture.decode(JsonParser.parseString(Files.readString(root.resolve("rig.json"))).getAsJsonObject(),
            JsonParser.parseString(Files.readString(root.resolve("clips.json"))).getAsJsonObject()).get(com.apeyron.theatron.api.gesture.GestureIds.TALK);
    }

    private static RenderTarget with(RenderTarget target, String pose,
        Map<RenderTarget.EquipmentSlot, RenderTarget.EquipmentItem> equipment) {
        var m = target.metadata();
        var metadata = new RenderTarget.VisibleMetadata(m.onFire(), "SNEAKING".equals(pose), m.sprinting(), m.swimming(),
            m.invisible(), m.glowing(), m.gliding(), m.riptiding(), m.airSupply(), m.scale(), m.customName(), m.customNameVisible(),
            m.silent(), m.gravity(), pose, m.sleepingPosition(), m.frozenTicks(), m.usingItem(), m.activeHand(), m.health(),
            m.absorption(), m.displayedScore(), m.arrowsInBody(), m.beeStingersInBody(), m.mainHand(), m.leftShoulder(),
            m.rightShoulder(), m.statusEffects(), m.visibleSkinLayers());
        return new RenderTarget(target.subject(), target.entityNetworkId(), target.entityId(), target.world(),
            target.anchor(), target.bodyOrientation(), metadata, equipment, target.generation(), target.skin());
    }

    private static List<WrapperPlayServerEntityMetadata> metadata(List<PacketWrapper<?>> batch) {
        return batch.stream().filter(WrapperPlayServerEntityMetadata.class::isInstance).map(WrapperPlayServerEntityMetadata.class::cast).toList();
    }

    private static Object field(WrapperPlayServerEntityMetadata metadata, int index) {
        return metadata.getEntityMetadata().stream().filter(value -> value.getIndex() == index).findFirst().orElseThrow().getValue();
    }

    private static final class Packets extends CompiledGesturePackets {
        int next = 1000;
        int[] mounted;
        final List<List<PacketWrapper<?>>> batches = new ArrayList<>();
        final Map<EquipmentSlot, ItemStack> held = new EnumMap<>(Map.of(
            EquipmentSlot.MAIN_HAND, ItemStack.builder().type(ItemTypes.STICK).amount(1).build(),
            EquipmentSlot.OFF_HAND, ItemStack.builder().type(ItemTypes.TORCH).amount(1).build()));
        @Override String target() { return System.getProperty("theatron.target"); }
        @Override ClientVersion protocol() { return TargetPacketFixture.protocol(); }
        @Override PacketListenerAbstract listener() { return new PacketListenerAbstract() {}; }
        @Override List<PacketWrapper<?>> mask(ProjectionKey key, RenderTarget target, int[] mounted) { this.mounted = mounted; return List.of(); }
        @Override List<PacketWrapper<?>> restore(ProjectionKey key) { return List.of(); }
        int remasks;
        @Override List<PacketWrapper<?>> remask(ProjectionKey key) { remasks++; return List.of(); }
        @Override void retired(ProjectionKey key) { }
        @Override Map<EquipmentSlot, ItemStack> held(RenderTarget target) { return held; }
        @Override int nextEntityId(RenderTarget target) { return ++next; }
        @Override void send(UUID viewer, List<PacketWrapper<?>> packets) { batches.add(List.copyOf(packets)); }
    }
}
