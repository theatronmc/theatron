package com.apeyron.theatron.module.content;

import io.papermc.paper.event.entity.EntityEquipmentChangedEvent;
import net.kyori.adventure.text.Component;
import org.bukkit.Bukkit;
import org.bukkit.Material;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.HandlerList;
import org.bukkit.event.entity.EntityPotionEffectEvent;
import org.bukkit.event.entity.EntityPotionEffectEvent.Action;
import org.bukkit.event.entity.EntityPotionEffectEvent.Cause;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;
import org.bukkit.persistence.PersistentDataType;
import org.bukkit.potion.PotionEffect;
import org.bukkit.potion.PotionEffectType;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.entity.PlayerMock;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Predicate;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.when;

/**
 * Held and equipped effects on the Item equipment lifecycle.
 *
 * <p>Boundary: MockBukkit stores effects in its own shape (a set on 1.21, a priority queue on 26.2) and
 * neither merges as vanilla does, so these cases run against {@link VanillaEffects}: a model of
 * MobEffectInstance.update with hidden effects, fed through the same Paper events a server fires.
 * That vanilla merges exactly this way, and that Paper carries hidden effects through PotionEffect in
 * both directions, are live-Paper obligations. One case uses MockBukkit's own store for the plain path.
 */
final class ItemEquippedEffectsTest {
    private static final String HELMET = "theatron:swift_helmet";
    private static final String LEGGINGS = "theatron:swift_leggings";
    private static final String BOOTS = "theatron:slow_boots";
    private static final String BLADE = "theatron:haste_blade";
    private static final String SET_HEAD = "theatron:warden_head";
    private static final String SET_CHEST = "theatron:warden_chest";
    private static final String SET_LEGS = "theatron:warden_legs";
    private static final String SET_FEET = "theatron:warden_feet";
    private static final String OTHER_FEET = "theatron:other_feet";
    private final AtomicInteger tick = new AtomicInteger();
    private final List<Throwable> failures = new ArrayList<>();
    private ActiveContentRuntime active;
    private ItemExtensionRuntime runtime;
    private PlayerMock player;
    private VanillaEffects effects;

    @BeforeEach void setUp() throws Exception {
        MockBukkit.mock();
        var armor = ContentPlan.EquippedEffectsCapability.ARMOR;
        active = new ActiveContentRuntime(StatefulContentFixture.paperItems(), plan(
            item(HELMET, grant(armor, Optional.empty(), effect("minecraft:speed", 1))),
            item(LEGGINGS, grant(armor, Optional.empty(), effect("minecraft:speed", 1))),
            item(BOOTS, grant(armor, Optional.empty(), effect("minecraft:speed", 0))),
            item(BLADE, grant(Set.of(ContentPlan.EquipmentSlot.MAIN_HAND), Optional.empty(), effect("minecraft:haste", 0))),
            item(SET_HEAD, grant(armor, Optional.of("theatron:warden"), effect("minecraft:resistance", 0))),
            item(SET_CHEST, grant(armor, Optional.of("theatron:warden"), effect("minecraft:resistance", 0))),
            item(SET_LEGS, grant(armor, Optional.of("theatron:warden"), effect("minecraft:resistance", 0))),
            item(SET_FEET, grant(armor, Optional.of("theatron:warden"), effect("minecraft:resistance", 0))),
            item(OTHER_FEET, grant(armor, Optional.of("theatron:other"), effect("minecraft:resistance", 0)))));
        runtime = new ItemExtensionRuntime(active, Bukkit::isPrimaryThread, tick::get, failures::add);
        MockBukkit.getMock().getPluginManager().registerEvents(runtime, MockBukkit.createMockPlugin());
        player = spy(new PlayerMock(MockBukkit.getMock(), "Wearer"));
        MockBukkit.getMock().addPlayer(player);
        effects = new VanillaEffects(player, runtime);
    }

    @AfterEach void tearDown() {
        if (runtime != null) { runtime.close(); HandlerList.unregisterAll(runtime); }
        MockBukkit.unmock();
    }

    @Test void grantsOneInfiniteEffectWhileWornAndRemovesItOnUnequipWithoutATask() {
        wear(EquipmentSlot.HEAD, HELMET);
        PotionEffect granted = player.getPotionEffect(PotionEffectType.SPEED);
        assertEquals("1@inf", chain(PotionEffectType.SPEED));
        assertFalse(granted.isAmbient());
        assertTrue(granted.hasParticles() && granted.hasIcon(), "authored flags are applied as they are");
        assertEquals("minecraft:speed=1", marker());
        // Nothing runs between equipment events: a hundred server ticks neither refresh nor re-apply.
        // (getPendingTasks would say so directly, but MockBukkit 1.21 does not implement it.)
        int changes = effects.adds + effects.removals;
        MockBukkit.getMock().getScheduler().performTicks(100);
        assertEquals(changes, effects.adds + effects.removals);

        wear(EquipmentSlot.HEAD, null);
        assertEquals("", chain(PotionEffectType.SPEED));
        assertNull(marker());
        MockBukkit.getMock().getScheduler().performTicks(100);
        assertEquals("", chain(PotionEffectType.SPEED), "an unequipped grant never comes back on its own");
        assertTrue(failures.isEmpty(), failures.toString());
    }

    @Test void anotherSourcesStrongerEffectOutlivesTheItemAndTheHiddenGrantGoesWithIt() {
        effects.give(new PotionEffect(PotionEffectType.SPEED, 600, 2));
        wear(EquipmentSlot.HEAD, HELMET);
        assertEquals("2@600 > 1@inf", chain(PotionEffectType.SPEED),
            "vanilla hides the infinite grant under the stronger, shorter effect");

        advance(100);
        wear(EquipmentSlot.HEAD, null);
        assertEquals("2@500", chain(PotionEffectType.SPEED),
            "the other source keeps its time and nothing infinite waits beneath it");
    }

    @Test void anotherSourcesEqualButLongerEffectOutlivesTheItemAlthoughVanillaMergedIt() {
        effects.give(new PotionEffect(PotionEffectType.SPEED, 2400, 1));
        wear(EquipmentSlot.HEAD, HELMET);
        assertEquals("1@inf", chain(PotionEffectType.SPEED),
            "vanilla extends an equal effect to infinite, so its own time survives only in memory");

        advance(100);
        wear(EquipmentSlot.HEAD, null);
        assertEquals("1@2300", chain(PotionEffectType.SPEED));
    }

    @Test void anotherSourcesWeakerButLongerEffectReturnsAfterTheItem() {
        effects.give(new PotionEffect(PotionEffectType.SPEED, 2400, 0));
        wear(EquipmentSlot.HEAD, HELMET);
        assertEquals("1@inf", chain(PotionEffectType.SPEED), "vanilla discards a weaker effect under an infinite one");

        advance(100);
        wear(EquipmentSlot.HEAD, null);
        assertEquals("0@2300", chain(PotionEffectType.SPEED));
    }

    @Test void effectsAnotherSourceGivesWhileTheItemIsWornSurviveIt() {
        wear(EquipmentSlot.HEAD, HELMET);
        advance(10);
        effects.give(new PotionEffect(PotionEffectType.SPEED, 2400, 0));
        effects.give(new PotionEffect(PotionEffectType.SPEED, 200, 2));
        assertEquals("2@200 > 1@inf", chain(PotionEffectType.SPEED), "the weaker one was discarded on arrival");

        advance(100);
        wear(EquipmentSlot.HEAD, null);
        assertEquals("2@100 > 0@2300", chain(PotionEffectType.SPEED),
            "both come back, ordered as vanilla keeps hidden effects");
    }

    @Test void twoItemsGrantingOneEffectKeepTheSurvivorsGrant() {
        wear(EquipmentSlot.HEAD, HELMET);
        wear(EquipmentSlot.FEET, BOOTS);
        assertEquals("1@inf", chain(PotionEffectType.SPEED), "the strongest contribution wins");

        wear(EquipmentSlot.HEAD, null);
        assertEquals("0@inf", chain(PotionEffectType.SPEED), "removing the stronger Item leaves the other's grant");

        wear(EquipmentSlot.HEAD, HELMET);
        wear(EquipmentSlot.LEGS, LEGGINGS);
        int removals = effects.removals;
        wear(EquipmentSlot.HEAD, null);
        assertEquals("1@inf", chain(PotionEffectType.SPEED));
        assertEquals(removals, effects.removals, "an equal grant still held needs no change at all");

        wear(EquipmentSlot.LEGS, null);
        wear(EquipmentSlot.FEET, null);
        assertEquals("", chain(PotionEffectType.SPEED));
    }

    @Test void heldGrantsFollowTheSelectedHand() {
        wear(EquipmentSlot.HAND, BLADE);
        assertEquals("0@inf", chain(PotionEffectType.HASTE));

        wear(EquipmentSlot.HAND, null);
        wear(EquipmentSlot.OFF_HAND, BLADE);
        assertEquals("", chain(PotionEffectType.HASTE), "the blade grants from the main hand only");
        wear(EquipmentSlot.HEAD, BLADE);
        assertEquals("", chain(PotionEffectType.HASTE));
    }

    @Test void aFullSetGrantsOnlyWhileEveryArmorSlotCarriesTheSameSet() {
        wear(EquipmentSlot.HEAD, SET_HEAD);
        wear(EquipmentSlot.CHEST, SET_CHEST);
        wear(EquipmentSlot.LEGS, SET_LEGS);
        assertEquals("", chain(PotionEffectType.RESISTANCE), "three pieces of four");

        wear(EquipmentSlot.FEET, SET_FEET);
        assertEquals("0@inf", chain(PotionEffectType.RESISTANCE));

        wear(EquipmentSlot.FEET, OTHER_FEET);
        assertEquals("", chain(PotionEffectType.RESISTANCE), "a piece of another set breaks it");

        wear(EquipmentSlot.FEET, null);
        wear(EquipmentSlot.HAND, SET_FEET);
        assertEquals("", chain(PotionEffectType.RESISTANCE), "a piece held in the hand is not worn");
    }

    @Test void logoutStripsOnlyTheGrantBeforeThePlayerIsSaved() {
        wornUnderAStrongerEffect();
        runtime.onQuit(new org.bukkit.event.player.PlayerQuitEvent(player, Component.empty()));
        assertEquals("2@600", chain(PotionEffectType.SPEED));
        assertNull(marker());
    }

    @Test void deathStripsOnlyTheGrant() {
        wornUnderAStrongerEffect();
        runtime.onDeath(new org.bukkit.event.entity.EntityDeathEvent(player,
            mock(org.bukkit.damage.DamageSource.class), new ArrayList<>()));
        assertEquals("2@600", chain(PotionEffectType.SPEED));
        assertNull(marker());
    }

    @Test void worldChangeRetiresTheGrantAndAcquiresItAgainFromTheEquipmentThatTravelled() {
        wornUnderAStrongerEffect();
        runtime.onWorldChange(new org.bukkit.event.player.PlayerChangedWorldEvent(player, player.getWorld()));
        assertEquals("2@600 > 1@inf", chain(PotionEffectType.SPEED));

        wear(EquipmentSlot.HEAD, null);
        assertEquals("2@600", chain(PotionEffectType.SPEED));
    }

    @Test void generationRetirementStripsRetiredItemsAndLeavesGrantsTheNewPlanKeeps() throws Exception {
        wornUnderAStrongerEffect();
        wear(EquipmentSlot.HAND, BLADE);
        int removals = effects.removals;

        runtime.replaceContent(plan(item(BLADE, grant(Set.of(ContentPlan.EquipmentSlot.MAIN_HAND), Optional.empty(),
            effect("minecraft:haste", 0)))));
        assertEquals("2@600 > 1@inf", chain(PotionEffectType.SPEED), "the publication swap itself touches no player");

        runtime.afterPublication();
        assertEquals("2@600", chain(PotionEffectType.SPEED), "the retired helmet's grant is gone, the other source's stays");
        assertEquals("0@inf", chain(PotionEffectType.HASTE));
        assertEquals(removals + 1, effects.removals, "the blade's unchanged grant was never removed");
    }

    @Test void moduleCloseStripsEveryGrantAndItsMarker() {
        wornUnderAStrongerEffect();
        runtime.close();
        assertEquals("2@600", chain(PotionEffectType.SPEED));
        assertNull(marker());
    }

    @Test void aJoinAfterACrashStripsTheSavedGrantAndRecomputesFromCurrentEquipment() {
        runtime.close();
        HandlerList.unregisterAll(runtime);
        // What a crash leaves in the player file: the grant under another source's effect, the marker
        // naming it, and an infinite effect of a third source that no marker names.
        effects.give(new PotionEffect(PotionEffectType.SPEED, 600, 2));
        effects.add(new PotionEffect(PotionEffectType.SPEED, PotionEffect.INFINITE_DURATION, 1), Cause.PLUGIN);
        effects.give(new PotionEffect(PotionEffectType.HASTE, PotionEffect.INFINITE_DURATION, 0));
        player.getPersistentDataContainer().set(ItemEquippedEffects.MARKER, PersistentDataType.STRING, "minecraft:speed=1");
        player.getInventory().setItem(EquipmentSlot.FEET, active.createItem(BOOTS, 1));

        runtime = new ItemExtensionRuntime(active, Bukkit::isPrimaryThread, tick::get, failures::add);
        effects.monitor = runtime;
        runtime.onJoin(new org.bukkit.event.player.PlayerJoinEvent(player, Component.empty()));

        assertEquals("2@600 > 0@inf", chain(PotionEffectType.SPEED), "the stale grant is gone; the boots grant anew");
        assertEquals("0@inf", chain(PotionEffectType.HASTE), "an infinite effect no marker names is not ours");
        assertEquals("minecraft:speed=0", marker());
    }

    @Test void anotherSourcesStrongerInfiniteEffectIsNeverClaimedOrStripped() {
        effects.give(new PotionEffect(PotionEffectType.SPEED, PotionEffect.INFINITE_DURATION, 2));
        wear(EquipmentSlot.HEAD, HELMET);
        assertEquals("2@inf", chain(PotionEffectType.SPEED));
        assertNull(marker(), "nothing of ours reached the player, so nothing is claimed");

        wear(EquipmentSlot.HEAD, null);
        assertEquals("2@inf", chain(PotionEffectType.SPEED));
    }

    @Test void aTypeSomethingElseClearedIsNotResurrectedAndReturnsWithTheNextEquipmentChange() {
        effects.give(new PotionEffect(PotionEffectType.SPEED, 2400, 0));
        wear(EquipmentSlot.HEAD, HELMET);
        effects.remove(PotionEffectType.SPEED, Cause.MILK);
        assertNull(marker(), "milk took the grant with everything else of that type");

        wear(EquipmentSlot.HEAD, null);
        assertEquals("", chain(PotionEffectType.SPEED), "the effect milk cleared stays cleared");
        wear(EquipmentSlot.HEAD, HELMET);
        assertEquals("1@inf", chain(PotionEffectType.SPEED));
    }

    @Test void aRefusedRemovalKeepsTheClaimAndItsMarkerUntilItCanBeReleased() {
        wear(EquipmentSlot.HEAD, HELMET);
        effects.refuse = event -> event.getAction() == Action.REMOVED && event.getCause() == Cause.PLUGIN;
        wear(EquipmentSlot.HEAD, null);
        assertEquals("1@inf", chain(PotionEffectType.SPEED));
        assertEquals("minecraft:speed=1", marker(), "a crash now still finds it at the next join");
        assertEquals(1, failures.size());

        effects.refuse = event -> false;
        runtime.onQuit(new org.bukkit.event.player.PlayerQuitEvent(player, Component.empty()));
        assertEquals("", chain(PotionEffectType.SPEED));
        assertNull(marker());
    }

    @Test void grantsFollowEquipmentBeyondTheObservationBudget() {
        for (int index = 0; index < 256; index++)
            runtime.onEquipment(new EntityEquipmentChangedEvent(player, Map.of()));
        wear(EquipmentSlot.HEAD, HELMET);
        assertEquals("1@inf", chain(PotionEffectType.SPEED), "an equipment event past the tick's budget still grants");
    }

    @Test void theEffectObserverRunsLastAndSkipsCancelledChanges() throws Exception {
        EventHandler handler = ItemExtensionRuntime.class
            .getMethod("onPotionEffect", EntityPotionEffectEvent.class).getAnnotation(EventHandler.class);
        assertEquals(EventPriority.MONITOR, handler.priority());
        // MockBukkit never honours this; a cancelled arrival must not be remembered as another source's.
        assertTrue(handler.ignoreCancelled());
    }

    @Test void grantsAndReleasesThroughMockBukkitsOwnEffectStore() {
        PlayerMock plain = MockBukkit.getMock().addPlayer();
        ItemStack helmet = active.createItem(HELMET, 1);
        plain.getInventory().setHelmet(helmet);
        runtime.onEquipment(changed(plain, EquipmentSlot.HEAD, new ItemStack(Material.AIR), helmet));
        PotionEffect granted = plain.getPotionEffect(PotionEffectType.SPEED);
        assertTrue(granted != null && granted.isInfinite() && granted.getAmplifier() == 1);

        plain.getInventory().setHelmet(null);
        runtime.onEquipment(changed(plain, EquipmentSlot.HEAD, helmet, new ItemStack(Material.AIR)));
        assertNull(plain.getPotionEffect(PotionEffectType.SPEED));
        assertTrue(failures.isEmpty(), failures.toString());
    }

    private void wornUnderAStrongerEffect() {
        effects.give(new PotionEffect(PotionEffectType.SPEED, 600, 2));
        wear(EquipmentSlot.HEAD, HELMET);
        assertEquals("2@600 > 1@inf", chain(PotionEffectType.SPEED));
        assertEquals("minecraft:speed=1", marker());
    }

    private void wear(EquipmentSlot slot, String key) {
        ItemStack previous = player.getInventory().getItem(slot);
        ItemStack next = key == null ? new ItemStack(Material.AIR) : active.createItem(key, 1);
        player.getInventory().setItem(slot, next);
        runtime.onEquipment(changed(player, slot, previous == null ? new ItemStack(Material.AIR) : previous, next));
    }

    private static EntityEquipmentChangedEvent changed(Player player, EquipmentSlot slot, ItemStack before, ItemStack after) {
        var change = mock(EntityEquipmentChangedEvent.EquipmentChange.class);
        when(change.oldItem()).thenReturn(before);
        when(change.newItem()).thenReturn(after);
        return new EntityEquipmentChangedEvent(player, Map.of(slot, change));
    }

    private void advance(int ticks) {
        effects.tick(ticks);
        tick.addAndGet(ticks);
    }

    private String marker() {
        return player.getPersistentDataContainer().get(ItemEquippedEffects.MARKER, PersistentDataType.STRING);
    }

    /** "amplifier@duration", top first, each hidden effect after a {@code >}. */
    private String chain(PotionEffectType type) {
        List<String> entries = new ArrayList<>();
        for (PotionEffect effect = player.getPotionEffect(type); effect != null; effect = effect.getHiddenPotionEffect())
            entries.add(effect.getAmplifier() + "@" + (effect.isInfinite() ? "inf" : effect.getDuration()));
        return String.join(" > ", entries);
    }

    private static ContentPlan.EquippedEffect effect(String key, int amplifier) {
        return new ContentPlan.EquippedEffect(key, amplifier, false, true, true);
    }

    private static ContentPlan.EquippedEffectsCapability grant(
        Set<ContentPlan.EquipmentSlot> slots, Optional<String> set, ContentPlan.EquippedEffect... granted
    ) {
        return new ContentPlan.EquippedEffectsCapability(ContentMechanicRegistry.EQUIPPED_EFFECTS, List.of(granted), slots, set);
    }

    private static ContentPlan.ItemDefinition item(String key, ContentPlan.CapabilityDefinition capability) throws Exception {
        ContentPlan.ItemDefinition base = ContentRuntimeFixture.plan().items().get("theatron:lightning_sword");
        return new ContentPlan.ItemDefinition(key, base.carrierMaterial(), base.presentation(), base.components(),
            List.of(capability), base.persistentData());
    }

    private static ContentPlan plan(ContentPlan.ItemDefinition... items) {
        Map<String, ContentPlan.ItemDefinition> indexed = new LinkedHashMap<>();
        for (ContentPlan.ItemDefinition item : items) indexed.put(item.key(), item);
        return new ContentPlan(ContentRuntimeFixture.PRESENTATION_HASH, indexed, Map.of());
    }

    /**
     * Vanilla's one effect instance per type, merged as MobEffectInstance.update merges it, behind the
     * player's potion API. Every change fires the Paper event first; MONITOR listeners see it last and
     * only when no other listener cancelled it.
     */
    static final class VanillaEffects {
        private final Map<PotionEffectType, Instance> instances = new HashMap<>();
        private final Player owner;
        ItemExtensionRuntime monitor;
        Predicate<EntityPotionEffectEvent> refuse = event -> false;
        int adds;
        int removals;

        VanillaEffects(PlayerMock owner, ItemExtensionRuntime monitor) {
            this.owner = owner;
            this.monitor = monitor;
            doAnswer(call -> add(call.getArgument(0), Cause.PLUGIN)).when(owner).addPotionEffect(any(PotionEffect.class));
            doAnswer(call -> get(call.getArgument(0))).when(owner).getPotionEffect(any(PotionEffectType.class));
            doAnswer(call -> instances.containsKey(call.<PotionEffectType>getArgument(0)))
                .when(owner).hasPotionEffect(any(PotionEffectType.class));
            doAnswer(call -> { remove(call.getArgument(0), Cause.PLUGIN); return null; })
                .when(owner).removePotionEffect(any(PotionEffectType.class));
        }

        /** Another source's effect: a potion, a beacon, another plugin. */
        void give(PotionEffect effect) { add(effect, Cause.POTION_DRINK); }

        boolean add(PotionEffect effect, Cause cause) {
            PotionEffect old = get(effect.getType());
            if (fire(effect.getType(), old, effect, cause, old == null ? Action.ADDED : Action.CHANGED)) return false;
            Instance current = instances.get(effect.getType());
            if (current == null) instances.put(effect.getType(), Instance.of(effect));
            else current.update(Instance.of(effect));
            adds++;
            return true;
        }

        void remove(PotionEffectType type, Cause cause) {
            PotionEffect old = get(type);
            if (old == null || fire(type, old, null, cause, Action.REMOVED)) return;
            instances.remove(type);
            removals++;
        }

        /** Every instance counts down, hidden ones too; an expired top gives way to its hidden effect. */
        void tick(int ticks) {
            for (int index = 0; index < ticks; index++) {
                for (var entry : List.copyOf(instances.entrySet())) {
                    if (entry.getValue().tick()) continue;
                    fire(entry.getKey(), get(entry.getKey()), null, Cause.EXPIRATION, Action.REMOVED);
                    instances.remove(entry.getKey());
                }
            }
        }

        PotionEffect get(PotionEffectType type) {
            Instance instance = instances.get(type);
            return instance == null ? null : instance.toBukkit(type);
        }

        /** True when another listener cancelled the change. */
        private boolean fire(PotionEffectType type, PotionEffect old, PotionEffect incoming, Cause cause, Action action) {
            var event = mock(EntityPotionEffectEvent.class);
            when(event.getEntity()).thenReturn(owner);
            when(event.getModifiedType()).thenReturn(type);
            when(event.getOldEffect()).thenReturn(old);
            when(event.getNewEffect()).thenReturn(incoming);
            when(event.getCause()).thenReturn(cause);
            when(event.getAction()).thenReturn(action);
            boolean cancelled = refuse.test(event);
            when(event.isCancelled()).thenReturn(cancelled);
            if (!cancelled) monitor.onPotionEffect(event);
            return cancelled;
        }

        /** MobEffectInstance's merge state; a duration of -1 is infinite. */
        static final class Instance {
            int amplifier;
            int duration;
            boolean ambient;
            boolean particles;
            boolean icon;
            Instance hidden;

            static Instance of(PotionEffect effect) {
                Instance instance = new Instance();
                instance.amplifier = effect.getAmplifier();
                instance.duration = effect.isInfinite() ? PotionEffect.INFINITE_DURATION : effect.getDuration();
                instance.ambient = effect.isAmbient();
                instance.particles = effect.hasParticles();
                instance.icon = effect.hasIcon();
                if (effect.getHiddenPotionEffect() != null) instance.hidden = of(effect.getHiddenPotionEffect());
                return instance;
            }

            /** The copy constructor: every detail except the hidden effect. */
            Instance copy() {
                Instance copy = new Instance();
                copy.amplifier = amplifier; copy.duration = duration;
                copy.ambient = ambient; copy.particles = particles; copy.icon = icon;
                return copy;
            }

            boolean infinite() { return duration == PotionEffect.INFINITE_DURATION; }

            boolean shorterThan(Instance other) {
                return !infinite() && (duration < other.duration || other.infinite());
            }

            /** MobEffectInstance.update. */
            void update(Instance that) {
                boolean changed = false;
                if (that.amplifier > amplifier) {
                    if (that.shorterThan(this)) {
                        Instance previous = hidden;
                        hidden = copy();
                        hidden.hidden = previous;
                    }
                    amplifier = that.amplifier;
                    duration = that.duration;
                    changed = true;
                } else if (shorterThan(that)) {
                    if (that.amplifier == amplifier) {
                        duration = that.duration;
                        changed = true;
                    } else if (hidden == null) {
                        hidden = that.copy();
                    } else {
                        hidden.update(that);
                    }
                }
                if (!that.ambient && ambient || changed) ambient = that.ambient;
                particles = that.particles;
                icon = that.icon;
            }

            /** One tick; false once nothing remains. */
            boolean tick() {
                countDown();
                if (duration == 0 && hidden != null) {
                    Instance next = hidden;
                    amplifier = next.amplifier; duration = next.duration;
                    ambient = next.ambient; particles = next.particles; icon = next.icon;
                    hidden = next.hidden;
                }
                return infinite() || duration > 0;
            }

            private void countDown() {
                if (hidden != null) hidden.countDown();
                if (!infinite() && duration > 0) duration--;
            }

            PotionEffect toBukkit(PotionEffectType type) {
                return new PotionEffect(type, duration, amplifier, ambient, particles, icon,
                    hidden == null ? null : hidden.toBukkit(type));
            }
        }
    }
}
