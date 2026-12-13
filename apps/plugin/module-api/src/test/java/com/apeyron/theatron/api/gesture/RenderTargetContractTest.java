package com.apeyron.theatron.api.gesture;

import java.util.EnumMap;
import java.util.EnumSet;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

final class RenderTargetContractTest {
    private static final UUID NPC_ID = UUID.fromString("00000000-0000-0000-0000-000000000011");
    private static final UUID ENTITY_ID = UUID.fromString("00000000-0000-0000-0000-000000000012");
    private static final UUID WORLD_ID = UUID.fromString("00000000-0000-0000-0000-000000000013");

    @Test
    void detachesEveryMutableAppearanceCollectionFromTheProvider() {
        Set<RenderTarget.SkinLayer> skinLayers = EnumSet.of(RenderTarget.SkinLayer.HAT);
        Set<RenderTarget.StatusEffect> statusEffects = new java.util.HashSet<>(Set.of(
            new RenderTarget.StatusEffect("minecraft:glowing", 0, 100, false, true, true)));
        var metadata = metadata(skinLayers, statusEffects);
        Map<RenderTarget.EquipmentSlot, RenderTarget.EquipmentItem> equipment = equipment();
        equipment.put(RenderTarget.EquipmentSlot.MAIN_HAND,
            new RenderTarget.EquipmentItem("minecraft:stick", 1, "c3RpY2s="));

        RenderTarget snapshot = new RenderTarget(
            new RenderTarget.Npc("npc:ada", NPC_ID), 41, ENTITY_ID,
            new RenderTarget.WorldIdentity(WORLD_ID, "minecraft:overworld"),
            new RenderTarget.Transform(1.25, 64, -2.5, 90, 12),
            new RenderTarget.BodyOrientation(80, 90, 12), metadata, equipment, 7);

        skinLayers.add(RenderTarget.SkinLayer.CAPE);
        statusEffects.clear();
        equipment.clear();

        assertEquals(Set.of(RenderTarget.SkinLayer.HAT), snapshot.metadata().visibleSkinLayers());
        assertEquals(1, snapshot.metadata().statusEffects().size());
        assertEquals(6, snapshot.equipment().size());
        assertThrows(UnsupportedOperationException.class,
            () -> snapshot.metadata().visibleSkinLayers().add(RenderTarget.SkinLayer.CAPE));
        assertThrows(UnsupportedOperationException.class,
            () -> snapshot.equipment().put(RenderTarget.EquipmentSlot.HEAD,
                RenderTarget.EquipmentItem.empty()));
    }

    @Test
    void rejectsAnIncompleteEquipmentSnapshot() {
        assertThrows(IllegalArgumentException.class, () -> new RenderTarget(
            new RenderTarget.Npc("npc:ada", NPC_ID), 41, ENTITY_ID,
            new RenderTarget.WorldIdentity(WORLD_ID, "minecraft:overworld"),
            new RenderTarget.Transform(1.25, 64, -2.5, 90, 12),
            new RenderTarget.BodyOrientation(80, 90, 12), metadata(Set.of(), Set.of()), Map.of(), 7));
    }

    @Test
    void resolutionMakesAvailabilityAndEveryUnavailableCauseExplicit() {
        RenderTarget snapshot = snapshot();

        assertEquals(snapshot, NpcRenderTargetResult.available(snapshot).target().orElseThrow());
        for (NpcRenderTargetResult.Status status : Set.of(
            NpcRenderTargetResult.Status.INVALID_PLACEMENT_KEY,
            NpcRenderTargetResult.Status.MISSING,
            NpcRenderTargetResult.Status.UNSPAWNED,
            NpcRenderTargetResult.Status.NON_PLAYER,
            NpcRenderTargetResult.Status.STALE,
            NpcRenderTargetResult.Status.PROVIDER_UNAVAILABLE)) {
            NpcRenderTargetResult result = NpcRenderTargetResult.unavailable(status, "not available");
            assertEquals(status, result.status());
            assertEquals(true, result.target().isEmpty());
        }
    }

    @Test
    void namesAnNpcOrAPlayerSubjectAndNpcResolutionCarriesOnlyNpcs() {
        assertThrows(IllegalArgumentException.class, () -> new RenderTarget.Npc(" ", NPC_ID));
        assertThrows(NullPointerException.class, () -> new RenderTarget.Player(null));
        assertEquals(NPC_ID, new RenderTarget.Npc("npc:ada", NPC_ID).id());
        assertEquals(ENTITY_ID, new RenderTarget.Player(ENTITY_ID).id());
        RenderTarget npc = snapshot();
        RenderTarget player = new RenderTarget(new RenderTarget.Player(ENTITY_ID), npc.entityNetworkId(), ENTITY_ID,
            npc.world(), npc.anchor(), npc.bodyOrientation(), npc.metadata(), npc.equipment(), 1);
        assertThrows(IllegalArgumentException.class, () -> NpcRenderTargetResult.available(player));
    }

    @Test
    void preservesLosslessPlayerAppearanceWithoutCollapsingAnAbsentName() {
        var styledName = new RenderTarget.ComponentSnapshot(
            "{\"text\":\"Ada\",\"color\":\"#12ab34\",\"bold\":true}");
        var sleepingAt = new RenderTarget.BlockPosition(12, 65, -4);
        var leftShoulder = new RenderTarget.ShoulderEntity(
            "minecraft:parrot", "{Variant:3}");
        var metadata = new RenderTarget.VisibleMetadata(
            false, false, false, false, false, false, false, false,
            300, 1.75, Optional.of(styledName), true, false, true, "SLEEPING",
            Optional.of(sleepingAt), 0, false, RenderTarget.EquipmentSlot.NONE,
            20, 0, 17, 0, 0, RenderTarget.MainHand.RIGHT,
            Optional.of(leftShoulder), Optional.empty(), Set.of(), Set.of());
        var absentName = new RenderTarget.VisibleMetadata(
            false, false, false, false, false, false, false, false,
            300, 1, Optional.empty(), false, false, true, "STANDING",
            Optional.empty(), 0, false, RenderTarget.EquipmentSlot.NONE,
            20, 0, 0, 0, 0, RenderTarget.MainHand.RIGHT,
            Optional.empty(), Optional.empty(), Set.of(), Set.of());

        assertEquals(1.75, metadata.scale());
        assertEquals(styledName, metadata.customName().orElseThrow());
        assertEquals(sleepingAt, metadata.sleepingPosition().orElseThrow());
        assertEquals(17, metadata.displayedScore());
        assertEquals(leftShoulder, metadata.leftShoulder().orElseThrow());
        assertEquals(Optional.empty(), absentName.customName());
    }

    private static RenderTarget snapshot() {
        return new RenderTarget(
            new RenderTarget.Npc("npc:ada", NPC_ID), 41, ENTITY_ID,
            new RenderTarget.WorldIdentity(WORLD_ID, "minecraft:overworld"),
            new RenderTarget.Transform(1.25, 64, -2.5, 90, 12),
            new RenderTarget.BodyOrientation(80, 90, 12), metadata(Set.of(), Set.of()), equipment(), 7);
    }

    private static RenderTarget.VisibleMetadata metadata(
        Set<RenderTarget.SkinLayer> skinLayers, Set<RenderTarget.StatusEffect> statusEffects
    ) {
        return new RenderTarget.VisibleMetadata(
            false, false, false, false, false, false, false, false,
            300, 1, Optional.empty(), false, false, true, "STANDING", Optional.empty(), 0,
            false, RenderTarget.EquipmentSlot.NONE, 20, 0, 0, 0, 0,
            RenderTarget.MainHand.RIGHT, Optional.empty(), Optional.empty(), statusEffects, skinLayers);
    }

    private static EnumMap<RenderTarget.EquipmentSlot, RenderTarget.EquipmentItem> equipment() {
        EnumMap<RenderTarget.EquipmentSlot, RenderTarget.EquipmentItem> equipment =
            new EnumMap<>(RenderTarget.EquipmentSlot.class);
        for (RenderTarget.EquipmentSlot slot : RenderTarget.EquipmentSlot.values()) {
            if (slot != RenderTarget.EquipmentSlot.NONE) {
                equipment.put(slot, RenderTarget.EquipmentItem.empty());
            }
        }
        return equipment;
    }
}
