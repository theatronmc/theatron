package com.apeyron.theatron.module.citizens;

import com.apeyron.theatron.api.npc.NpcProvider.PropertyValue;
import com.google.gson.JsonPrimitive;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import org.bukkit.entity.LivingEntity;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

final class CitizensNpcCollisionTest {
    private static final String COLLISIONS = "theatron:npc.physics.collisions";

    @Test
    void authoredCollisionValueOverridesCitizensProtectionFallback() throws Exception {
        CollisionTarget protectedNpc = new CollisionTarget(true);
        CollisionTarget vulnerableNpc = new CollisionTarget(false);

        apply(protectedNpc.npc, Map.of(COLLISIONS, new PropertyValue("boolean", new JsonPrimitive(true))));
        apply(vulnerableNpc.npc, Map.of(COLLISIONS, new PropertyValue("boolean", new JsonPrimitive(false))));

        assertEquals(true, protectedNpc.metadata.get(collidableMetadata()));
        assertEquals(true, protectedNpc.liveCollidable.get());
        assertEquals(false, vulnerableNpc.metadata.get(collidableMetadata()));
        assertEquals(false, vulnerableNpc.liveCollidable.get());
    }

    @Test
    void removingAuthoredCollisionRestoresCitizensProtectionDefault() throws Exception {
        CollisionTarget target = new CollisionTarget(true);
        target.metadata.put(collidableMetadata(), true);

        apply(target.npc, Map.of());

        assertFalse(target.metadata.containsKey(collidableMetadata()));
        assertEquals(false, target.liveCollidable.get());
    }

    private static void apply(Object npc, Map<String, PropertyValue> properties) throws Exception {
        Class<?> npcType = Class.forName("net.citizensnpcs.api.npc.NPC");
        Method apply = CitizensV2Provider.class.getDeclaredMethod("applyPhysicsProperties", npcType, Map.class);
        apply.setAccessible(true);
        apply.invoke(null, npc, properties);
    }

    private static Object collidableMetadata() throws Exception {
        return Class.forName("net.citizensnpcs.api.npc.NPC$Metadata").getField("COLLIDABLE").get(null);
    }

    private static final class CollisionTarget {
        private final Map<Object, Object> metadata = new HashMap<>();
        private final AtomicBoolean protectedNpc;
        private final AtomicReference<Boolean> liveCollidable = new AtomicReference<>();
        private final LivingEntity entity;
        private final Object npc;

        private CollisionTarget(boolean protectedNpc) throws Exception {
            this.protectedNpc = new AtomicBoolean(protectedNpc);
            entity = (LivingEntity) Proxy.newProxyInstance(
                LivingEntity.class.getClassLoader(),
                new Class<?>[] { LivingEntity.class },
                (proxy, method, args) -> {
                    if (method.getName().equals("setCollidable")) {
                        liveCollidable.set((Boolean) args[0]);
                        return null;
                    }
                    return null;
                });
            Class<?> metadataStoreType = Class.forName("net.citizensnpcs.api.npc.MetadataStore");
            Object metadataStore = Proxy.newProxyInstance(
                metadataStoreType.getClassLoader(),
                new Class<?>[] { metadataStoreType },
                (proxy, method, args) -> switch (method.getName()) {
                    case "get" -> metadata.getOrDefault(args[0], args.length > 1 ? args[1] : null);
                    case "has" -> metadata.containsKey(args[0]);
                    case "remove" -> metadata.remove(args[0]);
                    case "set", "setPersistent" -> {
                        metadata.put(args[0], args[1]);
                        yield null;
                    }
                    case "size" -> metadata.size();
                    default -> null;
                });
            Class<?> npcType = Class.forName("net.citizensnpcs.api.npc.NPC");
            npc = Proxy.newProxyInstance(
                npcType.getClassLoader(),
                new Class<?>[] { npcType },
                (proxy, method, args) -> switch (method.getName()) {
                    case "data" -> metadataStore;
                    case "getEntity" -> entity;
                    case "isProtected" -> this.protectedNpc.get();
                    case "setProtected" -> {
                        this.protectedNpc.set((Boolean) args[0]);
                        yield null;
                    }
                    default -> null;
                });
        }
    }
}
