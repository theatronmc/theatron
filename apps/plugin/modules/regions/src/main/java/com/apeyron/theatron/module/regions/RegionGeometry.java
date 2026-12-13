package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.region.RuntimeRegion;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import java.math.BigInteger;
import java.util.ArrayList;
import java.util.List;

/** Authored polygon validation only; native containment remains provider-owned. */
final class RegionGeometry {
    private RegionGeometry() {}

    static void requireFullHeight(JsonObject shape, String label) throws InvalidRuntimeResourceException {
        for (String field : List.of("yMin", "yMax")) {
            JsonElement value = shape.get(field);
            if (value != null && !value.isJsonNull())
                throw invalidPolygon(label, "le Regioni devono usare l'intera altezza del mondo");
        }
    }

    private static Integer coordinate(JsonElement value) {
        if (value == null || !value.isJsonPrimitive() || !value.getAsJsonPrimitive().isNumber()) return null;
        try { return value.getAsBigDecimal().intValueExact(); }
        catch (RuntimeException invalid) { return null; }
    }

    static List<RuntimeRegion.Vertex> vertices(
        JsonObject shape,
        String label
    ) throws InvalidRuntimeResourceException {
        JsonElement raw = shape.get("vertices");
        if (raw == null || !raw.isJsonArray()) throw invalidPolygon(label, "manca la geometria polygon");
        JsonArray input = raw.getAsJsonArray();
        if (input.size() < 3 || input.size() > 64) throw invalidPolygon(label, "sono richiesti da 3 a 64 vertici");
        List<RuntimeRegion.Vertex> vertices = new ArrayList<>();
        for (JsonElement element : input) {
            if (!element.isJsonObject()) {
                throw invalidPolygon(label, "ogni vertice deve contenere X e Z");
            }
            JsonObject vertex = element.getAsJsonObject();
            Integer x = coordinate(vertex.get("x"));
            Integer z = coordinate(vertex.get("z"));
            if (x == null || z == null) {
                throw invalidPolygon(label, "ogni vertice deve contenere X e Z interi");
            }
            vertices.add(new RuntimeRegion.Vertex(x, z));
        }
        if (vertices.stream().distinct().count() != vertices.size()) {
            throw invalidPolygon(label, "i vertici devono essere distinti");
        }
        String issue = polygonIssue(vertices);
        if (issue != null) throw invalidPolygon(label, issue);
        return List.copyOf(vertices);
    }

    static InvalidRuntimeResourceException invalidPolygon(String label, String reason) {
        return new InvalidRuntimeResourceException(
            "La regione \"" + label + "\" non ha un poligono valido: " + reason + ".");
    }

    private static String polygonIssue(List<RuntimeRegion.Vertex> vertices) {
        BigInteger area = BigInteger.ZERO;
        for (int index = 0; index < vertices.size(); index++) {
            RuntimeRegion.Vertex current = vertices.get(index);
            RuntimeRegion.Vertex next = vertices.get((index + 1) % vertices.size());
            area = area.add(BigInteger.valueOf(current.x()).multiply(BigInteger.valueOf(next.z())))
                .subtract(BigInteger.valueOf(next.x()).multiply(BigInteger.valueOf(current.z())));
        }
        if (area.signum() == 0) return "il poligono deve racchiudere un'area";
        for (int index = 0; index < vertices.size(); index++) {
            RuntimeRegion.Vertex a = vertices.get(index);
            RuntimeRegion.Vertex b = vertices.get((index + 1) % vertices.size());
            RuntimeRegion.Vertex c = vertices.get((index + 2) % vertices.size());
            if (orientation(a, b, c) == 0 && (onSegment(a, b, c) || onSegment(b, c, a)))
                return "i lati consecutivi non possono sovrapporsi";
        }
        for (int first = 0; first < vertices.size(); first++) {
            int firstNext = (first + 1) % vertices.size();
            for (int second = first + 1; second < vertices.size(); second++) {
                int secondNext = (second + 1) % vertices.size();
                if (firstNext == second || secondNext == first) continue;
                if (intersects(vertices.get(first), vertices.get(firstNext),
                    vertices.get(second), vertices.get(secondNext))) return "i lati non possono intersecarsi";
            }
        }
        return null;
    }

    private static boolean intersects(RuntimeRegion.Vertex a, RuntimeRegion.Vertex b,
                                      RuntimeRegion.Vertex c, RuntimeRegion.Vertex d) {
        int abC = orientation(a, b, c), abD = orientation(a, b, d);
        int cdA = orientation(c, d, a), cdB = orientation(c, d, b);
        if (abC == 0 && onSegment(a, b, c)) return true;
        if (abD == 0 && onSegment(a, b, d)) return true;
        if (cdA == 0 && onSegment(c, d, a)) return true;
        if (cdB == 0 && onSegment(c, d, b)) return true;
        return abC * abD < 0 && cdA * cdB < 0;
    }

    private static int orientation(RuntimeRegion.Vertex a, RuntimeRegion.Vertex b, RuntimeRegion.Vertex c) {
        return BigInteger.valueOf((long) b.x() - a.x()).multiply(BigInteger.valueOf((long) c.z() - a.z()))
            .subtract(BigInteger.valueOf((long) b.z() - a.z()).multiply(BigInteger.valueOf((long) c.x() - a.x()))).signum();
    }

    private static boolean onSegment(RuntimeRegion.Vertex a, RuntimeRegion.Vertex b, RuntimeRegion.Vertex point) {
        return point.x() >= Math.min(a.x(), b.x()) && point.x() <= Math.max(a.x(), b.x())
            && point.z() >= Math.min(a.z(), b.z()) && point.z() <= Math.max(a.z(), b.z());
    }

}
