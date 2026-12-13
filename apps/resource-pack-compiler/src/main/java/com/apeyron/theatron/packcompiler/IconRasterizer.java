package com.apeyron.theatron.packcompiler;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import java.awt.image.BufferedImage;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/**
 * Bedrock inventory icons, which are always 2D: a 2D model's layers composited, a cuboid model drawn through its `gui`
 * display transform in software (orthographic, flat per-face shade, nearest texel, alpha cut-out), as the Java GUI shows it.
 */
final class IconRasterizer {
    static final int SIZE = 64;
    /**
     * The largest an icon reads of a texture, which is subsampled to fit. Every layer of a model is decoded at once, and
     * 32 layers at 4096 px would take 2 GB: the compiler stops on an exhausted heap, Java pack included.
     */
    static final Png.Size MAX_SOURCE = new Png.Size(256, 256);
    private static final int ALPHA_CUTOFF = 26;
    private static final double EDGE = -1e-9;

    private IconRasterizer() {}

    /**
     * The layers in order at the largest layer's size, at most {@link #MAX_SOURCE}; a lone layer is its own icon.
     * Falls back to the first layer.
     * With no `layer0` Java's `item/generated` draws nothing, and so does the icon: it is transparent.
     */
    static byte[] flat(CompiledItem.Model model) {
        List<byte[]> layers = new ArrayList<>();
        JsonObject textures = model.json().has("textures") ? model.json().getAsJsonObject("textures") : new JsonObject();
        for (int index = 0; textures.has("layer" + index); index++) {
            CompiledItem.Layer layer = model.layer(textures.get("layer" + index).getAsString());
            if (layer != null) layers.add(layer.png());
        }
        if (layers.size() == 1) return layers.get(0);
        try {
            List<BufferedImage> images = new ArrayList<>();
            for (byte[] layer : layers) images.add(Png.decodeWithin(layer, MAX_SOURCE));
            int width = images.stream().mapToInt(BufferedImage::getWidth).max().orElse(SIZE);
            int height = images.stream().mapToInt(BufferedImage::getHeight).max().orElse(SIZE);
            int[] pixels = new int[width * height];
            for (BufferedImage image : images) {
                for (int y = 0; y < height; y++) {
                    for (int x = 0; x < width; x++) {
                        int source = image.getRGB(x * image.getWidth() / width, y * image.getHeight() / height);
                        pixels[y * width + x] = over(source, pixels[y * width + x]);
                    }
                }
            }
            return Png.encode(width, height, pixels);
        } catch (IOException | RuntimeException unreadable) {
            return layers.get(0);
        }
    }

    /** The cuboid model as the Java inventory shows it; its first texture when it cannot be drawn. */
    static byte[] cuboid(CompiledItem.Model model) {
        try {
            return Png.encode(SIZE, SIZE, render(model));
        } catch (IOException | RuntimeException undrawable) {
            return model.layers().get(0).png();
        }
    }

    private static int[] render(CompiledItem.Model model) throws IOException {
        List<BufferedImage> textures = new ArrayList<>();
        for (CompiledItem.Layer layer : model.layers()) textures.add(Png.decodeWithin(layer.png(), MAX_SOURCE));
        DisplayTransform gui = DisplayTransform.of(model.json(), "gui");
        int[] pixels = new int[SIZE * SIZE];
        double[] depth = new double[SIZE * SIZE];
        Arrays.fill(depth, Double.NEGATIVE_INFINITY);
        for (JsonElement entry : model.json().getAsJsonArray("elements")) {
            JsonObject element = entry.getAsJsonObject();
            double[] from = Json.vector(element, "from", 0), to = Json.vector(element, "to", 0);
            boolean shaded = !element.has("shade") || element.get("shade").getAsBoolean();
            for (var faceEntry : element.getAsJsonObject("faces").entrySet()) {
                CuboidFace direction = CuboidFace.of(faceEntry.getKey());
                JsonObject face = faceEntry.getValue().getAsJsonObject();
                BufferedImage texture = textures.get(Integer.parseInt(face.get("texture").getAsString().substring("#layer".length())));
                double[] uv = face.has("uv") ? Json.vector(face, "uv", 0) : direction.defaultUv(from, to);
                int turns = face.has("rotation") ? face.get("rotation").getAsInt() / 90 : 0;
                double[][] corners = direction.corners(from, to);
                for (int index = 0; index < corners.length; index++) {
                    corners[index] = view(rotateElement(corners[index], element), gui);
                }
                // Java draws faces one-sided: corners seen from outside run clockwise, so counter-clockwise faces away.
                if (edge(corners[0][0], corners[0][1], corners[1][0], corners[1][1], corners[2][0], corners[2][1]) >= 0) continue;
                Surface surface = new Surface(texture, uv, turns, shaded ? direction.shade() : 1.0);
                triangle(corners[0], corners[1], corners[2], new double[] {0, 0}, new double[] {1, 0}, new double[] {1, 1}, surface, pixels, depth);
                triangle(corners[0], corners[2], corners[3], new double[] {0, 0}, new double[] {1, 1}, new double[] {0, 1}, surface, pixels, depth);
            }
        }
        return pixels;
    }

    private record Surface(BufferedImage texture, double[] uv, int turns, double shade) {
        int sample(double s, double t) {
            double a = s, b = t;
            for (int turn = 0; turn < Math.floorMod(turns, 4); turn++) {
                double previous = a;
                a = b;
                b = 1 - previous;
            }
            double u = uv[0] + a * (uv[2] - uv[0]), v = uv[1] + b * (uv[3] - uv[1]);
            int x = Math.clamp((long) Math.floor(u / 16 * texture.getWidth()), 0, texture.getWidth() - 1);
            int y = Math.clamp((long) Math.floor(v / 16 * texture.getHeight()), 0, texture.getHeight() - 1);
            return texture.getRGB(x, y);
        }
    }

    private static void triangle(double[] a, double[] b, double[] c, double[] ta, double[] tb, double[] tc,
                                 Surface surface, int[] pixels, double[] depth) {
        double ax = (0.5 + a[0]) * SIZE, ay = (0.5 - a[1]) * SIZE;
        double bx = (0.5 + b[0]) * SIZE, by = (0.5 - b[1]) * SIZE;
        double cx = (0.5 + c[0]) * SIZE, cy = (0.5 - c[1]) * SIZE;
        double area = edge(ax, ay, bx, by, cx, cy);
        if (area == 0) return;
        int minX = Math.max(0, (int) Math.floor(Math.min(ax, Math.min(bx, cx))));
        int maxX = Math.min(SIZE - 1, (int) Math.ceil(Math.max(ax, Math.max(bx, cx))));
        int minY = Math.max(0, (int) Math.floor(Math.min(ay, Math.min(by, cy))));
        int maxY = Math.min(SIZE - 1, (int) Math.ceil(Math.max(ay, Math.max(by, cy))));
        for (int y = minY; y <= maxY; y++) {
            for (int x = minX; x <= maxX; x++) {
                double px = x + 0.5, py = y + 0.5;
                double wa = edge(bx, by, cx, cy, px, py) / area, wb = edge(cx, cy, ax, ay, px, py) / area, wc = 1 - wa - wb;
                if (wa < EDGE || wb < EDGE || wc < EDGE) continue;
                int index = y * SIZE + x;
                double z = wa * a[2] + wb * b[2] + wc * c[2];
                if (z <= depth[index]) continue;
                int texel = surface.sample(wa * ta[0] + wb * tb[0] + wc * tc[0], wa * ta[1] + wb * tb[1] + wc * tc[1]);
                if ((texel >>> 24) < ALPHA_CUTOFF) continue;
                pixels[index] = shade(texel, surface.shade());
                depth[index] = z;
            }
        }
    }

    /** Twice the signed area of the triangle; negative when clockwise in a y-up frame, positive in a y-down one. */
    private static double edge(double x0, double y0, double x1, double y1, double x2, double y2) {
        return (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
    }

    private static double[] rotateElement(double[] point, JsonObject element) {
        if (!element.has("rotation")) return point;
        JsonObject rotation = element.getAsJsonObject("rotation");
        double[] origin = Json.vector(rotation, "origin", 0);
        double angle = Math.toRadians(rotation.get("angle").getAsDouble());
        double[] relative = {point[0] - origin[0], point[1] - origin[1], point[2] - origin[2]};
        double[] turned = rotate(relative, rotation.get("axis").getAsString().charAt(0) - 'x', angle);
        return new double[] {turned[0] + origin[0], turned[1] + origin[1], turned[2] + origin[2]};
    }

    /** Model pixels to the slot's frame: centred, scaled, rotated Z then Y then X (JOML `rotationXYZ`), translated. */
    private static double[] view(double[] point, DisplayTransform gui) {
        double[] p = new double[3];
        for (int axis = 0; axis < 3; axis++) p[axis] = (point[axis] / 16 - 0.5) * gui.scale()[axis];
        p = rotate(p, 2, Math.toRadians(gui.rotation()[2]));
        p = rotate(p, 1, Math.toRadians(gui.rotation()[1]));
        p = rotate(p, 0, Math.toRadians(gui.rotation()[0]));
        for (int axis = 0; axis < 3; axis++) p[axis] += gui.translation()[axis] / 16;
        return p;
    }

    private static double[] rotate(double[] p, int axis, double angle) {
        double cos = Math.cos(angle), sin = Math.sin(angle);
        return switch (axis) {
            case 0 -> new double[] {p[0], p[1] * cos - p[2] * sin, p[1] * sin + p[2] * cos};
            case 1 -> new double[] {p[0] * cos + p[2] * sin, p[1], -p[0] * sin + p[2] * cos};
            default -> new double[] {p[0] * cos - p[1] * sin, p[0] * sin + p[1] * cos, p[2]};
        };
    }

    private static int shade(int argb, double factor) {
        int r = (int) Math.round(((argb >> 16) & 0xff) * factor);
        int g = (int) Math.round(((argb >> 8) & 0xff) * factor);
        int b = (int) Math.round((argb & 0xff) * factor);
        return (argb & 0xff000000) | (r << 16) | (g << 8) | b;
    }

    private static int over(int source, int destination) {
        int sourceAlpha = source >>> 24;
        if (sourceAlpha == 255 || destination >>> 24 == 0) return source;
        if (sourceAlpha == 0) return destination;
        int destinationWeight = (destination >>> 24) * (255 - sourceAlpha) / 255;
        int alpha = sourceAlpha + destinationWeight;
        int result = alpha << 24;
        for (int shift = 0; shift <= 16; shift += 8) {
            int channel = (((source >> shift) & 0xff) * sourceAlpha + ((destination >> shift) & 0xff) * destinationWeight) / alpha;
            result |= channel << shift;
        }
        return result;
    }
}
