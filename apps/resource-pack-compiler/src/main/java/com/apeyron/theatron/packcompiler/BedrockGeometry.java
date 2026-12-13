package com.apeyron.theatron.packcompiler;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;
import java.io.IOException;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;

/**
 * A cuboid look held in 3D on Bedrock: Java cuboids as Bedrock geometry, every texture stitched onto one atlas (Bedrock
 * binds one texture per render controller), the hold animations from the Java `display` transforms, and the attachable
 * that binds them to the Bedrock identifier.
 *
 * <p>A Java display transform is translate, rotate X·Y·Z (JOML `rotationXYZ`), scale, about the model's centre (8, 8, 8)
 * (`ItemTransform.apply`). Bedrock's Euler order is not Java's, so the geometry nests one bone per axis under the binding
 * bone, every pivot on that centre, and each animation turns one axis per bone: exact for any rotation. The binding
 * bone's pose per hold places Java's hold frame on Bedrock's hand. Signs follow Blockbench's Bedrock codec: Bedrock's X
 * axis runs the other way, so X offsets and X and Y turns flip.
 */
final class BedrockGeometry {
    static final int MAX_ATLAS_SIDE = 4096;
    static final String UNREADABLE_TEXTURE = "A texture of its model isn't a readable PNG.";
    private static final String BONE = "theatron_item";
    private static final String BONE_X = BONE + "_x", BONE_Y = BONE + "_y", BONE_Z = BONE + "_z";
    /** Java's (8, 0, 8), where Bedrock's origin sits. */
    private static final double[] BEDROCK_ORIGIN = {8, 0, 8};
    /** Java's model centre (8, 8, 8), where Java turns and scales a display transform, in Bedrock's coordinates. */
    private static final double[] MODEL_CENTRE = {0, 8, 0};
    private static final double[] ZERO = {0, 0, 0}, ONE = {1, 1, 1};
    /**
     * Mojang's own first-person trident on both editions: Bedrock's `animation.trident.wield_first_person` (pole at
     * (-7, -3, -2), turned (152, -9, 25)) over Java's `item/trident_in_hand` hold ((0, -90, 25), (-3, 17, 1), drawn at
     * scale (1, -1, -1)), with the Java hold chain taken off. The same derivation gives the third-person base below
     * within 1.5 px.
     */
    private static final Pose FIRST_PERSON_BASE = new Pose(new double[] {-3.1593, 20.6037, -3.1075},
        new double[] {83.6427, 60.7009, -48.6056}, ONE);
    /** java2bedrock.sh's calibration, confirmed on the Windows client. */
    private static final Pose THIRD_PERSON_BASE = new Pose(new double[] {0, 13, -3}, new double[] {90, 0, 0}, ONE);
    /** Java draws a worn item at 0.625 of its size (`CustomHeadLayer`). */
    private static final Pose HEAD_BASE = new Pose(new double[] {0, 19.9, 0}, ZERO, new double[] {0.625, 0.625, 0.625});

    private BedrockGeometry() {}

    /** Adds the geometry, atlas, animations and attachable of the look `name`, whose Bedrock identifier is `identifier`. */
    static void write(String identifier, String name, CompiledItem.Model model, Map<String, byte[]> files) {
        String geometry = "geometry." + BedrockItem.NAMESPACE + "." + name;
        String animation = "animation." + BedrockItem.NAMESPACE + "." + name;
        String atlasPath = "textures/" + BedrockItem.NAMESPACE + "/" + name + "_atlas";
        Atlas atlas = Atlas.stitch(model);
        files.put(atlasPath + ".png", atlas.png());
        files.put("models/entity/" + BedrockItem.NAMESPACE + "/" + name + ".geo.json", Json.bytes(geometry(geometry, model, atlas)));
        files.put("animations/" + BedrockItem.NAMESPACE + "/" + name + ".animation.json", Json.bytes(animations(animation, model)));
        files.put("attachables/" + BedrockItem.NAMESPACE + "/" + name + ".json",
            Json.bytes(attachable(identifier, geometry, animation, atlasPath)));
    }

    private static JsonObject geometry(String identifier, CompiledItem.Model model, Atlas atlas) {
        JsonArray cubes = new JsonArray();
        for (JsonElement entry : model.json().getAsJsonArray("elements")) {
            JsonObject element = entry.getAsJsonObject();
            double[] from = Json.vector(element, "from", 0), to = Json.vector(element, "to", 0);
            double[] corner = new double[3], size = new double[3];
            for (int axis = 0; axis < 3; axis++) {
                // Bedrock's origin is the cube's smallest corner, and its X runs the other way: Java's largest X.
                corner[axis] = axis == 0 ? Math.max(from[axis], to[axis]) : Math.min(from[axis], to[axis]);
                size[axis] = Math.abs(to[axis] - from[axis]);
            }
            JsonObject cube = new JsonObject();
            cube.add("origin", numbers(point(corner)));
            cube.add("size", numbers(size));
            if (element.has("rotation")) {
                JsonObject rotation = element.getAsJsonObject("rotation");
                double[] angles = new double[3];
                angles["xyz".indexOf(rotation.get("axis").getAsString())] = rotation.get("angle").getAsDouble();
                cube.add("pivot", numbers(point(Json.vector(rotation, "origin", 0))));
                cube.add("rotation", numbers(turn(angles)));
            }
            JsonObject faces = new JsonObject();
            for (var faceEntry : element.getAsJsonObject("faces").entrySet()) {
                faces.add(faceEntry.getKey(), face(CuboidFace.of(faceEntry.getKey()), faceEntry.getValue().getAsJsonObject(), from, to, atlas));
            }
            cube.add("uv", faces);
            cubes.add(cube);
        }
        JsonArray bones = new JsonArray();
        JsonObject root = bone(BONE, null);
        root.addProperty("binding", "context.item_slot == 'head' ? 'head' : q.item_slot_to_bone_name(context.item_slot)");
        bones.add(root);
        bones.add(bone(BONE_X, BONE));
        bones.add(bone(BONE_Y, BONE_X));
        JsonObject turned = bone(BONE_Z, BONE_Y);
        turned.add("cubes", cubes);
        bones.add(turned);
        JsonObject description = new JsonObject();
        description.addProperty("identifier", identifier);
        description.addProperty("texture_width", atlas.width());
        description.addProperty("texture_height", atlas.height());
        description.addProperty("visible_bounds_width", 4);
        description.addProperty("visible_bounds_height", 4);
        description.add("visible_bounds_offset", numbers(0, 0.75, 0));
        JsonObject definition = new JsonObject();
        definition.add("description", description);
        definition.add("bones", bones);
        JsonArray definitions = new JsonArray();
        definitions.add(definition);
        JsonObject file = new JsonObject();
        file.addProperty("format_version", "1.21.0");
        file.add("minecraft:geometry", definitions);
        return file;
    }

    private static JsonObject bone(String name, String parent) {
        JsonObject bone = new JsonObject();
        bone.addProperty("name", name);
        if (parent != null) bone.addProperty("parent", parent);
        bone.add("pivot", numbers(MODEL_CENTRE));
        return bone;
    }

    /** Java UVs span 0–16 of a texture; on the atlas they span that texture's sprite. Up and down faces are flipped. */
    private static JsonObject face(CuboidFace direction, JsonObject face, double[] from, double[] to, Atlas atlas) {
        double[] uv = face.has("uv") ? Json.vector(face, "uv", 0) : direction.defaultUv(from, to);
        Sprite sprite = atlas.sprites().get(layer(face));
        double scaleU = sprite.width() / 16.0, scaleV = sprite.height() / 16.0;
        double u = direction.vertical() ? uv[2] : uv[0], v = direction.vertical() ? uv[3] : uv[1];
        double width = direction.vertical() ? uv[0] - uv[2] : uv[2] - uv[0];
        double height = direction.vertical() ? uv[1] - uv[3] : uv[3] - uv[1];
        JsonObject result = new JsonObject();
        result.add("uv", numbers(sprite.x() + u * scaleU, sprite.y() + v * scaleV));
        result.add("uv_size", numbers(width * scaleU, height * scaleV));
        if (face.has("rotation") && face.get("rotation").getAsInt() != 0) result.add("uv_rotation", face.get("rotation"));
        return result;
    }

    private static JsonObject animations(String identifier, CompiledItem.Model model) {
        JsonObject animations = new JsonObject();
        for (Hold hold : Hold.values()) {
            List<Pose> chain = Pose.chain(hold.transform(model.json()));
            JsonObject bones = new JsonObject();
            bones.add(BONE, hold.pose(hold.base));
            bones.add(BONE_X, hold.pose(chain.get(0)));
            bones.add(BONE_Y, hold.pose(chain.get(1)));
            bones.add(BONE_Z, hold.pose(chain.get(2)));
            JsonObject animation = new JsonObject();
            animation.addProperty("loop", true);
            animation.add("bones", bones);
            animations.add(identifier + "." + hold.id(), animation);
        }
        JsonObject root = new JsonObject();
        root.addProperty("format_version", "1.8.0");
        root.add("animations", animations);
        return root;
    }

    private static JsonObject attachable(String identifier, String geometry, String animation, String atlas) {
        JsonObject materials = new JsonObject();
        materials.addProperty("default", "entity_alphatest");
        materials.addProperty("enchanted", "entity_alphatest_glint");
        JsonObject textures = new JsonObject();
        textures.addProperty("default", atlas);
        textures.addProperty("enchanted", "textures/misc/enchanted_item_glint");
        JsonObject geometries = new JsonObject();
        geometries.addProperty("default", geometry);
        JsonObject animations = new JsonObject();
        JsonArray animate = new JsonArray();
        for (Hold hold : Hold.values()) {
            animations.addProperty(hold.id(), animation + "." + hold.id());
            animate.add(condition(hold.id(), hold.when()));
        }
        JsonObject scripts = new JsonObject();
        scripts.add("animate", animate);
        JsonArray renderControllers = new JsonArray();
        renderControllers.add("controller.render.item_default");
        JsonObject description = new JsonObject();
        description.addProperty("identifier", identifier);
        description.add("materials", materials);
        description.add("textures", textures);
        description.add("geometry", geometries);
        description.add("animations", animations);
        description.add("scripts", scripts);
        description.add("render_controllers", renderControllers);
        JsonObject body = new JsonObject();
        body.add("description", description);
        JsonObject root = new JsonObject();
        root.addProperty("format_version", "1.21.0");
        root.add("minecraft:attachable", body);
        return root;
    }

    private static JsonObject condition(String animation, String when) {
        JsonObject entry = new JsonObject();
        entry.addProperty(animation, when);
        return entry;
    }

    /** A Java offset in Bedrock's axes. */
    private static double[] offset(double[] java) {
        return new double[] {-java[0], java[1], java[2]};
    }

    /** A Java point in Bedrock's coordinates. */
    private static double[] point(double[] java) {
        return offset(new double[] {java[0] - BEDROCK_ORIGIN[0], java[1] - BEDROCK_ORIGIN[1], java[2] - BEDROCK_ORIGIN[2]});
    }

    /** A Java turn in Bedrock's signs. */
    private static double[] turn(double[] java) {
        return new double[] {-java[0], -java[1], java[2]};
    }

    /** Where Bedrock shows a held item, and the Java display transform that places it there. */
    private enum Hold {
        FIRST_PERSON_MAIN_HAND(true, "main_hand", "firstperson_righthand", "firstperson_righthand", FIRST_PERSON_BASE),
        FIRST_PERSON_OFF_HAND(true, "off_hand", "firstperson_lefthand", "firstperson_righthand", FIRST_PERSON_BASE),
        THIRD_PERSON_MAIN_HAND(false, "main_hand", "thirdperson_righthand", "thirdperson_righthand", THIRD_PERSON_BASE),
        THIRD_PERSON_OFF_HAND(false, "off_hand", "thirdperson_lefthand", "thirdperson_righthand", THIRD_PERSON_BASE),
        HEAD(false, "head", "head", "head", HEAD_BASE);

        private final boolean firstPerson;
        private final String slot;
        private final String display;
        private final String fallback;
        private final Pose base;

        /** `fallback` is the context Java reads when the model does not declare `display`: the right hand's, for a left hand. */
        Hold(boolean firstPerson, String slot, String display, String fallback, Pose base) {
            this.firstPerson = firstPerson;
            this.slot = slot;
            this.display = display;
            this.fallback = fallback;
            this.base = base;
        }

        String id() {
            return name().toLowerCase(Locale.ROOT);
        }

        String when() {
            return "context.is_first_person == " + (firstPerson ? "1.0" : "0.0") + " && context.item_slot == '" + slot + "'";
        }

        DisplayTransform transform(JsonObject model) {
            return DisplayTransform.of(model, DisplayTransform.declared(model, display) ? display : fallback);
        }

        /** An off hand is the main hand seen in a mirror: both games' rigs are symmetric. */
        JsonObject pose(Pose pose) {
            return (slot.equals("off_hand") ? pose.mirrored() : pose).json();
        }
    }

    /** A bone's pose in an animation: Bedrock position in pixels, rotation in degrees, scale. */
    private record Pose(double[] position, double[] rotation, double[] scale) {
        /**
         * The model's X, Y and Z bones for a Java transform: its translation and X turn, its Y turn, its Z turn and then
         * its scale, as Java scales last.
         */
        static List<Pose> chain(DisplayTransform java) {
            double[] turned = turn(java.rotation());
            return List.of(
                new Pose(offset(java.translation()), new double[] {turned[0], 0, 0}, ONE),
                new Pose(ZERO, new double[] {0, turned[1], 0}, ONE),
                new Pose(ZERO, new double[] {0, 0, turned[2]}, java.scale()));
        }

        /** The pose seen in a mirror across the body's middle. */
        Pose mirrored() {
            return new Pose(new double[] {-position[0], position[1], position[2]}, new double[] {rotation[0], -rotation[1], -rotation[2]}, scale);
        }

        JsonObject json() {
            JsonObject pose = new JsonObject();
            pose.add("position", numbers(position));
            pose.add("rotation", numbers(rotation));
            pose.add("scale", numbers(scale));
            return pose;
        }
    }

    private record Sprite(int x, int y, int width, int height) {}

    /**
     * The textures the model's faces use, packed on shelves in layer order. Textures too large for one Bedrock texture
     * are all scaled down alike, by halves, until they fit; a face's UVs follow its sprite.
     */
    private record Atlas(int width, int height, Map<Integer, Sprite> sprites, byte[] png) {
        static Atlas stitch(CompiledItem.Model model) {
            Layout layout;
            int[] pixels;
            try {
                Map<Integer, Png.Size> sizes = new TreeMap<>();
                for (JsonElement element : model.json().getAsJsonArray("elements")) {
                    for (JsonElement face : element.getAsJsonObject().getAsJsonObject("faces").asMap().values()) {
                        int layer = layer(face.getAsJsonObject());
                        if (!sizes.containsKey(layer)) sizes.put(layer, Png.size(model.layers().get(layer).png()));
                    }
                }
                layout = Layout.fitting(sizes);
                pixels = new int[layout.width() * layout.height()];
                for (var entry : layout.sprites().entrySet()) {
                    Sprite sprite = entry.getValue();
                    Png.decode(model.layers().get(entry.getKey()).png(), layout.divisor())
                        .getRGB(0, 0, sprite.width(), sprite.height(), pixels, sprite.y() * layout.width() + sprite.x(), layout.width());
                }
            } catch (IOException | RuntimeException unreadable) {
                throw new BedrockItem.Skipped(UNREADABLE_TEXTURE);
            }
            try {
                return new Atlas(layout.width(), layout.height(), layout.sprites(), Png.encode(layout.width(), layout.height(), pixels));
            } catch (IOException unwritable) {
                throw new IllegalStateException(unwritable);
            }
        }
    }

    /** Where each texture goes, divided by `divisor` and rounded up as subsampling rounds. */
    private record Layout(int divisor, int width, int height, Map<Integer, Sprite> sprites) {
        /** At the smallest power-of-two divisor that fits one Bedrock texture; at worst every texture is one pixel, which fits. */
        static Layout fitting(Map<Integer, Png.Size> sizes) {
            for (int divisor = 1; ; divisor *= 2) {
                Layout layout = of(sizes, divisor);
                if (layout.width() <= MAX_ATLAS_SIDE && layout.height() <= MAX_ATLAS_SIDE) return layout;
            }
        }

        private static Layout of(Map<Integer, Png.Size> sizes, int divisor) {
            long area = 0;
            int widest = 0;
            for (Png.Size size : sizes.values()) {
                Png.Size scaled = size.divided(divisor);
                area += scaled.pixels();
                widest = Math.max(widest, scaled.width());
            }
            int width = Math.max(widest, (int) Math.ceil(Math.sqrt(area)));
            Map<Integer, Sprite> sprites = new TreeMap<>();
            int x = 0, y = 0, rowHeight = 0;
            for (var entry : sizes.entrySet()) {
                Png.Size scaled = entry.getValue().divided(divisor);
                if (x + scaled.width() > width) {
                    x = 0;
                    y += rowHeight;
                    rowHeight = 0;
                }
                sprites.put(entry.getKey(), new Sprite(x, y, scaled.width(), scaled.height()));
                x += scaled.width();
                rowHeight = Math.max(rowHeight, scaled.height());
            }
            return new Layout(divisor, width, y + rowHeight, sprites);
        }
    }

    private static int layer(JsonObject face) {
        return Integer.parseInt(face.get("texture").getAsString().substring("#layer".length()));
    }

    private static JsonArray numbers(double... values) {
        JsonArray array = new JsonArray();
        for (double value : values) array.add(number(value));
        return array;
    }

    /** Four decimals and no `-0`: the same geometry always prints the same bytes, and whole numbers print as integers. */
    static JsonPrimitive number(double value) {
        double rounded = Math.round(value * 10_000) / 10_000.0;
        if (rounded == Math.rint(rounded) && Math.abs(rounded) < 1e15) return new JsonPrimitive((long) rounded);
        return new JsonPrimitive(rounded);
    }
}
