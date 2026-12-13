package com.apeyron.theatron.module.regions;

import com.sk89q.worldedit.math.BlockVector2;
import com.sk89q.worldedit.math.BlockVector3;
import com.sk89q.worldguard.protection.flags.Flags;
import com.sk89q.worldguard.protection.flags.StateFlag;
import com.sk89q.worldguard.protection.flags.registry.SimpleFlagRegistry;
import com.sk89q.worldguard.protection.managers.RegionManager;
import com.sk89q.worldguard.protection.managers.index.ChunkHashTable;
import com.sk89q.worldguard.protection.managers.index.PriorityRTreeIndex;
import com.sk89q.worldguard.protection.managers.storage.MemoryRegionDatabase;
import com.sk89q.worldguard.protection.regions.GlobalProtectedRegion;
import com.sk89q.worldguard.protection.regions.ProtectedPolygonalRegion;
import java.util.List;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class WorldGuardSpatialQueryTest {
    private RegionManager manager(BlockVector2 cachedChunk) throws Exception {
        var index = new ChunkHashTable(new PriorityRTreeIndex(), "world");
        var manager = new RegionManager(new MemoryRegionDatabase(), ignored -> index, new SimpleFlagRegistry());
        manager.loadChunk(cachedChunk);
        assertTrue(index.awaitCompletion(3, TimeUnit.SECONDS));
        return manager;
    }
    private ProtectedPolygonalRegion polygon(String id, int left, int right) {
        return new ProtectedPolygonalRegion(id, List.of(BlockVector2.at(left, 1), BlockVector2.at(right, 1),
            BlockVector2.at(right, 3), BlockVector2.at(left, 3)), -64, 319);
    }
    @Test void includesChunkBoundaryAfterPublicationAndExcludesAdjacentPoints() throws Exception {
        for (int boundary : new int[]{-16, 0, 16}) {
            var manager = manager(BlockVector2.at(Math.floorDiv(boundary, 16), 0));
            var region = polygon("edge", boundary - 1, boundary);
            region.setFlag(Flags.PASSTHROUGH, StateFlag.State.ALLOW);
            manager.addRegion(region);
            var point = BlockVector3.at(boundary, 65, 2);
            assertTrue(region.contains(point));
            assertTrue(WorldGuardSpatialQuery.at(manager, point).getRegions().contains(region));
            assertFalse(WorldGuardSpatialQuery.at(manager, BlockVector3.at(boundary + 1, 65, 2)).getRegions().contains(region));
            assertFalse(WorldGuardSpatialQuery.at(manager, BlockVector3.at(boundary, 320, 2)).getRegions().contains(region));
            manager.removeRegion("edge");
            assertFalse(WorldGuardSpatialQuery.at(manager, point).getRegions().contains(region));
        }
    }
    @Test void preservesNativeParentInheritanceAndGlobalPolicy() throws Exception {
        var manager = manager(BlockVector2.at(0, 0));
        var parent = polygon("parent", 100, 110);
        parent.setFlag(Flags.PVP, StateFlag.State.DENY);
        var child = polygon("child", -1, 0); child.setParent(parent);
        var global = new GlobalProtectedRegion("__global__"); global.setFlag(Flags.USE, StateFlag.State.DENY);
        manager.addRegion(parent); manager.addRegion(child); manager.addRegion(global);
        var result = WorldGuardSpatialQuery.at(manager, BlockVector3.at(0, 65, 2));
        assertTrue(result.getRegions().contains(child)); assertTrue(result.getRegions().contains(parent));
        assertEquals(StateFlag.State.DENY, result.queryState(null, Flags.PVP));
        assertEquals(StateFlag.State.DENY, result.queryState(null, Flags.USE));
    }
    @Test void queryNeighborhoodDoesNotOverflowAtInt32Limits() throws Exception {
        var manager = manager(BlockVector2.at(0, 0));
        var low = polygon("low", Integer.MIN_VALUE, Integer.MIN_VALUE + 1);
        var high = polygon("high", Integer.MAX_VALUE - 1, Integer.MAX_VALUE);
        manager.addRegion(low); manager.addRegion(high);
        assertTrue(WorldGuardSpatialQuery.at(manager, BlockVector3.at(Integer.MIN_VALUE, 65, 2)).getRegions().contains(low));
        assertTrue(WorldGuardSpatialQuery.at(manager, BlockVector3.at(Integer.MAX_VALUE, 65, 2)).getRegions().contains(high));
    }
}
