package com.apeyron.theatron.module.citizens;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.apeyron.theatron.api.npc.NpcProvider.PropertyValue;
import com.google.gson.JsonObject;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.bukkit.attribute.Attribute;
import org.bukkit.attribute.AttributeInstance;
import org.bukkit.entity.Player;
import org.bukkit.entity.Villager;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.attribute.AttributeInstanceMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;

final class CitizensPlayerScaleTest {
    private static final String SCALE = "theatron:npc.appearance.scale";

    @BeforeAll
    static void startServer() {
        MockBukkit.mock();
    }

    @AfterAll
    static void stopServer() {
        MockBukkit.unmock();
    }

    @Test
    void appliesExactPaperScaleBaseValuesForPlayers() throws Exception {
        assertEquals(0.5, apply(scale(0.5)).baseValue);
        assertEquals(2, apply(scale(2)).baseValue);
        assertEquals(16, apply(scale(16)).baseValue);
    }

    @Test
    void replaySetsTheSameBaseValueWithoutStackingModifiers() throws Exception {
        PlayerScale target = apply(scale(2));

        apply(target.npc, properties(scale(2)));

        assertEquals(2, target.baseValue);
        assertEquals(2, target.baseValueWrites);
        assertEquals(0, target.modifierWrites);
    }

    @Test
    void replacementSetsTheNewBaseValueExactly() throws Exception {
        PlayerScale target = apply(scale(0.5));

        apply(target.npc, properties(scale(16)));

        assertEquals(16, target.baseValue);
    }

    @Test
    void missingOrRemovedScaleResetsThePlayerToOne() throws Exception {
        PlayerScale target = apply(scale(2));

        apply(target.npc, Map.of());

        assertEquals(1, target.baseValue);
    }

    @Test
    void propertyApplicationAfterSpawnSetsAndResetsTheConcretePlayerScaleAttribute() throws Exception {
        PlayerMock player = new ScalePlayerMock(MockBukkit.getMock());
        AttributeInstance attribute = player.getAttribute(Attribute.SCALE);
        attribute.setBaseValue(1);
        Object npc = propertyApplicationNpc(player);

        applyProperties(npc, properties(scale(2)));
        assertEquals(2, attribute.getBaseValue());

        applyProperties(npc, Map.of());
        assertEquals(1, attribute.getBaseValue());
    }

    @Test
    void doesNotScaleNonPlayerEntities() throws Exception {
        PlayerScale target = new PlayerScale();
        Villager villager = (Villager) Proxy.newProxyInstance(Villager.class.getClassLoader(), new Class<?>[] { Villager.class },
            (proxy, method, args) -> method.getName().equals("getAttribute") && args[0] == Attribute.SCALE ? target.attribute : null);

        apply(npc(villager, new int[1]), properties(scale(2)));

        assertEquals(0, target.baseValueWrites);
    }

    @Test
    void scaleApplicationDoesNotWriteBoundingBoxTraitState() throws Exception {
        PlayerScale target = apply(scale(2));

        assertEquals(0, target.boundingBoxTraitRequests);
    }

    @Test
    void desiredScaleSurvivesInitiallyUnspawnedNpcAndReplaysOnSpawn() throws Exception {
        CitizensV2Provider.DesiredPlayerScales desired = new CitizensV2Provider.DesiredPlayerScales();
        PlayerScale target = new PlayerScale(false);

        desired.retain("npc:one", properties(scale(2)));
        desired.replay("npc:one", target.npc);
        assertEquals(0, target.baseValueWrites);

        target.spawned = true;
        desired.replay("npc:one", target.npc);
        assertEquals(2, target.baseValue);
    }

    @Test
    void desiredScaleAndAbsentResetReplayAfterDespawnAndRespawn() throws Exception {
        CitizensV2Provider.DesiredPlayerScales desired = new CitizensV2Provider.DesiredPlayerScales();
        PlayerScale target = new PlayerScale();
        desired.retain("npc:one", properties(scale(2)));
        desired.replay("npc:one", target.npc);

        target.spawned = false;
        desired.retain("npc:one", Map.of());
        desired.replay("npc:one", target.npc);
        assertEquals(2, target.baseValue);

        target.spawned = true;
        desired.replay("npc:one", target.npc);
        assertEquals(1, target.baseValue);
        desired.remove("npc:one");
        assertTrue(desired.isEmpty());
    }

    @Test
    void scaleApplyReplayAndRemovalTouchOnlyThePaperScaleBaseValue() throws Exception {
        PlayerScale target = new PlayerScale();
        CitizensV2Provider.DesiredPlayerScales desired = new CitizensV2Provider.DesiredPlayerScales();

        apply(target.npc, properties(scale(2)));
        desired.retain("npc:one", properties(scale(2)));
        desired.replay("npc:one", target.npc);
        desired.retain("npc:one", Map.of());
        desired.replay("npc:one", target.npc);

        assertEquals(List.of(2D, 2D, 1D), target.baseValues);
        assertEquals(0, target.unrelatedSeamCalls,
            "skin, equipment, pose, health, movement, damage, age, Flow and Citizens traits stay independent");
    }

    private static PlayerScale apply(PropertyValue scale) throws Exception {
        PlayerScale target = new PlayerScale();
        apply(target.npc, properties(scale));
        return target;
    }

    private static void apply(Object npc, Map<String, PropertyValue> properties) throws Exception {
        Class<?> npcType = Class.forName("net.citizensnpcs.api.npc.NPC");
        Method apply = CitizensV2Provider.class.getDeclaredMethod("applyPlayerScale", npcType, Map.class);
        apply.setAccessible(true);
        apply.invoke(null, npc, properties);
    }

    private static void applyProperties(Object npc, Map<String, PropertyValue> properties) throws Exception {
        Class<?> npcType = Class.forName("net.citizensnpcs.api.npc.NPC");
        Method apply = CitizensV2Provider.class.getDeclaredMethod("applyProperties", npcType, Map.class, List.class);
        apply.setAccessible(true);
        apply.invoke(uninitializedProvider(), npc, properties, new ArrayList<String>());
    }

    private static Object uninitializedProvider() throws Exception {
        Class<?> unsafeType = Class.forName("sun.misc.Unsafe");
        Field field = unsafeType.getDeclaredField("theUnsafe");
        field.setAccessible(true);
        return unsafeType.getMethod("allocateInstance", Class.class).invoke(field.get(null), CitizensV2Provider.class);
    }

    private static Map<String, PropertyValue> properties(PropertyValue scale) {
        return Map.of(SCALE, scale);
    }

    private static PropertyValue scale(double value) {
        JsonObject object = new JsonObject();
        object.addProperty("scale", value);
        return new PropertyValue("object", object);
    }

    private static Object npc(Object entity, int[] boundingBoxTraitRequests) throws Exception {
        Class<?> npcType = Class.forName("net.citizensnpcs.api.npc.NPC");
        return Proxy.newProxyInstance(npcType.getClassLoader(), new Class<?>[] { npcType },
            (proxy, method, args) -> {
                if (method.getName().equals("getEntity")) return entity;
                if (method.getName().equals("isSpawned")) return true;
                if (method.getName().equals("getOrAddTrait")) {
                    boundingBoxTraitRequests[0]++;
                    throw new AssertionError("scale must not use BoundingBoxTrait");
                }
                return null;
            });
    }

    private static Object propertyApplicationNpc(PlayerMock player) throws Exception {
        Class<?> npcType = Class.forName("net.citizensnpcs.api.npc.NPC");
        Class<?> metadataStore = Class.forName("net.citizensnpcs.api.npc.MetadataStore");
        Object data = Proxy.newProxyInstance(metadataStore.getClassLoader(), new Class<?>[] { metadataStore },
            (proxy, method, args) -> method.getName().equals("has") ? false : null);
        Class<?> navigatorType = Class.forName("net.citizensnpcs.api.ai.Navigator");
        Object parameters = Class.forName("net.citizensnpcs.api.ai.NavigatorParameters").getConstructor().newInstance();
        Object navigator = Proxy.newProxyInstance(navigatorType.getClassLoader(), new Class<?>[] { navigatorType },
            (proxy, method, args) -> method.getName().equals("getDefaultParameters") ? parameters : null);
        return Proxy.newProxyInstance(npcType.getClassLoader(), new Class<?>[] { npcType },
            (proxy, method, args) -> switch (method.getName()) {
                case "data" -> data;
                case "getEntity" -> player;
                case "getId" -> 1;
                case "getNavigator" -> navigator;
                case "isProtected" -> true;
                case "isSpawned" -> true;
                case "getOrAddTrait" -> ((Class<?>) args[0]).getConstructor().newInstance();
                default -> null;
            });
    }

    private static final class PlayerScale {
        private double baseValue = 1;
        private int baseValueWrites;
        private int modifierWrites;
        private int boundingBoxTraitRequests;
        private int unrelatedSeamCalls;
        private boolean spawned;
        private final List<Double> baseValues = new ArrayList<>();
        private final AttributeInstance attribute = (AttributeInstance) Proxy.newProxyInstance(
            AttributeInstance.class.getClassLoader(), new Class<?>[] { AttributeInstance.class },
            (proxy, method, args) -> switch (method.getName()) {
                case "setBaseValue" -> {
                    baseValue = (double) args[0];
                    baseValueWrites++;
                    baseValues.add(baseValue);
                    yield null;
                }
                case "addModifier" -> {
                    modifierWrites++;
                    yield null;
                }
                default -> null;
            });
        private final Player player = (Player) Proxy.newProxyInstance(Player.class.getClassLoader(), new Class<?>[] { Player.class },
            (proxy, method, args) -> {
                if (method.getName().equals("getAttribute")) {
                    if (args[0] == Attribute.SCALE) return attribute;
                    unrelatedSeamCalls++;
                    throw new AssertionError("scale must not read or write max health, movement speed or attack damage");
                }
                if (List.of("getEquipment", "setPose", "setMaxHealth", "setHealth", "damage", "setAdult", "setBaby").contains(method.getName()))
                    unrelatedSeamCalls++;
                return null;
            });
        private final Object npc;

        private PlayerScale() throws Exception {
            this(true);
        }

        private PlayerScale(boolean spawned) throws Exception {
            this.spawned = spawned;
            Class<?> npcType = Class.forName("net.citizensnpcs.api.npc.NPC");
            npc = Proxy.newProxyInstance(npcType.getClassLoader(), new Class<?>[] { npcType },
                (proxy, method, args) -> {
                    if (method.getName().equals("getEntity")) return player;
                    if (method.getName().equals("isSpawned")) return this.spawned;
                    if (method.getName().equals("getOrAddTrait")) {
                        boundingBoxTraitRequests++;
                        unrelatedSeamCalls++;
                        throw new AssertionError("scale must not use BoundingBoxTrait");
                    }
                    if (List.of("data", "getNavigator").contains(method.getName())) unrelatedSeamCalls++;
                    return null;
                });
        }
    }

    private static final class ScalePlayerMock extends PlayerMock {
        private ScalePlayerMock(ServerMock server) {
            super(server, "scale-test");
            attributes.put(Attribute.SCALE, new AttributeInstanceMock(Attribute.SCALE, 1));
        }
    }
}
