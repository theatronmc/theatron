package com.apeyron.theatron.packcompiler;

import java.util.Locale;

/** A face of a Java model cuboid: its default UVs (vanilla `FaceBakery`), its corners and its flat shade. */
enum CuboidFace {
    DOWN(0.5), UP(1.0), NORTH(0.8), SOUTH(0.8), WEST(0.6), EAST(0.6);

    private final double shade;

    CuboidFace(double shade) {
        this.shade = shade;
    }

    static CuboidFace of(String name) {
        return valueOf(name.toUpperCase(Locale.ROOT));
    }

    double shade() {
        return shade;
    }

    boolean vertical() {
        return this == UP || this == DOWN;
    }

    /** The UVs `[u0, v0, u1, v1]` Java gives a face that declares none, from the element's position. */
    double[] defaultUv(double[] from, double[] to) {
        return switch (this) {
            case DOWN -> new double[] {from[0], 16 - to[2], to[0], 16 - from[2]};
            case UP -> new double[] {from[0], from[2], to[0], to[2]};
            case NORTH -> new double[] {16 - to[0], 16 - to[1], 16 - from[0], 16 - from[1]};
            case SOUTH -> new double[] {from[0], 16 - to[1], to[0], 16 - from[1]};
            case WEST -> new double[] {from[2], 16 - to[1], to[2], 16 - from[1]};
            case EAST -> new double[] {16 - to[2], 16 - to[1], 16 - from[2], 16 - from[1]};
        };
    }

    /** The corners as seen from outside the face: top-left, top-right, bottom-right, bottom-left (the UV corners' order). */
    double[][] corners(double[] from, double[] to) {
        double fx = from[0], fy = from[1], fz = from[2], tx = to[0], ty = to[1], tz = to[2];
        return switch (this) {
            case SOUTH -> new double[][] {{fx, ty, tz}, {tx, ty, tz}, {tx, fy, tz}, {fx, fy, tz}};
            case NORTH -> new double[][] {{tx, ty, fz}, {fx, ty, fz}, {fx, fy, fz}, {tx, fy, fz}};
            case EAST -> new double[][] {{tx, ty, tz}, {tx, ty, fz}, {tx, fy, fz}, {tx, fy, tz}};
            case WEST -> new double[][] {{fx, ty, fz}, {fx, ty, tz}, {fx, fy, tz}, {fx, fy, fz}};
            case UP -> new double[][] {{fx, ty, fz}, {tx, ty, fz}, {tx, ty, tz}, {fx, ty, tz}};
            case DOWN -> new double[][] {{fx, fy, tz}, {tx, fy, tz}, {tx, fy, fz}, {fx, fy, fz}};
        };
    }
}
