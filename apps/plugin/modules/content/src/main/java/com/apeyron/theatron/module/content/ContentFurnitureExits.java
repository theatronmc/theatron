package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.world.BlockPosition;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.World;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumSet;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/**
 * Where Content puts a player down when they leave a seat or a bed of placed furniture: the one safe-exit rule seats and beds share.
 * Server thread; reads only, loads nothing and changes nothing.
 */
final class ContentFurnitureExits {
    /** Feet or head in any of these, or ground of these, is not a safe place to put a player down. */
    private static final Set<Material> HAZARDS = EnumSet.of(Material.LAVA, Material.WATER, Material.BUBBLE_COLUMN, Material.FIRE,
        Material.SOUL_FIRE, Material.MAGMA_BLOCK, Material.CAMPFIRE, Material.SOUL_CAMPFIRE, Material.CACTUS,
        Material.SWEET_BERRY_BUSH, Material.WITHER_ROSE, Material.POWDER_SNOW, Material.COBWEB, Material.POINTED_DRIPSTONE,
        Material.NETHER_PORTAL, Material.END_PORTAL, Material.END_GATEWAY);
    /** How far from the spot's cell an exit is looked for, horizontally; vertically one cell either way. */
    static final int EXIT_RADIUS = 2;

    private ContentFurnitureExits() {}

    /**
     * A validated safe cell near {@code spot}: feet and head free of solids and hazards and not a Content cell, solid ground that is
     * not one of the instance's own cells (they may be leaving), loaded, inside the border and the world's height. The cell one step
     * along {@code yaw} from the spot first, then the nearest to it; the player stands there looking along {@code yaw}. Null when none
     * is.
     */
    static Location near(ContentFurnitureRuntime furniture, ContentFurnitureInstance record, Location spot, float yaw) {
        World world = spot.getWorld();
        if (world == null) return null;
        double radians = Math.toRadians(yaw);
        double frontX = spot.getX() - Math.sin(radians);
        double frontZ = spot.getZ() + Math.cos(radians);
        int baseX = spot.getBlockX();
        int baseY = spot.getBlockY();
        int baseZ = spot.getBlockZ();
        List<int[]> candidates = new ArrayList<>();
        for (int dy : new int[] {0, 1, -1}) {
            for (int dx = -EXIT_RADIUS; dx <= EXIT_RADIUS; dx++) {
                for (int dz = -EXIT_RADIUS; dz <= EXIT_RADIUS; dz++) candidates.add(new int[] {baseX + dx, baseY + dy, baseZ + dz});
            }
        }
        candidates.sort(Comparator.<int[]>comparingDouble(cell -> square(cell[0] + 0.5 - frontX) + square(cell[1] - baseY)
            + square(cell[2] + 0.5 - frontZ)).thenComparingInt(cell -> Math.abs(cell[1] - baseY)).thenComparingInt(cell -> cell[0])
            .thenComparingInt(cell -> cell[2]));
        Set<BlockPosition> own = new HashSet<>(record.cells());
        for (int[] cell : candidates) {
            if (safe(furniture, world, cell[0], cell[1], cell[2], own))
                return new Location(world, cell[0] + 0.5, cell[1], cell[2] + 0.5, yaw, 0f);
        }
        return null;
    }

    private static boolean safe(ContentFurnitureRuntime furniture, World world, int x, int y, int z, Set<BlockPosition> own) {
        if (y - 1 < world.getMinHeight() || y + 1 >= world.getMaxHeight() || !world.isChunkLoaded(x >> 4, z >> 4)) return false;
        if (!world.getWorldBorder().isInside(new Location(world, x + 0.5, y, z + 0.5))) return false;
        UUID worldId = world.getUID();
        BlockPosition feet = new BlockPosition(worldId, x, y, z);
        BlockPosition head = new BlockPosition(worldId, x, y + 1, z);
        BlockPosition ground = new BlockPosition(worldId, x, y - 1, z);
        if (furniture.contentCell(feet) || furniture.contentCell(head) || own.contains(ground)) return false;
        Material below = world.getBlockAt(x, y - 1, z).getType();
        return passable(world.getBlockAt(x, y, z).getType()) && passable(world.getBlockAt(x, y + 1, z).getType())
            && below.isSolid() && !HAZARDS.contains(below);
    }

    private static boolean passable(Material type) { return !type.isSolid() && !HAZARDS.contains(type); }

    private static double square(double value) { return value * value; }
}
