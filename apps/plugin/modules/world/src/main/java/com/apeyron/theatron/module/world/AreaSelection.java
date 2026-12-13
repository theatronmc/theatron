package com.apeyron.theatron.module.world;

import java.util.ArrayList;
import java.util.List;

/**
 * The deterministic shape of an area break. An Item BREAK observation carries no block face, so the
 * plane comes from geometry at admission: the face of the origin block's unit cube that the player's
 * look ray enters. When that ray misses the cube (the player turned before the job was admitted) the
 * dominant axis of the vector from the eye to the block centre decides. Ties prefer Y, then X, then
 * Z. Layers go away from the player. The reference instead reads the player's last two target
 * blocks while the break is still being handled.
 */
final class AreaSelection {
    enum Axis { X, Y, Z }
    /** The plane's normal axis, and the direction along it (+1 or -1) that deeper layers take. */
    record Plane(Axis normal, int away) {}
    record Cell(int x, int y, int z) {}

    private static final Axis[] PREFERENCE = {Axis.Y, Axis.X, Axis.Z};

    private AreaSelection() {}

    static Plane plane(double eyeX, double eyeY, double eyeZ, double lookX, double lookY, double lookZ,
                       int originX, int originY, int originZ) {
        double[] eye = {eyeX, eyeY, eyeZ}, look = {lookX, lookY, lookZ};
        int[] origin = {originX, originY, originZ};
        double near = Double.NEGATIVE_INFINITY, far = Double.POSITIVE_INFINITY;
        Axis entered = null;
        boolean misses = false;
        for (Axis axis : PREFERENCE) {
            int index = axis.ordinal();
            if (look[index] == 0) {
                if (eye[index] < origin[index] || eye[index] > origin[index] + 1) misses = true;
                continue;
            }
            double first = (origin[index] - eye[index]) / look[index];
            double second = (origin[index] + 1 - eye[index]) / look[index];
            // Strictly later entry only: on an edge the preferred axis keeps the face.
            if (Math.min(first, second) > near) { near = Math.min(first, second); entered = axis; }
            far = Math.min(far, Math.max(first, second));
        }
        // An eye inside the cube (near < 0) enters no face.
        if (!misses && entered != null && near >= 0 && near <= far)
            return new Plane(entered, look[entered.ordinal()] > 0 ? 1 : -1);
        double[] centre = {originX + 0.5 - eyeX, originY + 0.5 - eyeY, originZ + 0.5 - eyeZ};
        Axis dominant = Axis.Y;
        for (Axis axis : PREFERENCE)
            if (Math.abs(centre[axis.ordinal()]) > Math.abs(centre[dominant.ordinal()])) dominant = axis;
        // An eye exactly at the centre looks nowhere in particular: dig down.
        return new Plane(dominant, centre[dominant.ordinal()] > 0 ? 1 : -1);
    }

    /**
     * Every cell of a square of side {@code 2 × radius + 1} in the plane through the origin, repeated
     * {@code layers} deep, without the origin itself. Layer by layer, each ring outward from the
     * centre, then by the plane's two other axes in X, Y, Z order.
     */
    static List<Cell> cells(int originX, int originY, int originZ, Plane plane, int radius, int layers) {
        var cells = new ArrayList<Cell>();
        for (int layer = 0; layer < layers; layer++) {
            int depth = layer * plane.away();
            for (int ring = 0; ring <= radius; ring++)
                for (int a = -ring; a <= ring; a++)
                    for (int b = -ring; b <= ring; b++) {
                        if (Math.max(Math.abs(a), Math.abs(b)) != ring || layer == 0 && ring == 0) continue;
                        cells.add(switch (plane.normal()) {
                            case X -> new Cell(originX + depth, originY + a, originZ + b);
                            case Y -> new Cell(originX + a, originY + depth, originZ + b);
                            case Z -> new Cell(originX + a, originY + b, originZ + depth);
                        });
                    }
        }
        return cells;
    }
}
