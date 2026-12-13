package com.apeyron.theatron.module.world;

import com.apeyron.theatron.module.world.AreaSelection.Axis;
import com.apeyron.theatron.module.world.AreaSelection.Cell;
import com.apeyron.theatron.module.world.AreaSelection.Plane;
import java.util.HashSet;
import java.util.List;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

/** The plane and shape rule is plain geometry, so it is proven without a server. */
final class AreaSelectionTest {
    private static Plane plane(double[] eye, double[] look, int x, int y, int z) {
        double length = Math.sqrt(look[0] * look[0] + look[1] * look[1] + look[2] * look[2]);
        return AreaSelection.plane(eye[0], eye[1], eye[2], look[0] / length, look[1] / length, look[2] / length, x, y, z);
    }

    @Test void theFaceTheLookRayEntersSetsThePlaneAndLayersGoAwayFromThePlayer() {
        assertEquals(new Plane(Axis.Y, -1), plane(new double[] {0.5, 67.62, 0.5}, new double[] {0, -1, 0}, 0, 64, 0), "looking down");
        assertEquals(new Plane(Axis.Y, 1), plane(new double[] {0.5, 62, 0.5}, new double[] {0, 1, 0}, 0, 64, 0), "looking up");
        assertEquals(new Plane(Axis.Z, 1), plane(new double[] {0.5, 64.5, 5.5}, new double[] {0, 0, 1}, 0, 64, 10), "facing south");
        assertEquals(new Plane(Axis.Z, -1), plane(new double[] {0.5, 64.5, 15.5}, new double[] {0, 0, -1}, 0, 64, 10), "facing north");
        assertEquals(new Plane(Axis.X, 1), plane(new double[] {-3.5, 64.5, 0.5}, new double[] {1, 0, 0}, 0, 64, 0), "facing east");
        assertEquals(new Plane(Axis.X, -1), plane(new double[] {4.5, 64.5, 0.5}, new double[] {-1, 0, 0}, 0, 64, 0), "facing west");
    }

    @Test void aShallowLookAtTheTopFaceIsTheTopFaceNotTheNearestAxis() {
        // From 3 blocks north, aimed at the far half of the top face: the eye-to-centre vector is mostly
        // horizontal, but the ray enters through the top, so the plane is horizontal.
        double[] eye = {0.5, 65.62, -3};
        double[] aim = {0.5, 65, 0.9};
        assertEquals(new Plane(Axis.Y, -1), plane(eye, new double[] {aim[0] - eye[0], aim[1] - eye[1], aim[2] - eye[2]}, 0, 64, 0));
        // Aimed at the near face instead, the same eye gets a vertical plane.
        assertEquals(new Plane(Axis.Z, 1), plane(eye, new double[] {0, 64.5 - 65.62, 3}, 0, 64, 0));
    }

    @Test void aMissedCubeFallsBackToTheDominantAxisTowardTheCentreWithTiesY_X_Z() {
        // The player turned away after the break: the ray never reaches the cube.
        assertEquals(new Plane(Axis.Z, 1), plane(new double[] {0.5, 64.5, 5.5}, new double[] {0, 0, -1}, 0, 64, 10));
        // |dx| == |dy|: Y wins.
        assertEquals(new Plane(Axis.Y, -1), plane(new double[] {-1.5, 66.5, 0.5}, new double[] {-1, 0, 0}, 0, 64, 0));
        // |dx| == |dz|: X wins over Z.
        assertEquals(new Plane(Axis.X, 1), plane(new double[] {-1.5, 64.5, -1.5}, new double[] {0, 1, 0}, 0, 64, 0));
        // An eye inside the cube enters no face; an eye at the exact centre digs down.
        assertEquals(new Plane(Axis.Y, -1), plane(new double[] {0.5, 64.5, 0.5}, new double[] {1, 0, 0}, 0, 64, 0));
        // A ray through an exact edge prefers Y as well.
        assertEquals(new Plane(Axis.Y, -1), plane(new double[] {-0.5, 65.5, 0.5}, new double[] {1, -1, 0}, 0, 64, 0));
    }

    @Test void cellsAreLayerByLayerRingByRingWithoutTheOriginAndWithinTheSelectionBound() {
        var flat = AreaSelection.cells(0, 64, 0, new Plane(Axis.Y, -1), 1, 1);
        assertEquals(List.of(new Cell(-1, 64, -1), new Cell(-1, 64, 0), new Cell(-1, 64, 1), new Cell(0, 64, -1),
            new Cell(0, 64, 1), new Cell(1, 64, -1), new Cell(1, 64, 0), new Cell(1, 64, 1)), flat);
        var deep = AreaSelection.cells(0, 64, 0, new Plane(Axis.Y, -1), 1, 3);
        assertEquals(26, deep.size());
        assertEquals(new Cell(0, 63, 0), deep.get(8), "the next layer starts at its centre");
        assertEquals(new Cell(0, 62, 0), deep.get(17));
        // The two in-plane axes follow X, Y, Z order for each normal.
        assertEquals(new Cell(5, 63, -1), AreaSelection.cells(5, 64, 0, new Plane(Axis.X, 1), 1, 1).getFirst());
        assertEquals(new Cell(-1, 63, 5), AreaSelection.cells(0, 64, 5, new Plane(Axis.Z, -1), 1, 1).getFirst());
        assertEquals(new Cell(7, 64, 4), AreaSelection.cells(7, 64, 5, new Plane(Axis.Z, -1), 1, 2).get(8), "layers go away along -Z");
        for (int radius = 0; radius <= 4; radius++)
            for (int layers = 1; layers <= 3; layers++) {
                if (radius == 0 && layers == 1) continue;
                int deepest = 3 - layers;
                var cells = AreaSelection.cells(3, 70, -2, new Plane(Axis.X, -1), radius, layers);
                assertEquals((2 * radius + 1) * (2 * radius + 1) * layers - 1, cells.size());
                assertEquals(cells.size(), new HashSet<>(cells).size(), "no cell twice");
                assertFalse(cells.contains(new Cell(3, 70, -2)), "never the origin");
                assertTrue(cells.stream().allMatch(cell -> cell.x() <= 3 && cell.x() > deepest), "layers go away along -X");
            }
        assertEquals(242, AreaSelection.cells(0, 64, 0, new Plane(Axis.Y, -1), 4, 3).size(), "the largest entry configuration");
    }
}
