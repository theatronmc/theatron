package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.world.WorldBlockOperationsContract;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import org.bukkit.Material;
import org.bukkit.World;

/**
 * Which blocks an explosion reaches: vanilla's ray march, made deterministic. Rays leave the centre
 * towards every cell on the surface of a 16³ cube. Each starts with the explosion's power (vanilla
 * draws 0.7–1.3 times it) and loses 0.225 per 0.3-block step, plus (resistance + 0.3) × 0.3 in every
 * non-air block it enters; a block it enters with something left is reached. Fluids resist like any
 * block and are never selected; neither are air and the fixed unbreakable set. An unloaded chunk or
 * the world's edge ends a ray, so nothing here loads a chunk. A charged wither skull counts every
 * breakable block's resistance as at most 0.8, as the wither's does. Plain reads: no events.
 */
final class BlastSelection {
    private static final int GRID = 16;
    private static final double STEP = 0.3;
    private static final double DECAY = 0.22500001;

    /** A reached block, the material it had and its distance from the centre. */
    record Cell(int x, int y, int z, Material material, double distance) {}

    private BlastSelection() {}

    /** Reached blocks, nearest first, at most {@link WorldBlockOperationsContract#MAX_SELECTED}. */
    static List<Cell> cells(World world, double x, double y, double z, double power, boolean charged) {
        var reached = new HashMap<Long, Cell>();
        int bottom = world.getMinHeight(), top = world.getMaxHeight();
        for (int i = 0; i < GRID; i++) for (int j = 0; j < GRID; j++) for (int k = 0; k < GRID; k++) {
            if (i != 0 && i != GRID - 1 && j != 0 && j != GRID - 1 && k != 0 && k != GRID - 1) continue;
            double dx = i / 15.0 * 2 - 1, dy = j / 15.0 * 2 - 1, dz = k / 15.0 * 2 - 1;
            double length = Math.sqrt(dx * dx + dy * dy + dz * dz);
            dx = dx / length * STEP; dy = dy / length * STEP; dz = dz / length * STEP;
            double px = x, py = y, pz = z;
            for (double left = power; left > 0; left -= DECAY) {
                int bx = floor(px), by = floor(py), bz = floor(pz);
                if (by < bottom || by >= top || !world.isChunkLoaded(bx >> 4, bz >> 4)) break;
                Material material = world.getBlockAt(bx, by, bz).getType();
                if (!material.isAir()) left -= (resistance(material, charged) + 0.3) * 0.3;
                if (left > 0 && ProtectedBlockBreak.candidate(material) && !ProtectedBlockBreak.UNBREAKABLE.contains(material))
                    reached.computeIfAbsent(key(bx, by, bz), ignored -> new Cell(bx, by, bz, material,
                        Math.sqrt(square(bx + 0.5 - x) + square(by + 0.5 - y) + square(bz + 0.5 - z))));
                px += dx; py += dy; pz += dz;
            }
        }
        var cells = new ArrayList<>(reached.values());
        cells.sort(Comparator.comparingDouble(Cell::distance).thenComparingInt(Cell::y)
            .thenComparingInt(Cell::x).thenComparingInt(Cell::z));
        return List.copyOf(cells.subList(0, Math.min(cells.size(), WorldBlockOperationsContract.MAX_SELECTED)));
    }

    static double resistance(Material material, boolean charged) {
        double resistance = material.getBlastResistance();
        return charged && !ProtectedBlockBreak.UNBREAKABLE.contains(material) ? Math.min(0.8, resistance) : resistance;
    }

    private static long key(int x, int y, int z) {
        return ((long) x & 0x3FFFFFF) << 38 | ((long) z & 0x3FFFFFF) << 12 | (y & 0xFFF);
    }

    private static int floor(double value) { return (int) Math.floor(value); }
    private static double square(double value) { return value * value; }
}
