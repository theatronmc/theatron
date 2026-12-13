package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.content.ItemEventsContract;
import com.apeyron.theatron.api.content.ItemExperienceContract.Bottled;
import com.apeyron.theatron.api.content.ItemInteractionContract;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import org.bukkit.Bukkit;
import org.bukkit.block.BlockFace;
import org.bukkit.event.Event;
import org.bukkit.event.block.Action;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.entity.PlayerMock;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.*;

final class ItemInteractionAdmissionTest {
    private static final String KEY = "theatron:lightning_sword";
    private static final RuntimeResourceReference ITEM = new RuntimeResourceReference("theatron:item", KEY);
    private final AtomicInteger tick = new AtomicInteger();
    private final List<ItemEventsContract.Occurrence> observed = new ArrayList<>();
    /** Every player whose program reached the charge contract through the graph helper, in order. */
    private final List<java.util.UUID> spends = new ArrayList<>();
    private ActiveContentRuntime active;
    private ItemExtensionRuntime runtime;
    private PlayerMock player;

    @BeforeEach void setUp() throws Exception {
        MockBukkit.mock();
        var source = ContentRuntimeFixture.plan();
        var item = source.items().get(KEY);
        var bound = new ContentPlan.ItemDefinition(item.key(), item.carrierMaterial(), item.presentation(),
            item.components(), List.of(), item.persistentData(),
            List.of(new ContentPlan.InteractionBinding("use", Optional.empty(), 20, true)));
        var plan = new ContentPlan(source.acquiredDeploymentId(), source.presentationInputHash(), Map.of(KEY, bound), Map.of(),
            List.of(new ItemInteractionProgram(KEY, "use", "click", ItemEventsContract.Kind.INTERACT)));
        active = new ActiveContentRuntime(StatefulContentFixture.items(), plan);
        runtime = new ItemExtensionRuntime(active, Bukkit::isPrimaryThread, tick::get, error -> fail(error));
        MockBukkit.getMock().getPluginManager().registerEvents(runtime, MockBukkit.createMockPlugin());
        player = MockBukkit.getMock().addPlayer();
        player.getInventory().setItemInMainHand(active.createItem(KEY, 2));
        runtime.subscribe(ItemEventsContract.Kind.INTERACT, ITEM, observed::add);
    }

    @AfterEach void tearDown() {
        if (runtime != null) runtime.close();
        MockBukkit.unmock();
    }

    @Test void guidedAdmissionImmediatelyShowsItsRealTickCooldownAndPublicationHidesIt() {
        String binding = "preset:explosive-projectile";
        var source = active.snapshot(); var original = source.items().get(KEY);
        var item = new ContentPlan.ItemDefinition(original.key(), original.carrierMaterial(), original.presentation(), original.components(),
            original.capabilities(), original.persistentData(), List.of(new ContentPlan.InteractionBinding(binding, Optional.empty(), 40, false)));
        runtime.replaceContent(new ContentPlan(source.acquiredDeploymentId(), source.presentationInputHash(), Map.of(KEY, item), Map.of(),
            List.of(new ItemInteractionProgram(KEY, binding, "click", ItemEventsContract.Kind.INTERACT))));
        runtime.afterPublication();
        var viewer = org.mockito.Mockito.spy(player);
        org.mockito.Mockito.doNothing().when(viewer).sendActionBar(org.mockito.ArgumentMatchers.any(net.kyori.adventure.text.Component.class));
        var main = org.mockito.Mockito.mock(com.apeyron.theatron.api.MainThread.class);
        org.mockito.Mockito.when(main.repeating(org.mockito.ArgumentMatchers.eq(2L), org.mockito.ArgumentMatchers.eq(2L), org.mockito.ArgumentMatchers.any()))
            .thenReturn((com.apeyron.theatron.api.Registration) () -> {});
        try (var bukkit = org.mockito.Mockito.mockStatic(Bukkit.class, org.mockito.Mockito.CALLS_REAL_METHODS)) {
            bukkit.when(() -> Bukkit.getPlayer(player.getUniqueId())).thenReturn(viewer);
            runtime.bindThrustFeedback(main);
            var request = interact();
            assertEquals(ItemInteractionContract.Result.ADMITTED, submit(new ItemInteractionContract.Request(player.getUniqueId(), ITEM, binding, request.sourceId())));
            var captured = org.mockito.ArgumentCaptor.forClass(net.kyori.adventure.text.Component.class);
            org.mockito.Mockito.verify(viewer).sendActionBar(captured.capture());
            assertTrue(net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer.plainText().serialize(captured.getValue()).contains("Projectile · wait 2.0 s"));
            tick.set(10); request = interact();
            assertEquals(ItemInteractionContract.Result.COOLDOWN, submit(new ItemInteractionContract.Request(player.getUniqueId(), ITEM, binding, request.sourceId())));
            org.mockito.Mockito.verify(viewer, org.mockito.Mockito.times(2)).sendActionBar(captured.capture());
            assertTrue(net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer.plainText().serialize(captured.getAllValues().getLast()).contains("1.5 s"));
            runtime.replaceContent(source);
            org.mockito.Mockito.verify(viewer, org.mockito.Mockito.never()).sendActionBar(net.kyori.adventure.text.Component.empty());
        }
    }

    @Test void commitsConsumptionAndCooldownBeforeCompletionAndNeverReplaysTheSource() {
        var request = interact();
        var operation = runtime.submit(request);
        operation.getCompletion().thenAccept(result -> {
            assertEquals(ItemInteractionContract.Result.ADMITTED, result);
            assertEquals(1, player.getInventory().getItemInMainHand().getAmount());
            assertEquals(ItemInteractionContract.Result.REPLAY, submit(request));
        }).toCompletableFuture().join();
        tick.incrementAndGet();
        assertEquals(ItemInteractionContract.Result.COOLDOWN, submit(interact()));
        assertEquals(1, player.getInventory().getItemInMainHand().getAmount());
        tick.set(20);
        assertEquals(ItemInteractionContract.Result.ADMITTED, submit(interact()));
        assertTrue(player.getInventory().getItemInMainHand().getType().isAir());
    }

    @Test void permissionRefusalChangesNeitherInventoryNorCooldownAndPolicyIsNotSuppliedByCaller() {
        var current = active.snapshot();
        var item = current.items().get(KEY);
        var secured = new ContentPlan.ItemDefinition(item.key(), item.carrierMaterial(), item.presentation(), item.components(),
            item.capabilities(), item.persistentData(),
            List.of(new ContentPlan.InteractionBinding("use", Optional.of("items.use"), 20, true)));
        runtime.replaceContent(new ContentPlan(current.acquiredDeploymentId(), current.presentationInputHash(), Map.of(KEY, secured), Map.of(), current.interactionPrograms()));
        runtime.afterPublication();
        var permission = player.addAttachment(MockBukkit.createMockPlugin(), "items.use", false);
        var request = interact();
        assertEquals(ItemInteractionContract.Result.PERMISSION, submit(request));
        assertEquals(2, player.getInventory().getItemInMainHand().getAmount());
        permission.setPermission("items.use", true);
        assertEquals(ItemInteractionContract.Result.ADMITTED, submit(request));
        assertEquals(1, player.getInventory().getItemInMainHand().getAmount());
    }

    @Test void acceptedToolActionDamagesNonBlockInteractionOnceAndCancelledActionDoesNot() {
        var current = active.snapshot();
        var item = current.items().get(KEY);
        var tool = new ContentPlan.ToolComponent("minecraft:tool", 8.5, 1, List.of());
        var binding = new ContentPlan.InteractionBinding("use", Optional.empty(), 0, false);
        var definition = new ContentPlan.ItemDefinition(item.key(), "minecraft:diamond_pickaxe",
            item.presentation(), List.of(tool), item.capabilities(), item.persistentData(), List.of(binding));
        var plan = new ContentPlan(current.acquiredDeploymentId(), current.presentationInputHash(),
            Map.of(KEY, definition), current.recipes(),
            List.of(new ItemInteractionProgram(KEY, "use", "click", ItemEventsContract.Kind.INTERACT)));
        runtime.replaceContent(plan);
        runtime.afterPublication();

        var durabilityOwner = new DamageTrackingPlayer(MockBukkit.getMock(), "DurabilityOwner");
        player = durabilityOwner;
        MockBukkit.getMock().addPlayer(player);
        var held = active.createItem(KEY, 1);
        player.getInventory().setItemInMainHand(held);
        assertEquals(ItemInteractionContract.Result.ADMITTED, submit(interact()));
        assertEquals(1, durabilityOwner.damageCalls);

        tick.incrementAndGet();
        var block = player.getWorld().getBlockAt(2, 64, 2);
        block.setType(org.bukkit.Material.STONE);
        var leftBlock = new PlayerInteractEvent(player, Action.LEFT_CLICK_BLOCK, held,
            block, BlockFace.UP, EquipmentSlot.HAND);
        leftBlock.setUseItemInHand(Event.Result.ALLOW);
        leftBlock.setUseInteractedBlock(Event.Result.ALLOW);
        MockBukkit.getMock().getPluginManager().callEvent(leftBlock);
        assertEquals(ItemInteractionContract.Result.ADMITTED, submit(new ItemInteractionContract.Request(
            player.getUniqueId(), ITEM, "use", observed.getLast().sourceId().orElseThrow())));
        assertEquals(1, durabilityOwner.damageCalls);

        int observationsBeforeCancellation = observed.size();
        tick.incrementAndGet();
        var cancelled = new PlayerInteractEvent(player, Action.RIGHT_CLICK_AIR, held,
            null, BlockFace.SELF, EquipmentSlot.HAND);
        cancelled.setCancelled(true);
        // A denied air interaction is expressed through useItemInHand(), not isCancelled(): Bukkit
        // defaults useInteractedBlock() (and so isCancelled()) to DENY whenever there is no clicked
        // block, so relying on isCancelled() here would also reject every ordinary air-click use.
        cancelled.setUseItemInHand(Event.Result.DENY);
        MockBukkit.getMock().getPluginManager().callEvent(cancelled);
        assertEquals(observationsBeforeCancellation, observed.size());
        assertEquals(1, durabilityOwner.damageCalls);
    }

    private ContentPlan repairPlan(ContentPlan.ItemDefinition definition) {
        var current = active.snapshot();
        return new ContentPlan(current.acquiredDeploymentId(), current.presentationInputHash(),
            Map.of(KEY, definition), current.recipes(),
            List.of(new ItemInteractionProgram(KEY, "repair", "click", ItemEventsContract.Kind.INTERACT)));
    }

    private ItemInteractionContract.Request repairInteraction() {
        var event = new PlayerInteractEvent(player, Action.RIGHT_CLICK_AIR, player.getInventory().getItemInMainHand(),
            null, BlockFace.SELF, EquipmentSlot.HAND);
        event.setUseItemInHand(Event.Result.ALLOW);
        MockBukkit.getMock().getPluginManager().callEvent(event);
        return new ItemInteractionContract.Request(player.getUniqueId(), ITEM, "repair", observed.getLast().sourceId().orElseThrow());
    }

    // The fixture's stub item factory (StatefulContentFixture.items()) always creates a PAPER
    // carrier and never materializes native data components; PAPER has no native durability, so
    // Damageable.setDamage() on it does not round-trip. Build a real damageable carrier directly
    // and tag it with the stub's own identity key so the runtime still recognizes it as this item.
    private org.bukkit.inventory.ItemStack damagedHeldItem(int damage) {
        var stack = new org.bukkit.inventory.ItemStack(org.bukkit.Material.DIAMOND_PICKAXE, 1);
        var meta = (org.bukkit.inventory.meta.Damageable) stack.getItemMeta();
        meta.getPersistentDataContainer().set(new org.bukkit.NamespacedKey("theatron", "stateful_test_item"),
            org.bukkit.persistence.PersistentDataType.STRING, KEY);
        meta.setDamage(damage);
        stack.setItemMeta((org.bukkit.inventory.meta.ItemMeta) meta);
        return stack;
    }

    @Test void acceptedRepairActionRestoresDamageConsumesOneMaterialAndPreservesEnchantments() {
        var current = active.snapshot();
        var item = current.items().get(KEY);
        var binding = new ContentPlan.InteractionBinding("repair", Optional.empty(), 0, false);
        var repair = new ContentPlan.RepairActionCapability("theatron:repair-action", "repair", "minecraft:diamond", 30);
        var definition = new ContentPlan.ItemDefinition(item.key(), "minecraft:diamond_pickaxe", item.presentation(),
            item.components(), List.of(repair), item.persistentData(), List.of(binding));
        runtime.replaceContent(repairPlan(definition));
        runtime.afterPublication();

        var held = damagedHeldItem(50);
        var sharpness = org.bukkit.Registry.ENCHANTMENT.get(org.bukkit.NamespacedKey.fromString("minecraft:sharpness"));
        var meta = held.getItemMeta();
        meta.addEnchant(sharpness, 3, true);
        held.setItemMeta(meta);
        player.getInventory().setItemInMainHand(held);
        player.getInventory().setItemInOffHand(new org.bukkit.inventory.ItemStack(org.bukkit.Material.DIAMOND, 3));
        assertEquals(ItemInteractionContract.Result.ADMITTED, submit(repairInteraction()));

        var repaired = (org.bukkit.inventory.meta.Damageable) player.getInventory().getItemInMainHand().getItemMeta();
        assertEquals(20, repaired.getDamage(), "restoreAmount must reduce damage by its configured amount");
        assertEquals(3, repaired.getEnchants().get(sharpness), "enchantments must survive repair");
        assertEquals(2, player.getInventory().getItemInOffHand().getAmount(), "exactly one material must be consumed");
    }

    @Test void repairActionRejectsFullHealthWithoutMutationOrCost() {
        var current = active.snapshot();
        var item = current.items().get(KEY);
        var binding = new ContentPlan.InteractionBinding("repair", Optional.empty(), 0, false);
        var repair = new ContentPlan.RepairActionCapability("theatron:repair-action", "repair", "minecraft:diamond", 30);
        var definition = new ContentPlan.ItemDefinition(item.key(), "minecraft:diamond_pickaxe", item.presentation(),
            item.components(), List.of(repair), item.persistentData(), List.of(binding));
        runtime.replaceContent(repairPlan(definition));
        runtime.afterPublication();

        player.getInventory().setItemInMainHand(damagedHeldItem(0));
        player.getInventory().setItemInOffHand(new org.bukkit.inventory.ItemStack(org.bukkit.Material.DIAMOND, 3));
        assertEquals(ItemInteractionContract.Result.INCOMPATIBLE, submit(repairInteraction()));
        assertEquals(3, player.getInventory().getItemInOffHand().getAmount(), "no material may be consumed on refusal");
        var meta = (org.bukkit.inventory.meta.Damageable) player.getInventory().getItemInMainHand().getItemMeta();
        assertEquals(0, meta.getDamage(), "full-health items must not be mutated on refusal");
    }

    @Test void repairActionRejectsMissingOrWrongMaterialWithoutMutationOrCost() {
        var current = active.snapshot();
        var item = current.items().get(KEY);
        var binding = new ContentPlan.InteractionBinding("repair", Optional.empty(), 0, false);
        var repair = new ContentPlan.RepairActionCapability("theatron:repair-action", "repair", "minecraft:diamond", 30);
        var definition = new ContentPlan.ItemDefinition(item.key(), "minecraft:diamond_pickaxe", item.presentation(),
            item.components(), List.of(repair), item.persistentData(), List.of(binding));
        runtime.replaceContent(repairPlan(definition));
        runtime.afterPublication();

        player.getInventory().setItemInMainHand(damagedHeldItem(50));
        assertEquals(ItemInteractionContract.Result.INCOMPATIBLE, submit(repairInteraction()), "empty material slot must refuse");
        var meta = (org.bukkit.inventory.meta.Damageable) player.getInventory().getItemInMainHand().getItemMeta();
        assertEquals(50, meta.getDamage());

        tick.incrementAndGet();
        player.getInventory().setItemInOffHand(new org.bukkit.inventory.ItemStack(org.bukkit.Material.IRON_INGOT, 1));
        assertEquals(ItemInteractionContract.Result.INCOMPATIBLE, submit(repairInteraction()), "wrong material must refuse");
        meta = (org.bukkit.inventory.meta.Damageable) player.getInventory().getItemInMainHand().getItemMeta();
        assertEquals(50, meta.getDamage());
        assertEquals(1, player.getInventory().getItemInOffHand().getAmount(), "no material may be consumed on refusal");
    }

    @Test void statefulItemRefusesALiveConflictingDuplicateInstanceButNotItsOwnHolder() {
        var current = active.snapshot();
        var item = current.items().get(KEY);
        var binding = new ContentPlan.InteractionBinding("use", Optional.empty(), 0, false);
        // item.persistentData() already carries the fixture's theatron:item_instance marker,
        // which is all a Definition needs to be treated as stateful.
        var definition = new ContentPlan.ItemDefinition(item.key(), item.carrierMaterial(), item.presentation(),
            item.components(), item.capabilities(), item.persistentData(), List.of(binding));
        runtime.replaceContent(new ContentPlan(current.acquiredDeploymentId(), current.presentationInputHash(),
            Map.of(KEY, definition), current.recipes(),
            List.of(new ItemInteractionProgram(KEY, "use", "click", ItemEventsContract.Kind.INTERACT))));
        runtime.afterPublication();

        String instanceId = java.util.UUID.randomUUID().toString();
        player.getInventory().setItemInMainHand(statefulHeldItem(instanceId));
        assertEquals(ItemInteractionContract.Result.ADMITTED, submit(interact()), "first live holder is admitted");

        var cloneOwner = MockBukkit.getMock().addPlayer();
        cloneOwner.getInventory().setItemInMainHand(statefulHeldItem(instanceId));
        var originalHolder = player;
        player = cloneOwner;
        tick.incrementAndGet();
        assertEquals(ItemInteractionContract.Result.INCOMPATIBLE, submit(interact()),
            "a second live holder of the identical instance must be refused");

        player = originalHolder;
        tick.incrementAndGet();
        assertEquals(ItemInteractionContract.Result.ADMITTED, submit(interact()),
            "the original holder's own copy remains usable after refusing the duplicate");
    }

    private org.bukkit.inventory.ItemStack statefulHeldItem(String instanceId) {
        var stack = active.createItem(KEY, 1);
        var meta = stack.getItemMeta();
        meta.getPersistentDataContainer().set(org.bukkit.NamespacedKey.fromString("theatron:item_instance"),
            org.bukkit.persistence.PersistentDataType.STRING, instanceId);
        stack.setItemMeta(meta);
        return stack;
    }

    private org.bukkit.inventory.ItemStack chargedHeldItem(int charges) {
        var stack = active.createItem(KEY, 1);
        var meta = stack.getItemMeta();
        meta.getPersistentDataContainer().set(org.bukkit.NamespacedKey.fromString("theatron:item_charges"),
            org.bukkit.persistence.PersistentDataType.INTEGER, charges);
        stack.setItemMeta(meta);
        return stack;
    }

    private org.bukkit.inventory.ItemStack statefulChargedHeldItem(String instanceId, int charges) {
        var stack = chargedHeldItem(charges);
        var meta = stack.getItemMeta();
        meta.getPersistentDataContainer().set(org.bukkit.NamespacedKey.fromString("theatron:item_instance"),
            org.bukkit.persistence.PersistentDataType.STRING, instanceId);
        stack.setItemMeta(meta);
        return stack;
    }

    private Integer heldCharges() {
        return chargesHeldBy(player);
    }

    private static Integer chargesHeldBy(org.bukkit.entity.Player holder) {
        return holder.getInventory().getItemInMainHand().getItemMeta().getPersistentDataContainer()
            .get(org.bukkit.NamespacedKey.fromString("theatron:item_charges"), org.bukkit.persistence.PersistentDataType.INTEGER);
    }

    private com.apeyron.theatron.api.content.ItemChargeContract.Result submitCharge(
        com.apeyron.theatron.api.content.ItemChargeContract.Request request
    ) {
        return runtime.mutate(request).getCompletion().toCompletableFuture().join();
    }

    private void replaceContentWithCharges(int maximum) {
        replaceContentWithCharges(maximum, ContentPlan.ChargeExhaustion.INERT);
    }

    private void replaceContentWithCharges(int maximum, ContentPlan.ChargeExhaustion exhaustion) {
        var current = active.snapshot();
        var item = current.items().get(KEY);
        var charges = new ContentPlan.ChargeCapability("theatron:charges", maximum, exhaustion);
        var definition = new ContentPlan.ItemDefinition(item.key(), item.carrierMaterial(), item.presentation(),
            item.components(), List.of(charges), item.persistentData(), List.of());
        runtime.replaceContent(new ContentPlan(current.acquiredDeploymentId(), current.presentationInputHash(),
            Map.of(KEY, definition), current.recipes(), List.of()));
        runtime.afterPublication();
    }

    @Test void chargeMutationAppliesConsumeAndClampsRechargeAtTheInstanceMaximum() {
        replaceContentWithCharges(5);
        player.getInventory().setItemInMainHand(chargedHeldItem(3));

        var sourceId = interact().sourceId();
        assertEquals(com.apeyron.theatron.api.content.ItemChargeContract.Result.APPLIED,
            submitCharge(new com.apeyron.theatron.api.content.ItemChargeContract.Request(player.getUniqueId(), ITEM, sourceId, -1)));
        assertEquals(2, heldCharges(), "consuming one charge decrements by exactly one");

        tick.incrementAndGet();
        var rechargeSource = interact().sourceId();
        assertEquals(com.apeyron.theatron.api.content.ItemChargeContract.Result.APPLIED,
            submitCharge(new com.apeyron.theatron.api.content.ItemChargeContract.Request(player.getUniqueId(), ITEM, rechargeSource, 10)));
        assertEquals(5, heldCharges(), "recharge clamps at the instance maximum, never exceeding it");
    }

    @Test void exhaustionPolicyKeepsOrConsumesTheInstanceOnlyWhenTheLastChargeIsSpent() {
        for (var exhaustion : ContentPlan.ChargeExhaustion.values()) {
            replaceContentWithCharges(5, exhaustion);
            player.getInventory().setItemInMainHand(chargedHeldItem(2));
            tick.incrementAndGet();
            assertEquals(com.apeyron.theatron.api.content.ItemChargeContract.Result.APPLIED,
                submitCharge(new com.apeyron.theatron.api.content.ItemChargeContract.Request(player.getUniqueId(), ITEM, interact().sourceId(), -1)));
            assertEquals(1, heldCharges(), "spending a charge that is not the last never consumes the instance");
            tick.incrementAndGet();
            assertEquals(com.apeyron.theatron.api.content.ItemChargeContract.Result.APPLIED,
                submitCharge(new com.apeyron.theatron.api.content.ItemChargeContract.Request(player.getUniqueId(), ITEM, interact().sourceId(), -1)));
            if (exhaustion == ContentPlan.ChargeExhaustion.INERT) {
                assertEquals(0, heldCharges(), "an inert item stays in hand with no charges");
                tick.incrementAndGet();
                assertEquals(com.apeyron.theatron.api.content.ItemChargeContract.Result.INSUFFICIENT,
                    submitCharge(new com.apeyron.theatron.api.content.ItemChargeContract.Request(player.getUniqueId(), ITEM, interact().sourceId(), -1)));
                assertEquals(0, heldCharges());
            } else assertTrue(player.getInventory().getItemInMainHand().getType().isAir(),
                "consume removes exactly the one instance that held the charges");
        }
    }

    private Bottled submitBottle(int experience, int bottles, int durability, java.util.UUID source) {
        return runtime.bottle(new com.apeyron.theatron.api.content.ItemExperienceContract.Request(
            player.getUniqueId(), ITEM, source, experience, bottles, durability)).getCompletion().toCompletableFuture().join();
    }

    private int heldBottles() {
        return java.util.Arrays.stream(player.getInventory().getStorageContents())
            .filter(stack -> stack != null && stack.getType() == org.bukkit.Material.EXPERIENCE_BOTTLE)
            .mapToInt(org.bukkit.inventory.ItemStack::getAmount).sum();
    }

    @Test void bottlingDebitsExactPointsIncludingThePartialLevelAndGrantsTheBottles() {
        ExperiencePoints.set(player, 65);
        assertEquals(5, player.getLevel(), "65 points is level 5 plus 10 of the 17 points to level 6");
        var held = player.getInventory().getItemInMainHand().clone();
        assertEquals(new Bottled(AbilityOutcome.APPLIED, "Bottled 9 for 63 points"), submitBottle(63, 9, 0, interact().sourceId()));
        assertEquals(2, ExperiencePoints.total(player), "the partial level counts; the reference would have lost it");
        assertEquals(9, heldBottles());
        assertEquals(held, player.getInventory().getItemInMainHand(), "no durability cost was configured");
    }

    @Test void bottlingRefusesShortExperienceOrRoomAndAStaleSourceWithoutChangingAnything() {
        ExperiencePoints.set(player, 20);
        assertEquals(new Bottled(AbilityOutcome.INSUFFICIENT_RESOURCE, "Not enough experience: 20 of 21 points"),
            submitBottle(21, 3, 0, interact().sourceId()), "short experience is the shared insufficient-resource outcome");
        assertEquals(20, ExperiencePoints.total(player)); assertEquals(0, heldBottles());

        ExperiencePoints.set(player, 1_000);
        int held = player.getInventory().getHeldItemSlot();
        for (int slot = 0; slot < 36; slot++)
            if (slot != held) player.getInventory().setItem(slot, new org.bukkit.inventory.ItemStack(org.bukkit.Material.STONE, 64));
        player.getInventory().setItem(held == 0 ? 1 : 0, new org.bukkit.inventory.ItemStack(org.bukkit.Material.EXPERIENCE_BOTTLE, 60));
        tick.incrementAndGet();
        assertEquals(new Bottled(AbilityOutcome.NO_ELIGIBLE_TARGET, "No room for 5 bottles: 4 fit"),
            submitBottle(35, 5, 0, interact().sourceId()), "four bottles of room cannot take five");
        assertEquals(1_000, ExperiencePoints.total(player)); assertEquals(60, heldBottles());
        tick.incrementAndGet();
        assertEquals(AbilityOutcome.APPLIED, submitBottle(28, 4, 0, interact().sourceId()).outcome(), "exactly the room there is");
        assertEquals(972, ExperiencePoints.total(player)); assertEquals(64, heldBottles());

        tick.incrementAndGet();
        var source = interact().sourceId();
        player.getInventory().setHeldItemSlot(held == 8 ? 7 : held + 1);
        assertEquals(new Bottled(AbilityOutcome.STALE, "The admitted source is no longer current"), submitBottle(7, 1, 0, source));
        assertEquals(972, ExperiencePoints.total(player)); assertEquals(64, heldBottles());
    }

    @Test void bottlingChargesDurabilityOnceOnlyWhenAppliedAndOnlyToADamageableStack() {
        var tracking = new DamageTrackingPlayer(MockBukkit.getMock(), "Bottler");
        player = tracking;
        MockBukkit.getMock().addPlayer(player);
        ExperiencePoints.set(player, 100);
        player.getInventory().setItemInMainHand(active.createItem(KEY, 1));
        assertEquals(new Bottled(AbilityOutcome.DENIED, "The stack has no durability to pay the durability cost"),
            submitBottle(7, 1, 3, interact().sourceId()), "a paper carrier has no durability to pay with");
        assertEquals(100, ExperiencePoints.total(player)); assertEquals(0, heldBottles()); assertEquals(0, tracking.damageCalls);

        var damageable = active.createItem(KEY, 1);
        var meta = (org.bukkit.inventory.meta.Damageable) damageable.getItemMeta();
        meta.setMaxDamage(100);
        damageable.setItemMeta(meta);
        player.getInventory().setItemInMainHand(damageable);
        tick.incrementAndGet();
        ExperiencePoints.set(player, 6);
        assertEquals(AbilityOutcome.INSUFFICIENT_RESOURCE, submitBottle(7, 1, 3, interact().sourceId()).outcome());
        assertEquals(0, tracking.damageCalls, "a refused bottling costs no durability");
        ExperiencePoints.set(player, 100);
        tick.incrementAndGet();
        assertEquals(AbilityOutcome.APPLIED, submitBottle(7, 1, 3, interact().sourceId()).outcome());
        assertEquals(1, tracking.damageCalls, "the durability cost goes through the native damage path once");
        assertEquals(93, ExperiencePoints.total(player)); assertEquals(1, heldBottles());
    }

    @Test void bottlingDeniesALiveDuplicateOfAStatefulInstanceWithoutChangingAnything() {
        // The fixture Item carries theatron:item_instance, so it is stateful: Sprint 131's clone is a second
        // stack with the same instance id in another live player's hand.
        String instanceId = java.util.UUID.randomUUID().toString();
        player.getInventory().setItemInMainHand(statefulHeldItem(instanceId));
        ExperiencePoints.set(player, 100);
        assertEquals(AbilityOutcome.APPLIED, submitBottle(7, 1, 0, interact().sourceId()).outcome(), "the first live holder bottles");

        var cloneOwner = MockBukkit.getMock().addPlayer();
        cloneOwner.getInventory().setItemInMainHand(statefulHeldItem(instanceId));
        ExperiencePoints.set(cloneOwner, 100);
        var originalHolder = player;
        player = cloneOwner;
        tick.incrementAndGet();
        assertEquals(new Bottled(AbilityOutcome.DENIED,
                "The source is not a physical stack this player may use: none was observed, or another live player holds the same instance"),
            submitBottle(7, 1, 0, interact().sourceId()), "a live duplicate is a standing refusal, not a shortfall");
        assertEquals(100, ExperiencePoints.total(cloneOwner)); assertEquals(0, heldBottles());
        player = originalHolder;
        assertEquals(93, ExperiencePoints.total(player)); assertEquals(1, heldBottles());
    }

    @Test void chargeMutationRefusesConsumingBelowZeroWithoutMutation() {
        replaceContentWithCharges(5);
        player.getInventory().setItemInMainHand(chargedHeldItem(1));
        var sourceId = interact().sourceId();
        assertEquals(com.apeyron.theatron.api.content.ItemChargeContract.Result.INSUFFICIENT,
            submitCharge(new com.apeyron.theatron.api.content.ItemChargeContract.Request(player.getUniqueId(), ITEM, sourceId, -2)));
        assertEquals(1, heldCharges(), "a refused consumption must not mutate the charge count");
    }

    @Test void chargeMutationRefusesAnItemWithoutTheChargesCapability() {
        // Default fixture content (from setUp) has no theatron:charges capability at all.
        player.getInventory().setItemInMainHand(active.createItem(KEY, 1));
        var sourceId = interact().sourceId();
        assertEquals(com.apeyron.theatron.api.content.ItemChargeContract.Result.INCOMPATIBLE,
            submitCharge(new com.apeyron.theatron.api.content.ItemChargeContract.Request(player.getUniqueId(), ITEM, sourceId, -1)));
    }

    @Test void chargeMutationRefusesAnUnknownOrExpiredSource() {
        replaceContentWithCharges(5);
        player.getInventory().setItemInMainHand(chargedHeldItem(3));
        assertEquals(com.apeyron.theatron.api.content.ItemChargeContract.Result.STALE,
            submitCharge(new com.apeyron.theatron.api.content.ItemChargeContract.Request(
                player.getUniqueId(), ITEM, java.util.UUID.randomUUID(), -1)));
        assertEquals(3, heldCharges());

        var sourceId = interact().sourceId();
        tick.set(41);
        assertEquals(com.apeyron.theatron.api.content.ItemChargeContract.Result.STALE,
            submitCharge(new com.apeyron.theatron.api.content.ItemChargeContract.Request(player.getUniqueId(), ITEM, sourceId, -1)),
            "a pruned/expired source must refuse the same way an unknown one does");
    }

    @Test void aChargeChangeContentAppliedIsFollowedSoTheSameSourceCanRefundButAForeignChangeIsStale() {
        replaceContentWithCharges(5);
        player.getInventory().setItemInMainHand(chargedHeldItem(3));
        var sourceId = interact().sourceId();
        assertEquals(com.apeyron.theatron.api.content.ItemChargeContract.Result.APPLIED,
            submitCharge(new com.apeyron.theatron.api.content.ItemChargeContract.Request(player.getUniqueId(), ITEM, sourceId, -1)));
        assertEquals(2, heldCharges());
        // The spend wrote the stack; the refund on the same source finds the stack it wrote.
        assertEquals(com.apeyron.theatron.api.content.ItemChargeContract.Result.APPLIED,
            submitCharge(new com.apeyron.theatron.api.content.ItemChargeContract.Request(player.getUniqueId(), ITEM, sourceId, 1)),
            "a restore after a spend on the same admitted source");
        assertEquals(3, heldCharges());
        // Anything else changing the stack, here another plugin's write, still makes the source stale.
        var foreign = player.getInventory().getItemInMainHand();
        var meta = foreign.getItemMeta();
        meta.getPersistentDataContainer().set(org.bukkit.NamespacedKey.fromString("theatron:item_charges"),
            org.bukkit.persistence.PersistentDataType.INTEGER, 5);
        foreign.setItemMeta(meta);
        player.getInventory().setItemInMainHand(foreign);
        assertEquals(com.apeyron.theatron.api.content.ItemChargeContract.Result.STALE,
            submitCharge(new com.apeyron.theatron.api.content.ItemChargeContract.Request(player.getUniqueId(), ITEM, sourceId, -1)));
        assertEquals(5, heldCharges(), "nothing was written");
    }

    @Test void chargeMutationRefusesALiveConflictingDuplicateInstanceButNotItsOwnHolder() {
        replaceContentWithCharges(5);
        String instanceId = java.util.UUID.randomUUID().toString();
        player.getInventory().setItemInMainHand(statefulChargedHeldItem(instanceId, 3));
        var sourceId = interact().sourceId();
        assertEquals(com.apeyron.theatron.api.content.ItemChargeContract.Result.APPLIED,
            submitCharge(new com.apeyron.theatron.api.content.ItemChargeContract.Request(player.getUniqueId(), ITEM, sourceId, -1)),
            "the first live holder is admitted");

        var cloneOwner = MockBukkit.getMock().addPlayer();
        cloneOwner.getInventory().setItemInMainHand(statefulChargedHeldItem(instanceId, 3));
        var originalHolder = player;
        player = cloneOwner;
        tick.incrementAndGet();
        var cloneSourceId = interact().sourceId();
        assertEquals(com.apeyron.theatron.api.content.ItemChargeContract.Result.INCOMPATIBLE,
            submitCharge(new com.apeyron.theatron.api.content.ItemChargeContract.Request(cloneOwner.getUniqueId(), ITEM, cloneSourceId, -1)),
            "a second live holder of the identical instance must be refused, mirroring admit()'s own protection");

        player = originalHolder;
        tick.incrementAndGet();
        assertEquals(com.apeyron.theatron.api.content.ItemChargeContract.Result.APPLIED,
            submitCharge(new com.apeyron.theatron.api.content.ItemChargeContract.Request(
                player.getUniqueId(), ITEM, interact().sourceId(), -1)),
            "the original holder's own copy remains usable after refusing the duplicate");
    }

    @Test void reentrantPermissionProviderCannotCommitAfterContentReplacement() {
        var current = active.snapshot();
        var item = current.items().get(KEY);
        var secured = new ContentPlan.ItemDefinition(item.key(), item.carrierMaterial(), item.presentation(), item.components(),
            item.capabilities(), item.persistentData(),
            List.of(new ContentPlan.InteractionBinding("use", Optional.of("items.use"), 20, true)));
        runtime.replaceContent(new ContentPlan(current.acquiredDeploymentId(), current.presentationInputHash(), Map.of(KEY, secured), Map.of(), current.interactionPrograms()));
        runtime.afterPublication();
        player = org.mockito.Mockito.spy(new PlayerMock(MockBukkit.getMock(), "PermissionReentry"));
        MockBukkit.getMock().addPlayer(player);
        player.getInventory().setItemInMainHand(active.createItem(KEY, 2));
        org.mockito.Mockito.doAnswer(invocation -> {
            runtime.replaceContent(ContentPlan.empty("replacement", ContentRuntimeFixture.PRESENTATION_HASH));
            return true;
        }).when(player).hasPermission("items.use");
        assertEquals(ItemInteractionContract.Result.STALE_SOURCE, submit(interact()));
        assertEquals(2, player.getInventory().getItemInMainHand().getAmount());
    }

    @Test void consumingUseCannotDestroyStateOwnedByAnotherItemCapability() {
        var current = active.snapshot();
        var item = current.items().get(KEY);
        var backpack = new ContentPlan.ItemDefinition(item.key(), item.carrierMaterial(), item.presentation(), item.components(),
            List.of(new ContentPlan.BackpackCapability("backpack", 3)), item.persistentData(), item.interactionBindings());
        runtime.replaceContent(new ContentPlan(current.acquiredDeploymentId(), current.presentationInputHash(), Map.of(KEY, backpack), Map.of(), current.interactionPrograms()));
        runtime.afterPublication();
        assertEquals(ItemInteractionContract.Result.INCOMPATIBLE, submit(interact()));
        assertEquals(2, player.getInventory().getItemInMainHand().getAmount());
    }

    @Test void admissionRequiresExactActorItemBindingSlotCountAndMetadata() {
        var request = interact();
        var otherPlayer = MockBukkit.getMock().addPlayer();
        assertEquals(ItemInteractionContract.Result.STALE_SOURCE, submit(new ItemInteractionContract.Request(
            otherPlayer.getUniqueId(), ITEM, "use", request.sourceId())));
        assertEquals(ItemInteractionContract.Result.STALE_SOURCE, submit(new ItemInteractionContract.Request(
            player.getUniqueId(), new RuntimeResourceReference("theatron:item", "item:other"), "use", request.sourceId())));
        assertEquals(ItemInteractionContract.Result.MISSING_BINDING, submit(new ItemInteractionContract.Request(
            player.getUniqueId(), ITEM, "missing", request.sourceId())));
        var original = player.getInventory().getItemInMainHand().clone();
        player.getInventory().setItem(1, original.clone());
        player.getInventory().setHeldItemSlot(1);
        assertEquals(ItemInteractionContract.Result.STALE_SOURCE, submit(request));
        player.getInventory().setHeldItemSlot(0);
        var changed = original.clone(); changed.setAmount(1);
        player.getInventory().setItemInMainHand(changed);
        assertEquals(ItemInteractionContract.Result.STALE_SOURCE, submit(request));
        changed = original.clone();
        var metadata = changed.getItemMeta(); metadata.setUnbreakable(true); changed.setItemMeta(metadata);
        assertNotEquals(original, changed, "Fixture must change the exact stack metadata");
        player.getInventory().setItemInMainHand(changed);
        assertEquals(ItemInteractionContract.Result.STALE_SOURCE, submit(request));
        player.getInventory().setItemInMainHand(original);
        assertEquals(ItemInteractionContract.Result.ADMITTED, submit(request));
        assertEquals(1, player.getInventory().getItemInMainHand().getAmount());
    }

    @Test void expiredOrRetiredGenerationCannotCommitEvenWhenTheSamePlanReturns() {
        var request = interact();
        tick.set(41);
        assertEquals(ItemInteractionContract.Result.STALE_SOURCE, submit(request));
        request = interact();
        var original = active.snapshot();
        active.activate(ContentPlan.empty("retired", ContentRuntimeFixture.PRESENTATION_HASH));
        active.activate(original);
        assertEquals(ItemInteractionContract.Result.STALE_SOURCE, submit(request));
        assertEquals(2, player.getInventory().getItemInMainHand().getAmount());
    }

    @Test void permanentlyRetiringAnItemRefusesResolutionWithoutTouchingTheCarriedStack() {
        var held = player.getInventory().getItemInMainHand();
        String instanceBefore = held.getItemMeta().getPersistentDataContainer()
            .get(org.bukkit.NamespacedKey.fromString("theatron:item_instance"), org.bukkit.persistence.PersistentDataType.STRING);
        int amountBefore = held.getAmount();
        var request = interact();

        // Permanent retirement: unlike the generation-cycling test above, this plan is never
        // reactivated. Custom resolution must refuse safely; the carried stack is native Minecraft
        // state and nothing here may rewrite or clear it.
        active.activate(ContentPlan.empty("retired-forever", ContentRuntimeFixture.PRESENTATION_HASH));
        assertEquals(ItemInteractionContract.Result.STALE_SOURCE, submit(request));

        var stillHeld = player.getInventory().getItemInMainHand();
        assertEquals(amountBefore, stillHeld.getAmount(), "retirement must not mutate the carried stack");
        assertEquals(instanceBefore, stillHeld.getItemMeta().getPersistentDataContainer()
            .get(org.bukkit.NamespacedKey.fromString("theatron:item_instance"), org.bukkit.persistence.PersistentDataType.STRING),
            "retirement must not delete or rewrite an existing instance's identity");
    }

    @Test void logoutInvalidatesSourcesAndResetsVolatileCooldowns() {
        var request = interact();
        assertEquals(ItemInteractionContract.Result.ADMITTED, submit(request));
        tick.incrementAndGet();
        var pending = interact();
        MockBukkit.getMock().getPluginManager().callEvent(new org.bukkit.event.player.PlayerQuitEvent(player,
            net.kyori.adventure.text.Component.empty()));
        assertEquals(ItemInteractionContract.Result.STALE_SOURCE, submit(pending));
        tick.incrementAndGet();
        assertEquals(ItemInteractionContract.Result.ADMITTED, submit(interact()));
        assertTrue(player.getInventory().getItemInMainHand().getType().isAir());
        runtime.close();
        assertThrows(IllegalStateException.class, () -> submit(pending));
    }

    @Test void worldChangeInvalidatesSourcesAndResetsVolatileCooldowns() {
        var request = interact();
        assertEquals(ItemInteractionContract.Result.ADMITTED, submit(request));
        tick.incrementAndGet();
        var pending = interact();
        MockBukkit.getMock().getPluginManager().callEvent(new org.bukkit.event.player.PlayerChangedWorldEvent(
            player, player.getWorld()));

        assertEquals(ItemInteractionContract.Result.STALE_SOURCE, submit(pending));
        assertEquals(ItemInteractionContract.Result.ADMITTED, submit(interact()));
        assertTrue(player.getInventory().getItemInMainHand().getType().isAir());
    }

    @Test void committedConsumptionIsNeverRefundedWhenTheCallerFails() {
        var request = interact();
        var completion = runtime.submit(request).getCompletion();
        assertThrows(java.util.concurrent.CompletionException.class, () -> completion.thenAccept(result -> {
            throw new IllegalStateException("program failed after commitment");
        }).toCompletableFuture().join());
        assertEquals(1, player.getInventory().getItemInMainHand().getAmount());
        assertEquals(ItemInteractionContract.Result.REPLAY, submit(request));
    }

    @Test void optionalConsumptionLeavesTheExactStackUntouched() {
        var current = active.snapshot();
        var item = current.items().get(KEY);
        var bound = new ContentPlan.ItemDefinition(item.key(), item.carrierMaterial(), item.presentation(), item.components(),
            item.capabilities(), item.persistentData(),
            List.of(new ContentPlan.InteractionBinding("use", Optional.empty(), 0, false)));
        runtime.replaceContent(new ContentPlan(current.acquiredDeploymentId(), current.presentationInputHash(), Map.of(KEY, bound), Map.of(), current.interactionPrograms()));
        runtime.afterPublication();
        var original = player.getInventory().getItemInMainHand().clone();
        assertEquals(ItemInteractionContract.Result.ADMITTED, submit(interact()));
        assertEquals(original, player.getInventory().getItemInMainHand());
        tick.incrementAndGet();
        assertEquals(ItemInteractionContract.Result.ADMITTED, submit(interact()));
        assertEquals(original, player.getInventory().getItemInMainHand());
    }

    @Test void sourceBudgetRefusesFurtherTicketsAndReleasesExpiredCapacity() {
        var world = MockBukkit.getMock().addSimpleWorld("source-budget");
        for (int index = 0; index < 1025; index++) {
            tick.set(index / 256);
            var block = world.getBlockAt(index, 64, 0);
            var event = new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK, player.getInventory().getItemInMainHand(),
                block, BlockFace.UP, EquipmentSlot.HAND);
            event.setUseItemInHand(Event.Result.ALLOW); event.setUseInteractedBlock(Event.Result.ALLOW);
            MockBukkit.getMock().getPluginManager().callEvent(event);
        }
        assertEquals(1025, observed.size());
        assertTrue(observed.get(1023).sourceId().isPresent());
        assertTrue(observed.get(1024).sourceId().isEmpty());
        assertEquals(2, player.getInventory().getItemInMainHand().getAmount());
        tick.set(45);
        assertEquals(ItemInteractionContract.Result.ADMITTED, submit(interact()));
    }

    @Test void acceptedMeleeProducesOneLeftEntityAdmissionEvenWithZeroDamage() {
        var victim = MockBukkit.getMock().addPlayer();
        var event = new org.bukkit.event.entity.EntityDamageByEntityEvent(player, victim,
            org.bukkit.event.entity.EntityDamageEvent.DamageCause.ENTITY_ATTACK, 0);
        runtime.onHit(event); runtime.onHit(event);
        assertEquals(1, observed.size());
        var occurrence = observed.getFirst();
        assertEquals(ItemEventsContract.Button.LEFT, occurrence.button().orElseThrow());
        assertEquals(victim.getUniqueId(), assertInstanceOf(ItemEventsContract.Entity.class,
            occurrence.target().orElseThrow()).entityId());
        assertEquals(ItemInteractionContract.Result.ADMITTED, submit(new ItemInteractionContract.Request(
            player.getUniqueId(), ITEM, "use", occurrence.sourceId().orElseThrow())));
        assertEquals(1, player.getInventory().getItemInMainHand().getAmount());
    }

    @Test void offhandAdmissionConsumesOnlyCapturedHandAndRejectsItsMutation() {
        player.getInventory().setItemInOffHand(active.createItem(KEY, 3));
        var main = player.getInventory().getItemInMainHand().clone();
        var event = new PlayerInteractEvent(player, Action.RIGHT_CLICK_AIR, player.getInventory().getItemInOffHand(),
            null, BlockFace.SELF, EquipmentSlot.OFF_HAND);
        event.setUseItemInHand(Event.Result.ALLOW);
        MockBukkit.getMock().getPluginManager().callEvent(event);
        assertEquals(1, observed.size());
        var occurrence = observed.getFirst();
        assertEquals(ItemEventsContract.Slot.OFF_HAND, occurrence.slot().orElseThrow());
        var request = new ItemInteractionContract.Request(player.getUniqueId(), ITEM, "use", occurrence.sourceId().orElseThrow());
        player.getInventory().setItemInOffHand(active.createItem(KEY, 2));
        assertEquals(ItemInteractionContract.Result.STALE_SOURCE, submit(request));
        player.getInventory().setItemInOffHand(active.createItem(KEY, 3));
        player.getInventory().setHeldItemSlot(1);
        assertEquals(ItemInteractionContract.Result.ADMITTED, submit(request));
        assertEquals(2, player.getInventory().getItemInOffHand().getAmount());
        assertEquals(main, player.getInventory().getItem(0));
    }

    @Test void deniedEventsCreateNoSourceButAcceptedLeftClicksCanCommit() {
        var event = new PlayerInteractEvent(player, Action.RIGHT_CLICK_AIR, player.getInventory().getItemInMainHand(),
            null, BlockFace.SELF, EquipmentSlot.HAND);
        event.setUseItemInHand(Event.Result.DENY);
        MockBukkit.getMock().getPluginManager().callEvent(event);
        assertTrue(observed.isEmpty());
        var left = new PlayerInteractEvent(player, Action.LEFT_CLICK_AIR, player.getInventory().getItemInMainHand(),
            null, BlockFace.SELF, EquipmentSlot.HAND);
        left.setUseItemInHand(Event.Result.ALLOW);
        MockBukkit.getMock().getPluginManager().callEvent(left);
        assertEquals(ItemInteractionContract.Result.ADMITTED, submit(new ItemInteractionContract.Request(
            player.getUniqueId(), ITEM, "use", observed.getLast().sourceId().orElseThrow())));
        assertEquals(1, player.getInventory().getItemInMainHand().getAmount());
    }

    @Test void verifiedProgramChecksStoryBeforeAdmissionAndMessagesOnlyAfterConsumption() throws Exception {
        verifiedProgram(Retirement.NONE);
    }

    @Test void verifiedProgramCannotConsumeAfterPermissionProviderRevokesItsContract() throws Exception {
        verifiedProgram(Retirement.PROVIDER);
    }

    @Test void verifiedProgramCannotConsumeAfterPermissionProviderClosesItsProgram() throws Exception {
        verifiedProgram(Retirement.PROGRAM);
    }

    @Test void publishedProgramsAndPoliciesReplaceAndCompensateTogether() throws Exception {
        verifiedProgram(Retirement.PUBLICATION);
    }

    @Test void nativeBindingCannotReenterUntilEverySuspendedBranchCompletes() throws Exception {
        verifiedProgram(Retirement.REENTRY);
    }

    @Test void worldChangeCancelsSuspendedBindingAndAllowsFreshInvocation() throws Exception {
        verifiedProgram(Retirement.WORLD_PENDING);
    }

    @Test void invocationProviderLossCancelsSuspendedBindingWithoutReplay() throws Exception {
        verifiedProgram(Retirement.PROVIDER_PENDING);
    }

    @Test void publicationReplacementRetiresSuspendedBindingBeforeNewPolicyRuns() throws Exception {
        verifiedProgram(Retirement.REPLACE_PENDING);
    }

    @Test void failedSiblingDoesNotReleaseExclusionWhileAnotherBranchWaits() throws Exception {
        verifiedProgram(Retirement.FAILED_BRANCH);
    }

    private enum Retirement {
        NONE, PROVIDER, PROGRAM, PUBLICATION, REENTRY, WORLD_PENDING, PROVIDER_PENDING, REPLACE_PENDING, FAILED_BRANCH;
        boolean suspendedProgram() {
            return switch (this) {
                case REENTRY, WORLD_PENDING, PROVIDER_PENDING, REPLACE_PENDING, FAILED_BRANCH -> true;
                default -> false;
            };
        }
    }

    private void verifiedProgram(Retirement retirement) throws Exception {
        if (retirement == Retirement.PROVIDER || retirement == Retirement.PROGRAM) {
            var current = active.snapshot();
            var item = current.items().get(KEY);
            var secured = new ContentPlan.ItemDefinition(item.key(), item.carrierMaterial(), item.presentation(), item.components(),
                item.capabilities(), item.persistentData(),
                List.of(new ContentPlan.InteractionBinding("use", Optional.of("items.use"), 20, true)));
            runtime.replaceContent(new ContentPlan(current.acquiredDeploymentId(), current.presentationInputHash(), Map.of(KEY, secured), Map.of(), current.interactionPrograms()));
            runtime.afterPublication();
            player = org.mockito.Mockito.spy(new PlayerMock(MockBukkit.getMock(), "HostPermissionReentry"));
            MockBukkit.getMock().addPlayer(player);
            player.getInventory().setItemInMainHand(active.createItem(KEY, 2));
        }
        var plugin = MockBukkit.createMockPlugin();
        var unlocked = new java.util.concurrent.atomic.AtomicBoolean(false);
        var messages = new ArrayList<String>();
        try (var modules = new com.apeyron.theatron.plugin.module.ModuleManager(plugin, ignored -> {})) {
            modules.provideCapability(com.apeyron.theatron.api.content.ItemReadContract.CAPABILITY, runtime);
            modules.provideCapability(com.apeyron.theatron.api.content.ItemCooldownContract.CAPABILITY, runtime);
            modules.provideCapability(com.apeyron.theatron.api.content.ItemProjectileContract.CAPABILITY, runtime);
            modules.provideCapability(com.apeyron.theatron.api.content.ItemInventoryContract.CAPABILITY, runtime);
            modules.provideCapability(com.apeyron.theatron.api.content.ItemChargeContract.CAPABILITY, runtime);
            modules.provideCapability(com.apeyron.theatron.api.content.ItemExperienceContract.CAPABILITY, runtime);
            modules.provideCapability(com.apeyron.theatron.api.player.PlayerReadContract.CAPABILITY,
                new com.apeyron.theatron.api.player.PlayerReadContract() {
                    @Override public boolean hasPermission(java.util.UUID actor, String permission) {
                        throw new AssertionError("Unexpected Player permission query");
                    }
                    @Override public double health(java.util.UUID actor) {
                        throw new AssertionError("Unexpected Player health query");
                    }
                    @Override public String name(java.util.UUID actor) {
                        throw new AssertionError("Unexpected Player name query");
                    }
                });
            modules.provideCapability(ItemEventsContract.CAPABILITY, runtime);
            modules.provideCapability(com.apeyron.theatron.api.content.CustomBlockEventsContract.CAPABILITY, StatefulContentFixture.unusedCustomBlockEvents());
            modules.provideCapability(com.apeyron.theatron.api.content.FurnitureEventsContract.CAPABILITY, StatefulContentFixture.unusedFurnitureEvents());
            var interactionProvider = modules.provideCapability(ItemInteractionContract.CAPABILITY, runtime);
            modules.provideCapability(com.apeyron.theatron.api.player.PlayerEffectsContract.CAPABILITY, request -> {
                throw new AssertionError("Unexpected player mutation");
            });
            modules.provideCapability(com.apeyron.theatron.api.story.StoryExtensionContract.CAPABILITY, (actor, reference) -> {
                assertEquals(player.getUniqueId(), actor);
                assertEquals("story:unlocked", reference.key());
                return new com.apeyron.theatron.api.story.StoryValues.ValueSnapshot(
                    new com.apeyron.theatron.api.story.StoryValues.BooleanValue(unlocked.get()), 1);
            });
            modules.provideCapability(com.apeyron.theatron.api.story.StoryExternalContract.CAPABILITY, (actor, reference) -> {
                throw new AssertionError("Unexpected external read");
            });
            modules.provideCapability(com.apeyron.theatron.api.story.StoryWriteContract.CAPABILITY, request -> {
                throw new AssertionError("Unexpected Story mutation");
            });
            modules.provideCapability(com.apeyron.theatron.api.flow.GameplayEventSink.CAPABILITY, occurrence -> {});
            modules.provideCapability(com.apeyron.theatron.api.flow.FlowExtensionContract.CAPABILITY,
                new com.apeyron.theatron.api.flow.FlowExtensionContract() {
                    @Override public com.apeyron.theatron.api.Registration onJoin(java.util.function.BiConsumer<java.util.UUID, String> listener) { return () -> {}; }
                    @Override public void message(java.util.UUID actor, String message) {
                        assertEquals(player.getUniqueId(), actor);
                        assertEquals(active.snapshot().items().get(KEY).interactionBindings().get(0).consumeOne() ? 1 : 2,
                            player.getInventory().getItemInMainHand().getAmount());
                        var occurrence = observed.getLast();
                        if (!retirement.suspendedProgram())
                            assertEquals(ItemInteractionContract.Result.REPLAY, submit(new ItemInteractionContract.Request(actor, ITEM, "use", occurrence.sourceId().orElseThrow())));
                        if (retirement == Retirement.FAILED_BRANCH && message.equals("Committed"))
                            throw new IllegalStateException("Expected short-branch failure");
                        messages.add(message);
                    }
                });
            try (var coordinator = new com.apeyron.theatron.plugin.extensions.ExtensionCoordinator(plugin, modules,
                System.getProperty("theatron.target"), Integer.parseInt(System.getProperty("theatron.javaRelease")))) {
                var artifacts = new ArrayList<com.apeyron.theatron.extensions.sdk.host.ArtifactRequest>();
                for (String name : List.of("item", "player", "story", "logic", "gameplay")) artifacts.add(new com.apeyron.theatron.extensions.sdk.host.ArtifactRequest(
                    java.nio.file.Path.of(System.getProperty("theatron." + name + "Jar")),
                    com.google.gson.JsonParser.parseString(java.nio.file.Files.readString(java.nio.file.Path.of(System.getProperty("theatron." + name + "Release")))).getAsJsonObject()));
                var activation = coordinator.activate(1, artifacts);
                long deadline = System.nanoTime() + java.time.Duration.ofSeconds(10).toNanos();
                while (!activation.isDone() && System.nanoTime() < deadline) {
                    MockBukkit.getMock().getScheduler().performOneTick();
                    Thread.sleep(1);
                }
                assertTrue(activation.isDone(), "Verified artifact admission must complete");
                var host = activation.join();
                var entries = new java.util.HashMap<String, com.google.gson.JsonObject>();
                coordinator.publicationSnapshot().artifacts().forEach(artifact -> artifact.manifest().getAsJsonArray("entries")
                    .forEach(entry -> entries.put(entry.getAsJsonObject().get("id").getAsString(), entry.getAsJsonObject())));
                var graph = com.google.gson.JsonParser.parseString("""
                    {"protocol":1,"scope":"player","executionOrder":["click","branch","use","message"],"nodes":[
                      {"id":"click","entryId":"theatron:item.interact","configuration":{"item":{"kind":"theatron:item","key":"theatron:lightning_sword"}},"execution":[{"output":"out","node":"branch","input":"in"}],"inputs":[]},
                      {"id":"flag","entryId":"theatron:story.boolean","configuration":{"variable":{"kind":"theatron:variable.boolean","key":"story:unlocked"}},"execution":[],"inputs":[]},
                      {"id":"branch","entryId":"theatron:logic.branch","configuration":{},"execution":[{"output":"yes","node":"use","input":"in"}],"inputs":[{"context":"theatron:logic.value","node":"flag","output":"result"}]},
                      {"id":"use","entryId":"theatron:item.use","configuration":{"item":{"kind":"theatron:item","key":"theatron:lightning_sword"},"bindingId":"use"},"execution":[{"output":"out","node":"message","input":"in"}],"inputs":[{"context":"theatron:item.details","node":"click","output":"details"}]},
                      {"id":"message","entryId":"theatron:player.message","configuration":{"message":"Committed"},"execution":[],"inputs":[]}
                    ]}
                    """).getAsJsonObject();
                if (retirement.suspendedProgram()) {
                    graph.getAsJsonArray("nodes").get(3).getAsJsonObject().add("execution", com.google.gson.JsonParser.parseString("""
                        [{"output":"out","node":"waitLong","input":"in"},{"output":"out","node":"waitShort","input":"in"}]
                        """));
                    for (var node : com.google.gson.JsonParser.parseString("""
                        [{"id":"waitShort","entryId":"theatron:gameplay.wait","configuration":{"seconds":1},"execution":[{"output":"out","node":"message","input":"in"}],"inputs":[]},
                         {"id":"waitLong","entryId":"theatron:gameplay.wait","configuration":{"seconds":3},"execution":[{"output":"out","node":"last","input":"in"}],"inputs":[]},
                         {"id":"last","entryId":"theatron:player.message","configuration":{"message":"Last"},"execution":[],"inputs":[]}]
                        """).getAsJsonArray()) graph.getAsJsonArray("nodes").add(node);
                    graph.add("executionOrder", com.google.gson.JsonParser.parseString(
                        "[\"click\",\"branch\",\"use\",\"waitLong\",\"last\",\"waitShort\",\"message\"]"));
                }
                graph.getAsJsonArray("nodes").forEach(raw -> {
                    var node = raw.getAsJsonObject(); node.addProperty("revision", 1);
                    node.addProperty("entrySha256", com.apeyron.theatron.extensions.standard.CanonicalJson.digest(entries.get(node.get("entryId").getAsString())));
                });
                if (retirement == Retirement.PUBLICATION || retirement.suspendedProgram()) {
                    verifyPublicationTransitions(modules, coordinator, graph, messages, retirement);
                    return;
                }
                var program = host.prepareGraph("item-use", graph);
                program.stage(); program.activate();
                if (retirement != Retirement.NONE) {
                    var permissionCalls = new AtomicInteger();
                    org.mockito.Mockito.doAnswer(invocation -> {
                        permissionCalls.incrementAndGet();
                        if (retirement == Retirement.PROVIDER) interactionProvider.close();
                        else program.close();
                        return true;
                    }).when(player).hasPermission("items.use");
                    unlocked.set(true);
                    var request = interact();
                    MockBukkit.getMock().getScheduler().performTicks(10);
                    assertEquals(1, permissionCalls.get());
                    assertEquals(retirement != Retirement.PROVIDER, host.getActive());
                    assertTrue(messages.isEmpty());
                    assertEquals(2, player.getInventory().getItemInMainHand().getAmount());
                    org.mockito.Mockito.doReturn(true).when(player).hasPermission("items.use");
                    // A trusted module caller can still admit the unchanged source: no replay/cooldown was committed.
                    assertEquals(ItemInteractionContract.Result.ADMITTED, submit(request));
                    assertEquals(1, player.getInventory().getItemInMainHand().getAmount());
                    return;
                }
                interact(); MockBukkit.getMock().getScheduler().performTicks(10);
                assertTrue(messages.isEmpty()); assertEquals(2, player.getInventory().getItemInMainHand().getAmount());
                unlocked.set(true); tick.incrementAndGet();
                interact(); MockBukkit.getMock().getScheduler().performTicks(10);
                assertEquals(List.of("Committed"), messages);
                program.close();
                tick.incrementAndGet(); interact(); MockBukkit.getMock().getScheduler().performTicks(10);
                assertEquals(List.of("Committed"), messages);
                assertEquals(1, player.getInventory().getItemInMainHand().getAmount());
                interactionProvider.close();
                assertFalse(host.getActive());
            }
        }
    }

    private static final class DamageTrackingPlayer extends PlayerMock {
        private int damageCalls;

        private DamageTrackingPlayer(org.mockbukkit.mockbukkit.ServerMock server, String name) {
            super(server, name);
        }

        @Override public org.bukkit.inventory.ItemStack damageItemStack(org.bukkit.inventory.ItemStack stack, int amount) {
            damageCalls++;
            return stack;
        }
    }

    private void verifyPublicationTransitions(com.apeyron.theatron.plugin.module.ModuleManager modules,
        com.apeyron.theatron.plugin.extensions.ExtensionCoordinator coordinator, com.google.gson.JsonObject graph,
        List<String> messages, Retirement retirement) throws Exception {
        try (var deployments = new ContentDeploymentRuntime(new OwnedContentDeploymentFactory(
            new BukkitContentRecipePlatform(StatefulContentFixture.items()), StatefulContentFixture.inertMechanics()), runtime::replaceContent)) {
            var main = new com.apeyron.theatron.api.MainThread() {
                @Override public void execute(Runnable task) { task.run(); }
                @Override public com.apeyron.theatron.api.Registration later(long delay, Runnable task) { throw new UnsupportedOperationException(); }
                @Override public com.apeyron.theatron.api.Registration repeating(long delay, long period, Runnable task) {
                    throw new UnsupportedOperationException();
                }
            };
            var registry = modules.runtimeMaterializers();
            runtime.bindProgramHost(modules.findCapability(com.apeyron.theatron.api.flow.FlowInvocationContract.CAPABILITY).orElseThrow(), main);
            registry.register("content", new ContentRuntimeMaterializer(main, deployments,
                ContentRuntimeFixture::resolveTag, runtime::afterPublication, () -> {}));
            boolean reentry = retirement.suspendedProgram();
            var previous = ItemPublicationFixture.snapshot(coordinator, graph, "item-publication-a", true, "Committed", reentry ? 0 : 20);
            var replacement = ItemPublicationFixture.snapshot(coordinator, graph, "item-publication-b", false, "Replacement");
            var first = preparePublication(registry, previous);
            for (var part : first) part.apply();
            for (var part : first) part.publish();
            com.apeyron.theatron.api.runtime.RuntimePublicationGate.publish(() -> {
                for (var part : first) part.finalizePublication();
            });
            for (var part : first) part.afterPublish();
            if (reentry) {
                if (retirement == Retirement.WORLD_PENDING || retirement == Retirement.PROVIDER_PENDING || retirement == Retirement.REPLACE_PENDING) {
                    tick.addAndGet(100); interact();
                    MockBukkit.getMock().getScheduler().performTicks(10);
                    assertEquals(1, player.getInventory().getItemInMainHand().getAmount());
                    if (retirement == Retirement.WORLD_PENDING)
                        runtime.onWorldChange(new org.bukkit.event.player.PlayerChangedWorldEvent(player, player.getWorld()));
                    else if (retirement == Retirement.PROVIDER_PENDING) runtime.bindProgramHost(null, main);
                    else {
                        var changed = ItemPublicationFixture.snapshot(coordinator, graph, "item-publication-c", false, "Committed", 0);
                        var parts = preparePublication(registry, changed);
                        for (var part : parts) part.apply();
                        for (var part : parts) part.publish();
                        com.apeyron.theatron.api.runtime.RuntimePublicationGate.publish(() -> {
                            for (var part : parts) part.finalizePublication();
                        });
                        for (var part : parts) part.afterPublish();
                    }
                    MockBukkit.getMock().getScheduler().performTicks(80);
                    assertTrue(messages.isEmpty(), "Retired waits must not emit their later actions");
                    if (retirement == Retirement.PROVIDER_PENDING)
                        runtime.bindProgramHost(modules.findCapability(com.apeyron.theatron.api.flow.FlowInvocationContract.CAPABILITY).orElseThrow(), main);
                }
                int remainder = active.snapshot().items().get(KEY).interactionBindings().getFirst().consumeOne() ? 1 : 2;
                boolean failedBranch = retirement == Retirement.FAILED_BRANCH;
                for (int run = 0; run < 2; run++) {
                    player.getInventory().setItemInMainHand(active.createItem(KEY, 2));
                    tick.addAndGet(100); interact();
                    MockBukkit.getMock().getScheduler().performTicks(10);
                    assertEquals(remainder, player.getInventory().getItemInMainHand().getAmount());
                    tick.incrementAndGet(); interact();
                    MockBukkit.getMock().getScheduler().performTicks(25);
                    assertEquals(failedBranch ? run : run * 2 + 1, messages.size(), "Short branch completes without releasing whole invocation");
                    tick.incrementAndGet(); interact();
                    MockBukkit.getMock().getScheduler().performTicks(40);
                    var expected = failedBranch ? (run == 0 ? List.of("Last") : List.of("Last", "Last"))
                        : (run == 0 ? List.of("Committed", "Last") : List.of("Committed", "Last", "Committed", "Last"));
                    assertEquals(expected, messages);
                    assertEquals(remainder, player.getInventory().getItemInMainHand().getAmount(), "Pending binding must not consume again");
                }
                assertEquals(0, coordinator.current().orElseThrow().getSubscriptionCount(), "Portable Item graphs must not also subscribe directly");
                return;
            }
            assertPublicationInteraction(messages, "Committed", 1);
            var next = preparePublication(registry, replacement);
            for (var part : next) part.apply();
            for (var part : next) part.publish();
            for (var part : next) part.awaitDurability();
            assertPublicationInteraction(messages, "Committed", 1);
            com.apeyron.theatron.api.runtime.RuntimePublicationGate.publish(() -> {
                for (var part : next) part.finalizePublication();
            });
            com.apeyron.theatron.api.runtime.RuntimePublicationGate.publish(() -> {
                for (int index = next.size() - 1; index >= 0; index--) next.get(index).compensate(previous);
            });
            for (var part : next) part.afterPublish();
            assertPublicationInteraction(messages, "Committed", 1);
            var successful = preparePublication(registry, replacement);
            for (var part : successful) part.apply();
            for (var part : successful) part.publish();
            for (var part : successful) part.awaitDurability();
            com.apeyron.theatron.api.runtime.RuntimePublicationGate.publish(() -> {
                for (var part : successful) part.finalizePublication();
            });
            for (var part : successful) part.afterPublish();
            assertPublicationInteraction(messages, "Replacement", 2);

            // Keep the formerly active stack in hand: removing the deployment must retire
            // both its identity and its listener, not merely stop future grants.
            int messagesBeforeRemoval = messages.size();
            int observationsBeforeRemoval = observed.size();
            var empty = new com.apeyron.theatron.plugin.runtime.RuntimeSnapshot(2,
                List.of(), List.of(), List.of(), "e".repeat(64),
                com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.verified(
                    "item-publication-removed", "e".repeat(64),
                    replacement.materializationContext().exactTarget(), ContentRuntimeFixture.PRESENTATION_HASH,
                    ContentRuntimeFixture.context().resourcePack().orElseThrow()));
            var removal = preparePublication(registry, empty);
            for (var part : removal) part.apply();
            for (var part : removal) part.publish();
            for (var part : removal) part.awaitDurability();
            com.apeyron.theatron.api.runtime.RuntimePublicationGate.publish(() -> {
                for (var part : removal) part.finalizePublication();
            });
            for (var part : removal) part.afterPublish();
            assertTrue(active.itemKeys().isEmpty());
            tick.addAndGet(100);
            interact(); MockBukkit.getMock().getScheduler().performTicks(10);
            assertEquals(messagesBeforeRemoval, messages.size(), "Removed programs must not run for retained stacks");
            assertEquals(observationsBeforeRemoval, observed.size(), "Removed Items must not emit interactions");
            assertEquals(2, player.getInventory().getItemInMainHand().getAmount());
        }
    }

    private List<com.apeyron.theatron.plugin.runtime.PreparedRuntimeModule> preparePublication(
        com.apeyron.theatron.plugin.runtime.RuntimeMaterializerRegistryImpl registry,
        com.apeyron.theatron.plugin.runtime.RuntimeSnapshot snapshot) throws Exception {
        var result = new ArrayList<com.apeyron.theatron.plugin.runtime.PreparedRuntimeModule>();
        registry.requireSupportFor(snapshot);
        for (var adapter : registry.activationAdapters()) result.add(adapter.prepare(snapshot));
        return result;
    }

    private void assertPublicationInteraction(List<String> messages, String expected, int remaining) {
        int before = messages.size();
        int observationsBefore = observed.size();
        tick.addAndGet(100);
        player.getInventory().setItemInMainHand(active.createItem(KEY, 2));
        interact(); MockBukkit.getMock().getScheduler().performTicks(10);
        assertEquals(observationsBefore + 1, observed.size(), "Content must emit the current interaction");
        assertEquals(active.activeDeploymentId(), observed.getLast().item().deploymentId());
        assertEquals(before + 1, messages.size(), "Exactly one publication must admit the occurrence");
        assertEquals(expected, messages.getLast());
        assertEquals(remaining, player.getInventory().getItemInMainHand().getAmount());
    }

    private ItemInteractionContract.Result submit(ItemInteractionContract.Request request) {
        return runtime.submit(request).getCompletion().toCompletableFuture().join();
    }

    @Test void verifiedGraphSpendsChargesFromTheObservedStackAndConsumesTheInstanceOnExhaustion() throws Exception {
        replaceChargedBinding(ContentPlan.ChargeExhaustion.CONSUME);
        player.getInventory().setItemInMainHand(chargedHeldItem(2));
        var messages = chargeGraph(false, () -> {
            interact(); MockBukkit.getMock().getScheduler().performTicks(10);
            assertEquals(1, heldCharges());
            tick.incrementAndGet(); interact(); MockBukkit.getMock().getScheduler().performTicks(10);
            assertTrue(player.getInventory().getItemInMainHand().getType().isAir(), "the last charge consumes the instance");
        });
        assertEquals(List.of("cast", "cast"), messages);
    }

    @Test void verifiedGraphCannotSpendFromAnotherSlotOrAReplacementStackAfterAWait() throws Exception {
        for (boolean replaceStack : List.of(false, true)) {
            replaceChargedBinding(ContentPlan.ChargeExhaustion.INERT);
            player.getInventory().setHeldItemSlot(0);
            player.getInventory().setItemInMainHand(chargedHeldItem(2));
            var messages = chargeGraph(true, () -> {
                tick.incrementAndGet(); interact();
                MockBukkit.getMock().getScheduler().performTicks(5);
                // A byte-identical stack is indistinguishable without instance state, so the
                // replacement differs in its charge count.
                if (replaceStack) player.getInventory().setItem(0, chargedHeldItem(3));
                else {
                    player.getInventory().setItem(1, chargedHeldItem(2));
                    player.getInventory().setHeldItemSlot(1);
                }
                MockBukkit.getMock().getScheduler().performTicks(40);
                var expected = replaceStack ? Map.of(0, 3) : Map.of(0, 2, 1, 2);
                expected.forEach((slot, charges) -> assertEquals(charges, player.getInventory().getItem(slot).getItemMeta()
                    .getPersistentDataContainer().get(org.bukkit.NamespacedKey.fromString("theatron:item_charges"),
                        org.bukkit.persistence.PersistentDataType.INTEGER), "no stack is charged after the observed one left"));
            });
            assertEquals(List.of(), messages, "a stale spend refuses and nothing downstream runs");
        }
    }

    @Test void verifiedGraphCannotSpendFromALiveClonedInstanceAfterAWait() throws Exception {
        // Sprint 131's clone: a second stack with the same theatron:item_instance id, the fixture Item's own
        // instance marker, in another live player's hand. With item.use the clone's program stops at
        // admission; without it the spend's own guard must refuse, which is the case this graph exists for.
        for (boolean admit : List.of(true, false)) {
            replaceChargedBinding(ContentPlan.ChargeExhaustion.INERT);
            spends.clear();
            String instanceId = java.util.UUID.randomUUID().toString();
            var original = player;
            original.getInventory().setItemInMainHand(statefulChargedHeldItem(instanceId, 2));
            var cloneOwner = MockBukkit.getMock().addPlayer();
            cloneOwner.getInventory().setItemInMainHand(statefulChargedHeldItem(instanceId, 2));
            var messages = chargeGraph(true, admit, () -> {
                tick.incrementAndGet(); interact();
                MockBukkit.getMock().getScheduler().performTicks(5);
                player = cloneOwner; tick.incrementAndGet(); interact();
                player = original;
                MockBukkit.getMock().getScheduler().performTicks(40);
                assertEquals(1, chargesHeldBy(original), "the original holder's program spends its own instance once");
                assertEquals(2, chargesHeldBy(cloneOwner), "the clone's program changes nothing");
            });
            assertEquals(List.of("cast"), messages, "only the original holder's program reaches its message");
            assertEquals(admit ? List.of(original.getUniqueId()) : List.of(original.getUniqueId(), cloneOwner.getUniqueId()),
                spends, admit ? "admission stops the clone before the spend" : "the clone's spend is asked and refused");
            cloneOwner.getInventory().clear();
        }
    }

    private void replaceChargedBinding(ContentPlan.ChargeExhaustion exhaustion) {
        var current = active.snapshot();
        var item = current.items().get(KEY);
        var charged = new ContentPlan.ItemDefinition(item.key(), item.carrierMaterial(), item.presentation(), item.components(),
            List.of(new ContentPlan.ChargeCapability("theatron:charges", 2, exhaustion)), item.persistentData(),
            List.of(new ContentPlan.InteractionBinding("use", Optional.empty(), 0, false)));
        runtime.replaceContent(new ContentPlan(current.acquiredDeploymentId(), current.presentationInputHash(), Map.of(KEY, charged),
            Map.of(), current.interactionPrograms()));
        runtime.afterPublication();
    }

    private interface Scenario { void run() throws Exception; }

    private List<String> chargeGraph(boolean wait, Scenario scenario) throws Exception {
        return chargeGraph(wait, true, scenario);
    }

    /**
     * Item interact → admitted use (unless {@code admit} is false) → optional one-second wait → spend one
     * charge → message. A message from any player but the scenario's current one is tagged with its actor.
     */
    private List<String> chargeGraph(boolean wait, boolean admit, Scenario scenario) throws Exception {
        var plugin = MockBukkit.createMockPlugin();
        var messages = new ArrayList<String>();
        try (var modules = new com.apeyron.theatron.plugin.module.ModuleManager(plugin, ignored -> {})) {
            modules.provideCapability(com.apeyron.theatron.api.content.ItemReadContract.CAPABILITY, runtime);
            modules.provideCapability(com.apeyron.theatron.api.content.ItemCooldownContract.CAPABILITY, runtime);
            modules.provideCapability(com.apeyron.theatron.api.content.ItemProjectileContract.CAPABILITY, runtime);
            modules.provideCapability(com.apeyron.theatron.api.content.ItemInventoryContract.CAPABILITY, runtime);
            modules.provideCapability(com.apeyron.theatron.api.content.ItemChargeContract.CAPABILITY, request -> {
                spends.add(request.playerId());
                return runtime.mutate(request);
            });
            modules.provideCapability(com.apeyron.theatron.api.content.ItemExperienceContract.CAPABILITY, runtime);
            modules.provideCapability(ItemEventsContract.CAPABILITY, runtime);
            modules.provideCapability(com.apeyron.theatron.api.content.CustomBlockEventsContract.CAPABILITY, StatefulContentFixture.unusedCustomBlockEvents());
            modules.provideCapability(com.apeyron.theatron.api.content.FurnitureEventsContract.CAPABILITY, StatefulContentFixture.unusedFurnitureEvents());
            modules.provideCapability(ItemInteractionContract.CAPABILITY, runtime);
            modules.provideCapability(com.apeyron.theatron.api.player.PlayerReadContract.CAPABILITY,
                new com.apeyron.theatron.api.player.PlayerReadContract() {
                    @Override public boolean hasPermission(java.util.UUID actor, String permission) { throw new AssertionError("Unexpected permission query"); }
                    @Override public double health(java.util.UUID actor) { throw new AssertionError("Unexpected health query"); }
                    @Override public String name(java.util.UUID actor) { throw new AssertionError("Unexpected name query"); }
                });
            modules.provideCapability(com.apeyron.theatron.api.player.PlayerEffectsContract.CAPABILITY, request -> {
                throw new AssertionError("Unexpected player mutation");
            });
            modules.provideCapability(com.apeyron.theatron.api.flow.GameplayEventSink.CAPABILITY, occurrence -> {});
            modules.provideCapability(com.apeyron.theatron.api.flow.FlowExtensionContract.CAPABILITY,
                new com.apeyron.theatron.api.flow.FlowExtensionContract() {
                    @Override public com.apeyron.theatron.api.Registration onJoin(java.util.function.BiConsumer<java.util.UUID, String> listener) { return () -> {}; }
                    @Override public void message(java.util.UUID actor, String message) {
                        // Recorded rather than asserted here: an assertion thrown into the host is a failed
                        // node, not a failed test.
                        messages.add(actor.equals(player.getUniqueId()) ? message : actor + ":" + message);
                    }
                });
            try (var coordinator = new com.apeyron.theatron.plugin.extensions.ExtensionCoordinator(plugin, modules,
                System.getProperty("theatron.target"), Integer.parseInt(System.getProperty("theatron.javaRelease")))) {
                var artifacts = new ArrayList<com.apeyron.theatron.extensions.sdk.host.ArtifactRequest>();
                for (String name : List.of("item", "player", "gameplay")) artifacts.add(new com.apeyron.theatron.extensions.sdk.host.ArtifactRequest(
                    java.nio.file.Path.of(System.getProperty("theatron." + name + "Jar")),
                    com.google.gson.JsonParser.parseString(java.nio.file.Files.readString(java.nio.file.Path.of(System.getProperty("theatron." + name + "Release")))).getAsJsonObject()));
                var activation = coordinator.activate(1, artifacts);
                long deadline = System.nanoTime() + java.time.Duration.ofSeconds(10).toNanos();
                while (!activation.isDone() && System.nanoTime() < deadline) {
                    MockBukkit.getMock().getScheduler().performOneTick();
                    Thread.sleep(1);
                }
                assertTrue(activation.isDone(), "Verified artifact admission must complete");
                var host = activation.join();
                var entries = new java.util.HashMap<String, com.google.gson.JsonObject>();
                coordinator.publicationSnapshot().artifacts().forEach(artifact -> artifact.manifest().getAsJsonArray("entries")
                    .forEach(entry -> entries.put(entry.getAsJsonObject().get("id").getAsString(), entry.getAsJsonObject())));
                String item = "{\"kind\":\"theatron:item\",\"key\":\"" + KEY + "\"}";
                String afterUse = wait ? "wait" : "spend";
                String useNode = admit ? """
                    {"id":"use","entryId":"theatron:item.use","configuration":{"item":ITEM,"bindingId":"use"},"execution":[{"output":"out","node":"%s","input":"in"}],"inputs":[{"context":"theatron:item.details","node":"click","output":"details"}]},
                    """.formatted(afterUse) : "";
                String waitNode = wait ? """
                    {"id":"wait","entryId":"theatron:gameplay.wait","configuration":{"seconds":1},"execution":[{"output":"out","node":"spend","input":"in"}],"inputs":[]},
                    """ : "";
                var graph = com.google.gson.JsonParser.parseString(("""
                    {"protocol":1,"scope":"player","executionOrder":["click",%s%s"spend","message"],"nodes":[
                      {"id":"click","entryId":"theatron:item.interact","configuration":{"item":ITEM},"execution":[{"output":"out","node":"%s","input":"in"}],"inputs":[]},
                      %s%s
                      {"id":"spend","entryId":"theatron:item.spend-charges","configuration":{"item":ITEM,"amount":1},"execution":[{"output":"out","node":"message","input":"in"}],"inputs":[{"context":"theatron:item.details","node":"click","output":"details"}]},
                      {"id":"message","entryId":"theatron:player.message","configuration":{"message":"cast"},"execution":[],"inputs":[]}
                    ]}
                    """).formatted(admit ? "\"use\"," : "", wait ? "\"wait\"," : "", admit ? "use" : afterUse, useNode, waitNode)
                    .replace("ITEM", item)).getAsJsonObject();
                graph.getAsJsonArray("nodes").forEach(raw -> {
                    var node = raw.getAsJsonObject(); node.addProperty("revision", 1);
                    node.addProperty("entrySha256", com.apeyron.theatron.extensions.standard.CanonicalJson.digest(entries.get(node.get("entryId").getAsString())));
                });
                var program = host.prepareGraph("item-charges", graph);
                program.stage(); program.activate();
                scenario.run();
                program.close();
            }
        }
        return messages;
    }

    private ItemInteractionContract.Request interact() {
        var event = new PlayerInteractEvent(player, Action.RIGHT_CLICK_AIR, player.getInventory().getItemInMainHand(),
            null, BlockFace.SELF, EquipmentSlot.HAND);
        event.setUseItemInHand(Event.Result.ALLOW);
        MockBukkit.getMock().getPluginManager().callEvent(event);
        return new ItemInteractionContract.Request(player.getUniqueId(), ITEM, "use", observed.getLast().sourceId().orElseThrow());
    }
}
