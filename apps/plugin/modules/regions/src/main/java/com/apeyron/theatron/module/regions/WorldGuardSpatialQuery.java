package com.apeyron.theatron.module.regions;

import com.sk89q.worldedit.math.BlockVector3;
import com.sk89q.worldguard.protection.ApplicableRegionSet;
import com.sk89q.worldguard.protection.RegionResultSet;
import com.sk89q.worldguard.protection.managers.RegionManager;
import com.sk89q.worldguard.protection.regions.ProtectedCuboidRegion;
import com.sk89q.worldguard.protection.regions.ProtectedRegion;
import com.sk89q.worldguard.protection.regions.RegionQuery.QueryOption;
import java.util.LinkedHashSet;

/** Native spatial index candidates, followed by exact native geometry; no geometry copy. */
final class WorldGuardSpatialQuery {
    private WorldGuardSpatialQuery() {}
    static ApplicableRegionSet at(RegionManager manager, BlockVector3 point) {
        // A cached WorldGuard chunk can omit polygons that only touch its boundary.
        // A non-degenerate neighborhood uses the native region-intersection index instead.
        var minimum = BlockVector3.at(lower(point.x()), lower(point.y()), lower(point.z()));
        var maximum = BlockVector3.at(upper(point.x()), upper(point.y()), upper(point.z()));
        var neighborhood = new ProtectedCuboidRegion("theatron__spatial_query", minimum, maximum);
        var exact = new LinkedHashSet<ProtectedRegion>();
        var collector = QueryOption.COMPUTE_PARENTS.createIndexConsumer(exact);
        for (var candidate : manager.getApplicableRegions(neighborhood, QueryOption.NONE).getRegions())
            if (candidate.contains(point)) collector.apply(candidate);
        return new RegionResultSet(QueryOption.COMPUTE_PARENTS.constructResult(exact),
            manager.getRegion(ProtectedRegion.GLOBAL_REGION));
    }
    private static int lower(int coordinate) { return coordinate == Integer.MIN_VALUE ? coordinate : coordinate - 1; }
    private static int upper(int coordinate) { return coordinate == Integer.MAX_VALUE ? coordinate : coordinate + 1; }
}
