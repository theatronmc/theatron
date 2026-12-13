package com.apeyron.theatron.api.paper;

import com.apeyron.theatron.api.gesture.RenderTarget;
import java.lang.reflect.Proxy;
import java.util.Optional;
import java.util.Set;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import net.kyori.adventure.text.format.TextDecoration;
import net.kyori.adventure.text.serializer.gson.GsonComponentSerializer;
import org.bukkit.Location;
import org.bukkit.attribute.Attribute;
import org.bukkit.attribute.AttributeInstance;
import org.bukkit.entity.Entity;
import org.bukkit.entity.EntityType;
import org.bukkit.entity.Player;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class PlayerRenderCaptureTest {
    @Test
    void capturesScaleStyledNameSleepScoreAndShoulderStateWithoutLiveObjects() {
        Component name = Component.text("Ada", NamedTextColor.GREEN)
            .decorate(TextDecoration.BOLD);
        RenderTarget.VisibleMetadata metadata = PlayerRenderCapture.metadata(
            player(name, true,
                shoulder("minecraft:parrot", "{Variant:3}"),
                shoulder("minecraft:parrot", "{Variant:4}")), Set.of());

        assertEquals(1.75, metadata.scale());
        assertEquals(name, GsonComponentSerializer.gson().deserialize(
            metadata.customName().orElseThrow().json()));
        assertEquals(new RenderTarget.BlockPosition(12, 65, -4),
            metadata.sleepingPosition().orElseThrow());
        assertEquals(17, metadata.displayedScore());
        assertEquals(new RenderTarget.ShoulderEntity("minecraft:parrot", "{Variant:3}"),
            metadata.leftShoulder().orElseThrow());
        assertEquals(new RenderTarget.ShoulderEntity("minecraft:parrot", "{Variant:4}"),
            metadata.rightShoulder().orElseThrow());
    }

    @Test
    void distinguishesAbsentAndPresentEmptyCustomNames() {
        RenderTarget.VisibleMetadata absent = PlayerRenderCapture.metadata(
            player(null, false, null, null), Set.of());
        RenderTarget.VisibleMetadata empty = PlayerRenderCapture.metadata(
            player(Component.empty(), false, null, null), Set.of());

        assertEquals(Optional.empty(), absent.customName());
        assertTrue(empty.customName().isPresent());
        assertEquals(Component.empty(), GsonComponentSerializer.gson().deserialize(
            empty.customName().orElseThrow().json()));
    }

    private static Player player(
        Component customName, boolean sleeping, Entity leftShoulder, Entity rightShoulder
    ) {
        AttributeInstance scale = (AttributeInstance) Proxy.newProxyInstance(
            AttributeInstance.class.getClassLoader(), new Class<?>[] { AttributeInstance.class },
            (proxy, method, arguments) -> method.getName().equals("getValue")
                ? 1.75 : defaultValue(method.getReturnType()));
        return (Player) Proxy.newProxyInstance(
            Player.class.getClassLoader(), new Class<?>[] { Player.class },
            (proxy, method, arguments) -> switch (method.getName()) {
                case "customName" -> customName;
                case "getAttribute" -> arguments[0] == Attribute.SCALE ? scale : null;
                case "isSleeping" -> sleeping;
                case "getBedLocation" -> new Location(null, 12, 65, -4);
                case "getDeathScreenScore" -> 17;
                case "getShoulderEntityLeft" -> leftShoulder;
                case "getShoulderEntityRight" -> rightShoulder;
                case "getRemainingAir" -> 300;
                case "hasGravity" -> true;
                case "getPose" -> org.bukkit.entity.Pose.SLEEPING;
                case "getHealth" -> 20.0;
                case "getMainHand" -> org.bukkit.inventory.MainHand.RIGHT;
                case "getActivePotionEffects" -> Set.of();
                case "toString" -> "player";
                case "hashCode" -> System.identityHashCode(proxy);
                case "equals" -> proxy == arguments[0];
                default -> defaultValue(method.getReturnType());
            });
    }

    private static Entity shoulder(String typeKey, String state) {
        EntityType type = EntityType.valueOf(typeKey.substring("minecraft:".length()).toUpperCase());
        return (Entity) Proxy.newProxyInstance(
            Entity.class.getClassLoader(), new Class<?>[] { Entity.class },
            (proxy, method, arguments) -> switch (method.getName()) {
                case "getType" -> type;
                case "getAsString" -> state;
                case "toString" -> typeKey;
                case "hashCode" -> System.identityHashCode(proxy);
                case "equals" -> proxy == arguments[0];
                default -> defaultValue(method.getReturnType());
            });
    }

    private static Object defaultValue(Class<?> type) {
        if (!type.isPrimitive()) return null;
        if (type == boolean.class) return false;
        if (type == byte.class) return (byte) 0;
        if (type == short.class) return (short) 0;
        if (type == int.class) return 0;
        if (type == long.class) return 0L;
        if (type == float.class) return 0F;
        if (type == double.class) return 0D;
        if (type == char.class) return '\0';
        throw new AssertionError(type);
    }
}
