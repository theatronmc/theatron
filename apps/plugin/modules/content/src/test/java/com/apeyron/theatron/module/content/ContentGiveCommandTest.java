package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.content.ContentProvider;
import com.mojang.brigadier.CommandDispatcher;
import com.mojang.brigadier.exceptions.CommandSyntaxException;
import io.papermc.paper.command.brigadier.CommandSourceStack;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.bukkit.Material;
import org.bukkit.entity.Item;
import org.bukkit.entity.Player;
import org.bukkit.inventory.ItemStack;
import org.bukkit.persistence.PersistentDataType;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.entity.PlayerMock;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

final class ContentGiveCommandTest {
    private static final String ITEM = "theatron:token";
    private static final String DEPLOYMENT = "acq_custom_items";

    @BeforeEach
    void setUp() {
        MockBukkit.mock();
    }

    @AfterEach
    void tearDown() {
        MockBukkit.unmock();
    }

    @Test
    void grantsToExactOnlinePlayersAndSuggestsOnlyOnlinePlayersAndActiveItems() throws Exception {
        PlayerMock operator = MockBukkit.getMock().addPlayer("Operator");
        operator.setOp(true);
        PlayerMock target = MockBukkit.getMock().addPlayer("Target");
        List<ContentGrantResult> audit = new ArrayList<>();
        ContentProvider provider = provider(Set.of(ITEM));
        CommandSourceStack source = source(operator);
        CommandDispatcher<CommandSourceStack> commands = dispatcher(provider, audit);

        assertEquals(1, commands.execute("give Target " + ITEM + " 3", source));
        assertEquals(3, count(target, ITEM));
        ContentGrantResult result = audit.getFirst();
        assertEquals(ContentGrantResult.Outcome.SUCCESS, result.outcome());
        assertEquals(operator.getName(), result.sender());
        assertEquals(target.getUniqueId(), result.targetId());
        assertEquals(ITEM, result.resourceKey());
        assertEquals(3, result.requestedAmount());
        assertEquals(3, result.insertedAmount());
        assertEquals(0, result.droppedAmount());
        assertEquals(DEPLOYMENT, result.activeDeploymentId());
        assertContains(target.nextComponentMessage(), "You received a custom item");

        var targetSuggestions = commands.getCompletionSuggestions(
            commands.parse("give ", source)).get().getList();
        assertEquals(List.of("Operator", "Target"), targetSuggestions.stream()
            .map(suggestion -> suggestion.getText()).sorted().toList());

        var itemSuggestions = commands.getCompletionSuggestions(
            commands.parse("give Target ", source)).get().getList();
        assertEquals(List.of(ITEM), itemSuggestions.stream()
            .map(suggestion -> suggestion.getText()).toList());

        assertEquals(List.of("Target"), commands.getCompletionSuggestions(
            commands.parse("give ta", source)).get().getList().stream()
            .map(suggestion -> suggestion.getText()).toList());
        assertTrue(commands.getCompletionSuggestions(
            commands.parse("give Target missing", source)).get().isEmpty());
    }

    @Test
    void rejectsPermissionOfflineSelectorsUnknownItemsAndInvalidAmountsWithoutMutation() throws Exception {
        PlayerMock operator = MockBukkit.getMock().addPlayer("Operator");
        CommandSourceStack source = source(operator);
        List<ContentGrantResult> audit = new ArrayList<>();
        CommandDispatcher<CommandSourceStack> commands = dispatcher(provider(Set.of(ITEM)), audit);

        assertThrows(CommandSyntaxException.class, () -> commands.execute("give Operator " + ITEM, source));

        operator.setOp(true);
        assertEquals(1, commands.execute("give Missing " + ITEM, source));
        assertEquals(ContentGrantResult.Outcome.PLAYER_NOT_ONLINE, audit.removeFirst().outcome());
        assertEquals(0, count(operator, ITEM));

        assertEquals(1, commands.execute("give @a " + ITEM, source));
        assertEquals(ContentGrantResult.Outcome.PLAYER_NOT_ONLINE, audit.removeFirst().outcome());
        assertEquals(1, commands.execute("give " + operator.getUniqueId() + " " + ITEM, source));
        assertEquals(ContentGrantResult.Outcome.PLAYER_NOT_ONLINE, audit.removeFirst().outcome());
        assertEquals(1, commands.execute("give Operator theatron:retired", source));
        assertEquals(ContentGrantResult.Outcome.UNKNOWN_OR_INACTIVE, audit.removeFirst().outcome());
        assertEquals(1, commands.execute("give Operator " + ITEM + " 0", source));
        assertEquals(ContentGrantResult.Outcome.INVALID_AMOUNT, audit.removeFirst().outcome());
        assertEquals(1, commands.execute("give Operator " + ITEM + " -1", source));
        assertEquals(ContentGrantResult.Outcome.INVALID_AMOUNT, audit.removeFirst().outcome());
        assertEquals(1, commands.execute("give Operator " + ITEM + " 65", source));
        assertEquals(ContentGrantResult.Outcome.INVALID_AMOUNT, audit.removeFirst().outcome());
        assertEquals(1, commands.execute("give Operator " + ITEM + " nope", source));
        assertEquals(ContentGrantResult.Outcome.INVALID_AMOUNT, audit.removeFirst().outcome());
        assertEquals(0, count(operator, ITEM));
    }

    @Test
    void coversDefaultExplicitBoundaryAndNoFitAmounts() throws Exception {
        PlayerMock operator = MockBukkit.getMock().addPlayer("Operator");
        operator.setOp(true);
        PlayerMock defaultTarget = MockBukkit.getMock().addPlayer("DefaultTarget");
        PlayerMock minimumTarget = MockBukkit.getMock().addPlayer("MinimumTarget");
        PlayerMock maximumTarget = MockBukkit.getMock().addPlayer("MaximumTarget");
        PlayerMock fullTarget = MockBukkit.getMock().addPlayer("FullTarget");
        List<ContentGrantResult> audit = new ArrayList<>();
        CommandDispatcher<CommandSourceStack> commands = dispatcher(provider(Set.of(ITEM)), audit);

        assertEquals(1, commands.execute("give DefaultTarget " + ITEM, source(operator)));
        assertEquals(1, audit.removeFirst().requestedAmount());
        assertEquals(1, count(defaultTarget, ITEM));

        assertEquals(1, commands.execute("give MinimumTarget " + ITEM + " 1", source(operator)));
        assertEquals(1, audit.removeFirst().requestedAmount());
        assertEquals(1, count(minimumTarget, ITEM));

        assertEquals(1, commands.execute("give MaximumTarget " + ITEM + " 64", source(operator)));
        assertEquals(64, audit.removeFirst().requestedAmount());
        assertEquals(64, count(maximumTarget, ITEM));

        fillStorage(fullTarget, new ItemStack(Material.STONE, 64));
        assertEquals(1, commands.execute("give FullTarget " + ITEM + " 1", source(operator)));
        ContentGrantResult noFit = audit.removeFirst();
        assertEquals(0, noFit.insertedAmount());
        assertEquals(1, noFit.droppedAmount());
        assertEquals(1, dropped(fullTarget, ITEM));
    }

    @Test
    void followsVanillaOverflowAndReportsInsertedAndDroppedAmounts() throws Exception {
        PlayerMock operator = MockBukkit.getMock().addPlayer("Operator");
        operator.setOp(true);
        PlayerMock target = MockBukkit.getMock().addPlayer("Target");
        fillStorage(target, new ItemStack(Material.STONE, 64));
        target.getInventory().setItem(0, item(ITEM, 62));
        List<ContentGrantResult> audit = new ArrayList<>();
        CommandDispatcher<CommandSourceStack> commands = dispatcher(provider(Set.of(ITEM)), audit);

        assertEquals(1, commands.execute("give Target " + ITEM + " 3", source(operator)));

        ContentGrantResult result = audit.getFirst();
        assertEquals(2, result.insertedAmount());
        assertEquals(1, result.droppedAmount());
        assertEquals(3, count(target, ITEM) - 62 + dropped(target, ITEM));
        Component message = operator.nextComponentMessage();
        String plain = PlainTextComponentSerializer.plainText().serialize(message);
        assertTrue(plain.contains("Inserted: 2"));
        assertTrue(plain.contains("Dropped: 1"));
        assertNull(operator.nextComponentMessage());
    }

    @Test
    void consoleCanGrantAndSelfGrantUsesOneCombinedResponse() throws Exception {
        PlayerMock target = MockBukkit.getMock().addPlayer("Target");
        var console = mock(org.bukkit.command.ConsoleCommandSender.class);
        when(console.hasPermission("theatron.command.give")).thenReturn(true);
        when(console.getName()).thenReturn("CONSOLE");
        List<ContentGrantResult> audit = new ArrayList<>();
        CommandDispatcher<CommandSourceStack> commands = dispatcher(provider(Set.of(ITEM)), audit);

        assertEquals(1, commands.execute("give Target " + ITEM, source(console)));
        assertEquals("console", audit.getFirst().sender());
        assertEquals(1, audit.getFirst().requestedAmount());
        verify(console, atLeastOnce()).sendMessage(any(Component.class));

        audit.clear();
        PlayerMock self = MockBukkit.getMock().addPlayer("Self");
        self.setOp(true);
        assertEquals(1, commands.execute("give Self " + ITEM, source(self)));
        assertEquals(1, count(self, ITEM));
        Component selfMessage = self.nextComponentMessage();
        assertContains(selfMessage, "Custom item granted");
        assertContains(selfMessage, "Target: Self");
        assertContains(selfMessage, "Resource Key: " + ITEM);
        assertContains(selfMessage, "Requested: 1");
        assertContains(selfMessage, "Inserted: 1");
        assertContains(selfMessage, "Dropped: 0");
        assertNull(self.nextComponentMessage());
        assertEquals(1, audit.size());
    }

    private static CommandDispatcher<CommandSourceStack> dispatcher(
        ContentProvider provider,
        List<ContentGrantResult> audit
    ) {
        CommandDispatcher<CommandSourceStack> commands = new CommandDispatcher<>();
        commands.register(new ContentGiveCommand(() -> provider, audit::add).command());
        return commands;
    }

    private static CommandSourceStack source(org.bukkit.command.CommandSender sender) {
        CommandSourceStack source = mock(CommandSourceStack.class);
        when(source.getSender()).thenReturn(sender);
        return source;
    }

    private static ContentProvider provider(Set<String> keys) {
        return new ContentProvider() {
            @Override public Set<String> itemKeys() { return keys; }
            @Override public ItemStack createItem(String key, int amount) { return item(key, amount); }
            @Override public String itemKey(ItemStack stack) {
                return stack.getItemMeta().getPersistentDataContainer().get(
                    org.bukkit.NamespacedKey.fromString("theatron:content_key"), PersistentDataType.STRING);
            }
            @Override public String activeDeploymentId() { return DEPLOYMENT; }
        };
    }

    private static ItemStack item(String key, int amount) {
        ItemStack item = new ItemStack(Material.PAPER, amount);
        var meta = item.getItemMeta();
        meta.getPersistentDataContainer().set(
            org.bukkit.NamespacedKey.fromString("theatron:content_key"), PersistentDataType.STRING, key);
        item.setItemMeta(meta);
        return item;
    }

    private static int count(Player player, String key) {
        return Arrays.stream(player.getInventory().getStorageContents())
            .filter(stack -> stack != null && key.equals(new ContentItemKeyReader().read(stack)))
            .mapToInt(ItemStack::getAmount)
            .sum();
    }

    private static int dropped(Player player, String key) {
        return player.getWorld().getEntitiesByClass(Item.class).stream()
            .map(Item::getItemStack)
            .filter(stack -> key.equals(new ContentItemKeyReader().read(stack)))
            .mapToInt(ItemStack::getAmount)
            .sum();
    }

    private static void fillStorage(Player player, ItemStack filler) {
        for (int index = 0; index < player.getInventory().getSize(); index++) {
            player.getInventory().setItem(index, filler.clone());
        }
    }

    private static void assertContains(Component message, String expected) {
        assertTrue(PlainTextComponentSerializer.plainText().serialize(message).contains(expected));
    }

    private static final class ContentItemKeyReader {
        String read(ItemStack stack) {
            if (!stack.hasItemMeta()) return null;
            return stack.getItemMeta().getPersistentDataContainer().get(
                org.bukkit.NamespacedKey.fromString("theatron:content_key"), PersistentDataType.STRING);
        }
    }
}
