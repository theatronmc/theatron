package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.story.StoryValues;
import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.quest.QuestCompletionDispatcher;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.apeyron.theatron.api.story.StoryState;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import org.bukkit.entity.Player;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.World;
import org.bukkit.inventory.ItemStack;
import org.bukkit.inventory.PlayerInventory;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;

import java.nio.file.Path;
import java.sql.DriverManager;
import java.nio.file.Files;
import java.util.ArrayDeque;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.CopyOnWriteArrayList;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.assertThrows;
import com.apeyron.theatron.api.quest.QuestRewardContract;
import com.apeyron.theatron.api.quest.QuestCompletionRewardDelivery;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

final class QuestRewardRuntimeTest {
    private static final String NAMESPACE = "4e8c847b-c0f5-43e8-8662-09ce9aca80ab";
    @TempDir Path temporaryDirectory;

    @BeforeAll static void startBukkit() { MockBukkit.mock(); }
    @AfterAll static void stopBukkit() { MockBukkit.unmock(); }

    @Test
    void extensionRequestsUsePersistedPayloadAndCannotGrantAnotherPlayersReward() throws Exception {
        Path database = temporaryDirectory.resolve("extension-rewards.sqlite");
        UUID playerId = UUID.randomUUID();
        Player player = player();
        ArrayDeque<Runnable> mainThread = new ArrayDeque<>();
        var reward = new RuntimeResourceReference(QuestRewardContract.REWARD_KIND, QuestRewardContract.referenceKey("story:quest", "reward:item"));
        var quest = new RuntimeResourceReference("theatron:quest", "story:quest");
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = story(database, executor);
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, mainThread::addLast,
                error -> { throw new AssertionError(error); }, requested -> requested.equals(playerId) ? player : null);
            activateQuest(quests, rewardQuest(), false); // Only the public extension reward boundary selects actions below.
            story.mutate(new StoryState.Mutation(playerId, "story:done", StoryState.MutationOperation.SET,
                new StoryValues.BooleanValue(true), "extension-complete")).toCompletableFuture().get(5, TimeUnit.SECONDS);
            String completionId = story.completion(playerId, quest.key()).orElseThrow().occurrence().occurrenceId();
            QuestRewardRuntime boundary = new QuestRewardRuntime(story::completion, quests, () -> true);
            var request = new QuestRewardContract.Request(playerId, quest, completionId, reward);
            assertThrows(IllegalArgumentException.class, () -> boundary.submit(new QuestRewardContract.Request(
                UUID.randomUUID(), quest, completionId, reward)));
            assertThrows(IllegalArgumentException.class, () -> boundary.submit(new QuestRewardContract.Request(
                playerId, quest, "invented", reward)));
            assertThrows(IllegalArgumentException.class, () -> boundary.submit(new QuestRewardContract.Request(
                playerId, quest, completionId, new RuntimeResourceReference(QuestRewardContract.REWARD_KIND, "reward:undeclared"))));
            assertThrows(IllegalArgumentException.class, () -> boundary.submit(new QuestRewardContract.Request(
                playerId, new RuntimeResourceReference("theatron:region", quest.key()), completionId, reward)));
            var accepted = boundary.submit(request);
            boundary.close();
            assertThrows(IllegalStateException.class, () -> boundary.submit(request));
            assertEquals(QuestCompletionRewardDelivery.DispatchResult.ACCEPTED,
                accepted.getCompletion().toCompletableFuture().get(5, TimeUnit.SECONDS));
            awaitAndDrain(mainThread, () -> outcome(database, "reward:item").equals("applied"));
            verify(player.getInventory(), times(1)).addItem(any(ItemStack.class));
            verify(player, times(0)).giveExpLevels(3); // Unselected reward remains unclaimed.
            quests.close(); story.close();

            StoryStateRuntime restarted = story(database, executor);
            ArrayDeque<Runnable> restartedThread = new ArrayDeque<>();
            QuestProjectionRuntime next = new QuestProjectionRuntime(restarted, restartedThread::addLast,
                error -> { throw new AssertionError(error); }, ignored -> player);
            activateQuest(next, rewardQuest(), false);
            var afterRestart = new QuestRewardRuntime(restarted::completion, next, () -> true);
            assertEquals(QuestCompletionRewardDelivery.DispatchResult.DUPLICATE,
                afterRestart.submit(request).getCompletion().toCompletableFuture().get(5, TimeUnit.SECONDS));
            drain(restartedThread); verify(player.getInventory(), times(1)).addItem(any(ItemStack.class));
            afterRestart.close(); next.close(); restarted.close();
        }
    }

    @Test
    void grantsOrderedRewardsOnceAfterTheDurableCompletionTransition() throws Exception {
        Path database = temporaryDirectory.resolve("ordered-rewards.sqlite");
        UUID playerId = UUID.randomUUID();
        Player player = player();
        PlayerInventory inventory = player.getInventory();
        ArrayDeque<Runnable> mainThread = new ArrayDeque<>();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = story(database, executor);
            QuestProjectionRuntime quests = new QuestProjectionRuntime(
                story, mainThread::addLast, error -> { throw new AssertionError(error); },
                requested -> requested.equals(playerId) ? player : null);
            activateQuest(quests, rewardQuest());
            quests.playerAvailable(playerId);
            drain(mainThread);

            story.mutate(new StoryState.Mutation(playerId, "story:done", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "complete-once"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            awaitAndDrain(mainThread, () -> outcome(database, "reward:item").equals("applied")
                && outcome(database, "reward:xp").equals("applied"));

            verify(inventory, times(1)).addItem(any(ItemStack.class));
            verify(player, times(1)).giveExpLevels(3);
            var deliveryOrder = org.mockito.Mockito.inOrder(inventory, player);
            deliveryOrder.verify(inventory).addItem(any(ItemStack.class));
            deliveryOrder.verify(player).giveExpLevels(3);

            story.mutate(new StoryState.Mutation(playerId, "story:done", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "unchanged-completion"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            drain(mainThread);
            verify(inventory, times(1)).addItem(any(ItemStack.class));
            verify(player, times(1)).giveExpLevels(3);
            story.close();
        }
    }

    @Test
    void globalResetLetsTheQuestCompleteAndEarnItsRewardsAgain() throws Exception {
        Path database = temporaryDirectory.resolve("reset-rewards.sqlite");
        UUID playerId = UUID.randomUUID();
        Player player = player();
        PlayerInventory inventory = player.getInventory();
        ArrayDeque<Runnable> mainThread = new ArrayDeque<>();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = story(database, executor);
            QuestProjectionRuntime quests = new QuestProjectionRuntime(
                story, mainThread::addLast, error -> { throw new AssertionError(error); },
                requested -> requested.equals(playerId) ? player : null);
            activateQuest(quests, rewardQuest());
            quests.playerAvailable(playerId);
            drain(mainThread);
            story.mutate(new StoryState.Mutation(playerId, "story:done", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "complete"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            awaitAndDrain(mainThread, () -> appliedReceiptCount(database) == 2);

            var reset = story.reset("intent-reward-reset", null).toCompletableFuture().get(5, TimeUnit.SECONDS);
            drain(mainThread);

            assertEquals(1, reset.outcome().clearedCompletions());
            assertEquals(0, receiptCount(database));
            assertEquals(0, completionMarkerCount(database));
            assertEquals(2, StoryStateResetTest.count(database,
                "SELECT COUNT(*) FROM story_state_reset_archive WHERE kind='receipt'"));

            story.mutate(new StoryState.Mutation(playerId, "story:done", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "complete"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            awaitAndDrain(mainThread, () -> appliedReceiptCount(database) == 2);

            verify(inventory, times(2)).addItem(any(ItemStack.class));
            verify(player, times(2)).giveExpLevels(3);
            assertEquals(1, completionMarkerCount(database));
            story.close();
        }
    }

    @Test
    void globalResetIsRefusedWhileARewardIsInFlightAndChangesNothing() throws Exception {
        Path database = temporaryDirectory.resolve("reset-in-flight.sqlite");
        UUID playerId = UUID.randomUUID();
        ArrayDeque<Runnable> mainThread = new ArrayDeque<>();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = story(database, executor);
            QuestProjectionRuntime quests = new QuestProjectionRuntime(
                story, mainThread::addLast, error -> { throw new AssertionError(error); }, ignored -> null);
            activateQuest(quests, rewardQuest());
            story.mutate(new StoryState.Mutation(playerId, "story:done", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "complete-offline"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            drain(mainThread);
            assertEquals("authorized", outcome(database, "reward:item"));

            for (String inFlight : List.of("authorized", "pending", "delivering", "ambiguous")) {
                setOutcome(database, "reward:item", inFlight);
                var refused = story.reset("intent-" + inFlight, null).toCompletableFuture().get(5, TimeUnit.SECONDS);
                assertEquals(StoryStateDatabase.ResetError.REWARDS_IN_FLIGHT, refused.error(), inFlight);
                assertEquals(1, completionMarkerCount(database));
                assertEquals(2, receiptCount(database));
                assertTrue(story.isCompleted(playerId, "story:quest"));
                assertEquals(new StoryValues.BooleanValue(true), story.valueFor(playerId, "story:done").orElseThrow().value());
            }
            assertEquals(0, StoryStateResetTest.count(database, "SELECT COUNT(*) FROM story_state_reset_archive"));

            setOutcome(database, "reward:item", "applied");
            setOutcome(database, "reward:xp", "failed");
            var applied = story.reset("intent-settled", null).toCompletableFuture().get(5, TimeUnit.SECONDS);
            assertEquals(1, applied.outcome().clearedCompletions());
            assertEquals(0, receiptCount(database));
            story.close();
        }
    }

    private static void setOutcome(Path database, String rewardKey, String outcome) {
        try (var connection = DriverManager.getConnection("jdbc:sqlite:" + database);
             var statement = connection.prepareStatement(
                 "UPDATE quest_transition_receipts SET outcome=? WHERE reward_key=?")) {
            statement.setString(1, outcome);
            statement.setString(2, rewardKey);
            statement.executeUpdate();
        } catch (Exception error) {
            throw new AssertionError(error);
        }
    }

    @Test
    void leavesOfflineRewardsAuthorizedAndResumesThemWhenThePlayerReturns() throws Exception {
        Path database = temporaryDirectory.resolve("offline-reward.sqlite");
        UUID playerId = UUID.randomUUID();
        Player player = player();
        AtomicReference<Player> online = new AtomicReference<>();
        ArrayDeque<Runnable> mainThread = new ArrayDeque<>();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = story(database, executor);
            QuestProjectionRuntime quests = new QuestProjectionRuntime(
                story, mainThread::addLast, error -> { throw new AssertionError(error); }, ignored -> online.get());
            activateQuest(quests, rewardQuest());

            story.mutate(new StoryState.Mutation(playerId, "story:done", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "complete-offline"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            drain(mainThread);
            assertEquals("authorized", outcome(database, "reward:item"));
            StoryStateDatabase.RewardDiagnostics pending = story.rewardDiagnostics()
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            assertEquals(2, pending.authorized());
            assertEquals(0, pending.delivering());
            assertEquals(List.of("item", "experience"), pending.issues().stream()
                .map(StoryStateDatabase.RewardIssue::rewardType).toList());
            assertTrue(pending.issues().stream().allMatch(issue ->
                NAMESPACE.equals(issue.storyNamespace()) && issue.createdAt() != null && issue.updatedAt() != null));

            online.set(player);
            quests.playerAvailable(playerId);
            awaitAndDrain(mainThread, () -> outcome(database, "reward:item").equals("applied")
                && outcome(database, "reward:xp").equals("applied"));
            verify(player.getInventory(), times(1)).addItem(any(ItemStack.class));
            verify(player, times(1)).giveExpLevels(3);
            story.close();
        }
    }

    @Test
    void marksAnInterruptedDeliveryAmbiguousWithoutReplayingItAfterRestart() throws Exception {
        Path database = temporaryDirectory.resolve("crash-reward.sqlite");
        UUID playerId = UUID.randomUUID();
        Player player = player();
        ArrayDeque<Runnable> mainThread = new ArrayDeque<>();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime first = story(database, executor);
            QuestProjectionRuntime quests = new QuestProjectionRuntime(
                first, mainThread::addLast, error -> { throw new AssertionError(error); }, ignored -> player);
            activateQuest(quests, rewardQuest());
            quests.playerAvailable(playerId);
            drain(mainThread);
            first.mutate(new StoryState.Mutation(playerId, "story:done", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "complete-before-crash"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            awaitAndDrainUntil(mainThread, () -> outcome(database, "reward:item").equals("delivering"));
            first.close();

            StoryStateRuntime restarted = story(database, executor);
            assertEquals("ambiguous", outcome(database, "reward:item"));
            StoryStateDatabase.RewardDiagnostics diagnostics = restarted.rewardDiagnostics()
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            assertEquals(1, diagnostics.ambiguous());
            assertEquals("item", diagnostics.issues().stream()
                .filter(issue -> issue.rewardKey().equals("reward:item")).findFirst().orElseThrow().rewardType());
            verify(player.getInventory(), times(0)).addItem(any(ItemStack.class));
            restarted.close();
        }
    }

    @Test
    void dropsInventoryOverflowNaturallyAndCommitsTheReceiptApplied() throws Exception {
        Path database = temporaryDirectory.resolve("overflow-reward.sqlite");
        UUID playerId = UUID.randomUUID();
        Player player = player();
        PlayerInventory inventory = player.getInventory();
        ItemStack overflow = new ItemStack(Material.DIAMOND, 2);
        when(inventory.addItem(any(ItemStack.class))).thenReturn(new LinkedHashMap<>(java.util.Map.of(0, overflow)));
        World world = mock(World.class);
        Location location = new Location(world, 1, 2, 3);
        when(player.getWorld()).thenReturn(world);
        when(player.getLocation()).thenReturn(location);
        ArrayDeque<Runnable> mainThread = new ArrayDeque<>();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = story(database, executor);
            QuestProjectionRuntime quests = new QuestProjectionRuntime(
                story, mainThread::addLast, error -> { throw new AssertionError(error); }, ignored -> player);
            activateQuest(quests, rewardQuest());
            story.mutate(new StoryState.Mutation(playerId, "story:done", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "overflow-completion"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            awaitAndDrain(mainThread, () -> outcome(database, "reward:item").equals("applied"));

            verify(world).dropItemNaturally(location, overflow);
            assertEquals("applied", outcome(database, "reward:item"));
            story.close();
        }
    }

    @Test
    void persistsKnownStrategyFailureBoundedAndContinuesTheOrderedBundle() throws Exception {
        Path database = temporaryDirectory.resolve("failed-reward.sqlite");
        UUID playerId = UUID.randomUUID();
        Player player = player();
        ArrayDeque<Runnable> mainThread = new ArrayDeque<>();
        List<Throwable> failures = new CopyOnWriteArrayList<>();
        String invalidItem = "minecraft:" + "x".repeat(1_500);
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = story(database, executor);
            QuestProjectionRuntime quests = new QuestProjectionRuntime(
                story, mainThread::addLast, failures::add, ignored -> player);
            activateQuest(quests, rewardQuest(invalidItem));
            story.mutate(new StoryState.Mutation(playerId, "story:done", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "failed-item-completion"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            awaitAndDrain(mainThread, () -> outcome(database, "reward:item").equals("failed")
                && outcome(database, "reward:xp").equals("applied"));

            assertEquals(1, failures.size());
            assertTrue(detail(database, "reward:item").length() <= 1024);
            verify(player).giveExpLevels(3);
            story.close();
        }
    }

    @Test
    void storageCorruptionPreventsRewardAuthorizationWithoutMemoryFallback() throws Exception {
        Path database = temporaryDirectory.resolve("corrupt-reward.sqlite");
        Path healthy = temporaryDirectory.resolve("corrupt-reward.backup");
        UUID playerId = UUID.randomUUID();
        ArrayDeque<Runnable> mainThread = new ArrayDeque<>();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = story(database, executor);
            QuestProjectionRuntime quests = new QuestProjectionRuntime(
                story, mainThread::addLast, ignored -> {}, ignored -> player());
            activateQuest(quests, rewardQuest());
            Files.copy(database, healthy);
            Files.writeString(database, "not a sqlite database",
                java.nio.file.StandardOpenOption.TRUNCATE_EXISTING);

            org.junit.jupiter.api.Assertions.assertThrows(java.util.concurrent.ExecutionException.class,
                () -> story.mutate(new StoryState.Mutation(playerId, "story:done", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "corrupt-completion"))
                    .toCompletableFuture().get(5, TimeUnit.SECONDS));
            drain(mainThread);
            verifyNoInteractionsWithRewards(mainThread);

            Files.copy(healthy, database, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
            assertEquals(0, receiptCount(database));
            story.close();
        }
    }

    @Test
    void concurrentReplayCreatesOneReceiptAndOneOrderedEffectPerReward() throws Exception {
        Path database = temporaryDirectory.resolve("concurrent-replay.sqlite");
        UUID playerId = UUID.randomUUID();
        Player player = player();
        ArrayDeque<Runnable> mainThread = new ArrayDeque<>();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = story(database, executor);
            QuestProjectionRuntime quests = new QuestProjectionRuntime(
                story, mainThread::addLast, error -> { throw new AssertionError(error); }, ignored -> player);
            activateQuest(quests, rewardQuest());

            var first = story.mutate(new StoryState.Mutation(playerId, "story:done", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "same-completion"));
            var replay = story.mutate(new StoryState.Mutation(playerId, "story:done", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "same-completion"));
            first.toCompletableFuture().get(5, TimeUnit.SECONDS);
            assertTrue(replay.toCompletableFuture().get(5, TimeUnit.SECONDS).replayed());
            awaitAndDrain(mainThread, () -> outcome(database, "reward:item").equals("applied")
                && outcome(database, "reward:xp").equals("applied"));

            assertEquals(2, receiptCount(database));
            verify(player.getInventory(), times(1)).addItem(any(ItemStack.class));
            verify(player, times(1)).giveExpLevels(3);
            story.close();
        }
    }

    @Test
    void resumesAuthorizedBundleInOrderAfterAProcessRestart() throws Exception {
        Path database = temporaryDirectory.resolve("authorized-restart.sqlite");
        UUID playerId = UUID.randomUUID();
        Player player = player();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime first = story(database, executor);
            QuestProjectionRuntime offline = new QuestProjectionRuntime(
                first, Runnable::run, error -> { throw new AssertionError(error); }, ignored -> null);
            activateQuest(offline, rewardQuest());
            first.mutate(new StoryState.Mutation(playerId, "story:done", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "offline-before-restart"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            assertEquals(2, first.rewardDiagnostics().toCompletableFuture()
                .get(5, TimeUnit.SECONDS).authorized());
            first.close();

            ArrayDeque<Runnable> mainThread = new ArrayDeque<>();
            StoryStateRuntime restarted = story(database, executor);
            QuestProjectionRuntime quests = new QuestProjectionRuntime(
                restarted, mainThread::addLast, error -> { throw new AssertionError(error); }, ignored -> player);
            activateQuest(quests, rewardQuest());
            quests.playerAvailable(playerId);
            awaitAndDrain(mainThread, () -> outcome(database, "reward:item").equals("applied")
                && outcome(database, "reward:xp").equals("applied"));

            var deliveryOrder = org.mockito.Mockito.inOrder(player.getInventory(), player);
            deliveryOrder.verify(player.getInventory()).addItem(any(ItemStack.class));
            deliveryOrder.verify(player).giveExpLevels(3);
            restarted.close();
        }
    }

    @Test
    void drainsDurableBacklogBeyondTheBoundedPlayerQueueWithoutLoss() throws Exception {
        Path database = temporaryDirectory.resolve("bounded-backlog.sqlite");
        UUID playerId = UUID.randomUUID();
        Player player = player();
        ArrayDeque<Runnable> mainThread = new ArrayDeque<>();
        int rewards = QuestRewardDispatcher.MAX_QUEUED_PER_PLAYER + 8;
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = story(database, executor);
            QuestProjectionRuntime quests = new QuestProjectionRuntime(
                story, mainThread::addLast, error -> { throw new AssertionError(error); }, ignored -> player);
            activateQuest(quests, itemBundle(rewards));
            story.mutate(new StoryState.Mutation(playerId, "story:done", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "large-bundle"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            awaitAndDrain(mainThread, () -> appliedReceiptCount(database) == rewards);

            assertEquals(rewards, appliedReceiptCount(database));
            verify(player.getInventory(), times(rewards)).addItem(any(ItemStack.class));
            story.close();
        }
    }

    @Test
    void claimFailureAdvancesLoadedQueueWithoutHotRefillingTheLedger() {
        StoryStateRuntime unavailable = mock(StoryStateRuntime.class);
        when(unavailable.markRewardDelivering(any(String.class)))
            .thenReturn(java.util.concurrent.CompletableFuture.failedFuture(
                new java.sql.SQLException("storage unavailable")));
        Player player = player();
        ArrayDeque<Runnable> mainThread = new ArrayDeque<>();
        AtomicInteger refills = new AtomicInteger();
        List<Throwable> failures = new CopyOnWriteArrayList<>();
        QuestRewardDispatcher dispatcher = new QuestRewardDispatcher(
            unavailable, mainThread::addLast, failures::add, ignored -> player,
            ignored -> refills.incrementAndGet());

        assertTrue(dispatcher.dispatch(UUID.randomUUID(),
            new QuestReward.Item("reward:first", "minecraft:diamond", 1), "receipt:first"));
        // Use the same player lane so the second receipt proves already-loaded work advances.
        UUID lane = UUID.randomUUID();
        assertTrue(dispatcher.dispatch(lane,
            new QuestReward.Item("reward:second", "minecraft:diamond", 1), "receipt:second"));
        assertTrue(dispatcher.dispatch(lane,
            new QuestReward.Item("reward:third", "minecraft:diamond", 1), "receipt:third"));
        drain(mainThread);

        verify(unavailable, times(3)).markRewardDelivering(any(String.class));
        assertEquals(3, failures.size());
        assertEquals(0, refills.get());
    }

    @Test
    void deliversTheEarnedPayloadAfterRewardIsEditedOrDeletedByADeployment() throws Exception {
        Path database = temporaryDirectory.resolve("frozen-payload.sqlite");
        UUID playerId = UUID.randomUUID();
        Player player = player();
        AtomicReference<Player> online = new AtomicReference<>();
        ArrayDeque<Runnable> mainThread = new ArrayDeque<>();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = story(database, executor);
            QuestProjectionRuntime quests = new QuestProjectionRuntime(
                story, mainThread::addLast, error -> { throw new AssertionError(error); }, ignored -> online.get());
            activateQuest(quests, itemOnlyQuest("minecraft:diamond", 5));
            story.mutate(new StoryState.Mutation(playerId, "story:done", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "earn-diamond"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            drain(mainThread);
            assertEquals("authorized", outcome(database, "reward:item"));

            activateQuest(quests, itemOnlyQuest("minecraft:emerald", 1));
            activateQuest(quests, emptyRewardQuest());
            online.set(player);
            quests.playerAvailable(playerId);
            awaitAndDrain(mainThread, () -> outcome(database, "reward:item").equals("applied"));

            org.mockito.ArgumentCaptor<ItemStack> delivered = org.mockito.ArgumentCaptor.forClass(ItemStack.class);
            verify(player.getInventory()).addItem(delivered.capture());
            assertEquals(Material.DIAMOND, delivered.getValue().getType());
            assertEquals(5, delivered.getValue().getAmount());
            story.close();
        }
    }

    @Test
    void readsOnlyOneBoundedFifoPageOfAuthorizedReceipts() throws Exception {
        Path database = temporaryDirectory.resolve("bounded-query.sqlite");
        UUID playerId = UUID.randomUUID();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = story(database, executor);
            QuestProjectionRuntime quests = new QuestProjectionRuntime(
                story, Runnable::run, ignored -> {}, ignored -> null);
            activateQuest(quests, itemBundle(QuestRewardDispatcher.MAX_QUEUED_PER_PLAYER + 8));
            story.mutate(new StoryState.Mutation(playerId, "story:done", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "bounded-query"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);

            List<StoryStateDatabase.AuthorizedReward> page = story.authorizedRewards(
                playerId, QuestRewardDispatcher.MAX_QUEUED_PER_PLAYER).toCompletableFuture()
                .get(5, TimeUnit.SECONDS);
            assertEquals(QuestRewardDispatcher.MAX_QUEUED_PER_PLAYER, page.size());
            assertEquals("reward:item-0", page.getFirst().rewardKey());
            assertEquals("reward:item-31", page.getLast().rewardKey());
            story.close();
        }
    }

    @Test
    void completionMarkerPreventsRewardsAddedAfterCycleZeroCompleted() throws Exception {
        Path database = temporaryDirectory.resolve("non-retroactive.sqlite");
        UUID playerId = UUID.randomUUID();
        Player player = player();
        ArrayDeque<Runnable> mainThread = new ArrayDeque<>();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = story(database, executor);
            QuestProjectionRuntime quests = new QuestProjectionRuntime(
                story, mainThread::addLast, error -> { throw new AssertionError(error); }, ignored -> player);
            activateQuest(quests, emptyRewardQuest());
            story.mutate(new StoryState.Mutation(playerId, "story:done", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "first-completion"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            story.mutate(new StoryState.Mutation(playerId, "story:done", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(false), "condition-falls-false"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            activateQuest(quests, itemOnlyQuest("minecraft:diamond", 5));
            story.mutate(new StoryState.Mutation(playerId, "story:done", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "must-not-reward-cycle-zero"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            drain(mainThread);

            assertEquals(0, receiptCount(database));
            verify(player.getInventory(), times(0)).addItem(any(ItemStack.class));
            story.close();
        }
    }

    @Test
    void corruptAuthorizedReceiptWithoutPayloadFailsClosedWithoutAnEffect() throws Exception {
        Path database = temporaryDirectory.resolve("corrupt-authorized-payload.sqlite");
        UUID playerId = UUID.randomUUID();
        Player player = player();
        ArrayDeque<Runnable> mainThread = new ArrayDeque<>();
        List<Throwable> failures = new CopyOnWriteArrayList<>();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = story(database, executor);
            try (var connection = DriverManager.getConnection("jdbc:sqlite:" + database);
                 var statement = connection.prepareStatement("""
                    INSERT INTO quest_transition_receipts
                      (receipt_id,story_namespace,player_id,transition_key,delivery_policy,attempt_id,
                       outcome,quest_key,cycle,reward_key,reward_type,reward_order)
                    VALUES ('corrupt-authorized',?,?,?,?,?,'authorized','story:quest',0,'reward:corrupt','item',0)
                    """)) {
                statement.setString(1, NAMESPACE);
                statement.setString(2, playerId.toString());
                statement.setString(3, "story:quest\u001f0\u001freward:corrupt");
                statement.setString(4, "at-most-once");
                statement.setString(5, "corrupt");
                statement.executeUpdate();
            }
            QuestProjectionRuntime quests = new QuestProjectionRuntime(
                story, mainThread::addLast, failures::add, ignored -> player);
            activateQuest(quests, emptyRewardQuest());
            quests.playerAvailable(playerId);
            awaitAndDrain(mainThread, () -> outcome(database, "reward:corrupt").equals("failed"));

            assertEquals(1, failures.size());
            verify(player.getInventory(), times(0)).addItem(any(ItemStack.class));
            verify(player, times(0)).giveExp(org.mockito.ArgumentMatchers.anyInt());
            story.close();
        }
    }

    @Test
    void rewardFreeExternalQuestAvoidsExternalReadsAndMarkersInsideStoryMutation() throws Exception {
        Path database = temporaryDirectory.resolve("external-marker.sqlite");
        UUID playerId = UUID.randomUUID();
        AtomicInteger reads = new AtomicInteger();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = story(database, executor);
            ExternalValueRuntime external = new ExternalValueRuntime(() -> true,
                java.util.logging.Logger.getAnonymousLogger(), (ignored, token) -> {
                    reads.incrementAndGet();
                    return "true";
                });
            external.activate(java.util.Map.of("external:ready", new ExternalValueRuntime.Definition(
                "external:ready", StoryValues.ValueType.BOOLEAN, StoryValues.Scope.PLAYER, "%ready%")));
            story.externalValues(external);
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, ignored -> {});
            activateQuest(quests, externalRewardFreeQuest());

            story.mutate(new StoryState.Mutation(playerId, "story:done", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "external-safe-mutation"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            assertEquals(0, reads.get());
            assertEquals(0, completionMarkerCount(database));

            quests.playerAvailable(playerId);
            quests.refreshExternalValues();
            assertTrue(reads.get() > 0);
            assertTrue(quests.cachedProjection(playerId).isPresent());
            story.close();
        }
    }

    @Test
    void rewardsQuestWhoseExternalDependenciesAreOutsideCompletionStillEarnsRewardAndMarker() throws Exception {
        Path database = temporaryDirectory.resolve("external-metadata-reward.sqlite");
        UUID playerId = UUID.randomUUID();
        Player player = player();
        ArrayDeque<Runnable> mainThread = new ArrayDeque<>();
        AtomicInteger reads = new AtomicInteger();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = story(database, executor);
            ExternalValueRuntime external = new ExternalValueRuntime(() -> true,
                java.util.logging.Logger.getAnonymousLogger(), (ignored, token) -> {
                    reads.incrementAndGet();
                    return "true";
                });
            external.activate(java.util.Map.of("external:ready", new ExternalValueRuntime.Definition(
                "external:ready", StoryValues.ValueType.BOOLEAN, StoryValues.Scope.PLAYER, "%ready%")));
            story.externalValues(external);
            QuestProjectionRuntime quests = new QuestProjectionRuntime(
                story, mainThread::addLast, error -> { throw new AssertionError(error); }, ignored -> player);
            activateQuest(quests, externalMetadataRewardQuest());

            QuestDefinition definition = quests.definitions().get("story:quest");
            assertTrue(definition.externalDependencies().contains("external:ready"));
            assertTrue(definition.completionExternalDependencies().isEmpty());
            story.mutate(new StoryState.Mutation(playerId, "story:done", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "external-metadata-completion"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            awaitAndDrain(mainThread, () -> outcome(database, "reward:item").equals("applied"));

            assertEquals(1, completionMarkerCount(database));
            assertEquals(0, reads.get());
            verify(player.getInventory(), times(1)).addItem(any(ItemStack.class));
            story.close();
        }
    }

    @Test
    void appliedRewardRemainsAvailableOnlyThroughExactReceiptLookup() throws Exception {
        Path database = temporaryDirectory.resolve("exact-receipt.sqlite");
        UUID playerId = UUID.randomUUID();
        Player player = player();
        ArrayDeque<Runnable> mainThread = new ArrayDeque<>();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = story(database, executor);
            QuestProjectionRuntime quests = new QuestProjectionRuntime(
                story, mainThread::addLast, error -> { throw new AssertionError(error); }, ignored -> player);
            activateQuest(quests, itemOnlyQuest("minecraft:diamond", 5));
            story.mutate(new StoryState.Mutation(playerId, "story:done", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "lookup-applied"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            awaitAndDrain(mainThread, () -> outcome(database, "reward:item").equals("applied"));
            String receiptId = receiptId(database, "reward:item");

            StoryStateDatabase.RewardReceiptDetail detail = story.rewardReceipt(receiptId)
                .toCompletableFuture().get(5, TimeUnit.SECONDS).orElseThrow();
            assertEquals(NAMESPACE, detail.storyNamespace());
            assertEquals(playerId, detail.playerId());
            assertEquals("story:quest", detail.questKey());
            assertEquals("reward:item", detail.rewardKey());
            assertEquals("item", detail.rewardType());
            assertEquals("applied", detail.outcome());
            StoryStateDatabase.RewardDiagnostics routine = story.rewardDiagnostics()
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            assertEquals(0, routine.authorized());
            assertEquals(0, routine.delivering());
            assertEquals(0, routine.failed());
            assertEquals(0, routine.ambiguous());
            assertTrue(routine.issues().isEmpty());
            assertTrue(story.rewardReceipt("missing").toCompletableFuture()
                .get(5, TimeUnit.SECONDS).isEmpty());
            story.close();
        }
    }

    private static StoryStateRuntime story(Path database, AsyncExecutor executor) throws Exception {
        StoryStateRuntime story = new StoryStateRuntime(database, executor, () -> false);
        var activation = new QuestVariableMaterializer(story).prepare(
            QuestCompletionTestSupport.context(), List.of(variable()));
        activation.apply();
        activation.publish(); activation.afterPublish();
        return story;
    }

    private static void activateQuest(QuestProjectionRuntime runtime, RuntimeResourceView resource) throws Exception {
        activateQuest(runtime, resource, true);
    }

    private static void activateQuest(QuestProjectionRuntime runtime, RuntimeResourceView resource, boolean selectRewards) throws Exception {
        var prepared = new QuestMaterializer(runtime).prepare(QuestCompletionTestSupport.context(), List.of(resource));
        prepared.apply();
        prepared.publish(); prepared.afterPublish();
        if (!selectRewards) return;
        // The reward runtime tests exercise Quest's durable receipt boundary without
        // booting the Flow module. Simulate the narrow Flow selection callback so
        // completion rewards are requested through the production seam rather than
        // being delivered merely because they were pre-authorized in SQLite.
        runtime.completionDispatcher(completion -> {
            CompletionStage<QuestCompletionDispatcher.DispatchResult> chain =
                CompletableFuture.completedFuture(QuestCompletionDispatcher.DispatchResult.ACCEPTED);
            for (QuestCompletionDispatcher.ActionDescriptor action : completion.plan().actions()) {
                if (!action.nodeType().startsWith("action.quest-reward-")) continue;
                chain = chain.thenCompose(previous -> {
                    if (previous == QuestCompletionDispatcher.DispatchResult.REJECTED) {
                        return CompletableFuture.completedFuture(previous);
                    }
                    return runtime.request(completion, action.key()).thenApply(result ->
                        result == com.apeyron.theatron.api.quest.QuestCompletionRewardDelivery.DispatchResult.REJECTED
                            ? QuestCompletionDispatcher.DispatchResult.REJECTED
                            : QuestCompletionDispatcher.DispatchResult.ACCEPTED);
                });
            }
            return chain;
        });
    }

    private static RuntimeResourceView variable() {
        JsonObject body = new JsonObject();
        body.addProperty("variableKey", "story:done");
        body.addProperty("storyNamespace", NAMESPACE);
        body.addProperty("type", "boolean");
        body.addProperty("scope", "player");
        body.addProperty("initialValue", false);
        return new RuntimeResourceView("direct:component/story:done", "variable", 1, body,
            List.of("story-state"), List.of());
    }

    private static RuntimeResourceView rewardQuest() {
        return rewardQuest("minecraft:diamond");
    }

    private static RuntimeResourceView rewardQuest(String itemKey) {
        JsonObject body = new JsonObject();
        body.addProperty("questKey", "story:quest");
        body.addProperty("storyNamespace", NAMESPACE);
        body.addProperty("publicAlias", "quest");
        body.addProperty("title", "Quest");
        body.add("activation", comparison(false));
        body.add("completion", comparison(true));
        body.add("objectives", new JsonArray());
        body.add("completionPlan", completionPlan(
            itemAction("reward:item", itemKey, 5),
            experienceAction("reward:xp", "levels", 3)));
        return new RuntimeResourceView("direct:component/story:quest", "quest", 4, body,
            List.of("quest-runtime", "story-state"), List.of());
    }

    private static RuntimeResourceView itemBundle(int count) {
        JsonObject body = rewardQuest().body();
        JsonArray actions = new JsonArray();
        for (int index = 0; index < count; index++) {
            actions.add(itemAction("reward:item-" + index, "minecraft:diamond", 1));
        }
        body.add("completionPlan", completionPlan(actions));
        return new RuntimeResourceView("direct:component/story:quest", "quest", 4, body,
            List.of("quest-runtime", "story-state"), List.of());
    }

    private static RuntimeResourceView itemOnlyQuest(String itemKey, int amount) {
        JsonObject body = rewardQuest(itemKey).body();
        body.add("completionPlan", completionPlan(itemAction("reward:item", itemKey, amount)));
        return new RuntimeResourceView("direct:component/story:quest", "quest", 4, body,
            List.of("quest-runtime", "story-state"), List.of());
    }

    private static RuntimeResourceView emptyRewardQuest() {
        JsonObject body = rewardQuest().body();
        body.add("completionPlan", completionPlan());
        return new RuntimeResourceView("direct:component/story:quest", "quest", 4, body,
            List.of("quest-runtime", "story-state"), List.of());
    }

    private static RuntimeResourceView externalRewardFreeQuest() {
        JsonObject body = emptyRewardQuest().body();
        JsonObject and = new JsonObject();
        and.addProperty("op", "and");
        JsonArray conditions = new JsonArray();
        conditions.add(comparison(true));
        JsonObject external = new JsonObject();
        external.addProperty("op", "eq");
        JsonObject left = new JsonObject();
        left.addProperty("kind", "external");
        left.addProperty("externalKey", "external:ready");
        JsonObject right = new JsonObject();
        right.addProperty("kind", "literal");
        right.addProperty("value", true);
        external.add("left", left);
        external.add("right", right);
        conditions.add(external);
        and.add("conditions", conditions);
        body.add("completion", and);
        return new RuntimeResourceView("direct:component/story:quest", "quest", 4, body,
            List.of("quest-runtime", "story-state"), List.of());
    }

    private static RuntimeResourceView externalMetadataRewardQuest() {
        JsonObject body = rewardQuest().body();
        body.add("activation", externalCondition());
        JsonObject objective = new JsonObject();
        objective.addProperty("key", "objective:external-visibility");
        objective.addProperty("publicAlias", "external-visibility");
        objective.addProperty("type", "condition");
        objective.addProperty("name", "External visibility");
        objective.addProperty("display", "External visibility");
        objective.add("visibleWhen", externalCondition());
        objective.add("completedWhen", comparison(false));
        JsonArray objectives = new JsonArray();
        objectives.add(objective);
        body.add("objectives", objectives);
        return new RuntimeResourceView("direct:component/story:quest", "quest", 4, body,
            List.of("quest-runtime", "story-state"), List.of());
    }

    private static JsonObject itemAction(String key, String itemKey, int amount) {
        JsonObject config = new JsonObject();
        config.addProperty("key", key);
        config.addProperty("label", key);
        config.addProperty("itemKey", itemKey);
        config.addProperty("amount", amount);
        return action(key, "action.quest-reward-item", config);
    }

    private static JsonObject experienceAction(String key, String mode, int amount) {
        JsonObject config = new JsonObject();
        config.addProperty("key", key);
        config.addProperty("label", key);
        config.addProperty("mode", mode);
        config.addProperty("amount", amount);
        return action(key, "action.quest-reward-experience", config);
    }

    private static JsonObject action(String key, String nodeType, JsonObject config) {
        JsonObject action = new JsonObject();
        action.addProperty("key", key);
        action.addProperty("nodeType", nodeType);
        action.addProperty("recoveryClass", "durable-at-most-once");
        action.add("config", config);
        return action;
    }

    private static JsonObject completionPlan(JsonObject... actions) {
        JsonObject plan = new JsonObject();
        plan.addProperty("schemaVersion", 1);
        plan.addProperty("planId", "plan:story:quest");
        plan.addProperty("questKey", "story:quest");
        plan.addProperty("planVersion", 1);
        plan.addProperty("deploymentId", "flow-book");
        plan.addProperty("contentHash", "a".repeat(64));
        plan.add("graph", new JsonObject());
        JsonArray rawActions = new JsonArray();
        for (JsonObject action : actions) rawActions.add(action);
        plan.add("actions", rawActions);
        JsonArray capabilities = new JsonArray();
        capabilities.add("flow:quest-completion");
        if (actions.length > 0) capabilities.add("quest:completion-rewards");
        plan.add("requiredCapabilities", capabilities);
        return QuestCompletionTestSupport.withProgram(plan);
    }

    private static JsonObject completionPlan(JsonArray actions) {
        JsonObject plan = completionPlan();
        plan.add("actions", actions);
        JsonArray capabilities = new JsonArray();
        capabilities.add("flow:quest-completion");
        if (actions.size() > 0) capabilities.add("quest:completion-rewards");
        plan.add("requiredCapabilities", capabilities);
        return QuestCompletionTestSupport.withProgram(plan);
    }

    private static JsonObject externalCondition() {
        JsonObject condition = new JsonObject();
        condition.addProperty("op", "eq");
        JsonObject left = new JsonObject();
        left.addProperty("kind", "external");
        left.addProperty("externalKey", "external:ready");
        JsonObject right = new JsonObject();
        right.addProperty("kind", "literal");
        right.addProperty("value", true);
        condition.add("left", left);
        condition.add("right", right);
        return condition;
    }

    private static JsonObject comparison(boolean expected) {
        JsonObject condition = new JsonObject();
        condition.addProperty("op", "eq");
        JsonObject left = new JsonObject();
        left.addProperty("kind", "variable");
        left.addProperty("variableKey", "story:done");
        JsonObject right = new JsonObject();
        right.addProperty("kind", "literal");
        right.addProperty("value", expected);
        condition.add("left", left);
        condition.add("right", right);
        return condition;
    }

    private static Player player() {
        Player player = mock(Player.class);
        PlayerInventory inventory = mock(PlayerInventory.class);
        when(player.isOnline()).thenReturn(true);
        when(player.getInventory()).thenReturn(inventory);
        when(inventory.addItem(any(ItemStack.class))).thenReturn(new LinkedHashMap<>());
        return player;
    }

    private static String outcome(Path database, String rewardKey) {
        try (var connection = DriverManager.getConnection("jdbc:sqlite:" + database);
             var statement = connection.prepareStatement(
                 "SELECT outcome FROM quest_transition_receipts WHERE reward_key=?")) {
            statement.setString(1, rewardKey);
            try (var rows = statement.executeQuery()) {
                return rows.next() ? rows.getString(1) : "missing";
            }
        } catch (Exception error) {
            throw new AssertionError(error);
        }
    }

    private static String detail(Path database, String rewardKey) {
        try (var connection = DriverManager.getConnection("jdbc:sqlite:" + database);
             var statement = connection.prepareStatement(
                 "SELECT detail FROM quest_transition_receipts WHERE reward_key=?")) {
            statement.setString(1, rewardKey);
            try (var rows = statement.executeQuery()) {
                return rows.next() ? rows.getString(1) : null;
            }
        } catch (Exception error) {
            throw new AssertionError(error);
        }
    }

    private static int receiptCount(Path database) {
        try (var connection = DriverManager.getConnection("jdbc:sqlite:" + database);
             var statement = connection.createStatement();
             var rows = statement.executeQuery(
                 "SELECT COUNT(*) FROM quest_transition_receipts WHERE reward_key IS NOT NULL")) {
            return rows.next() ? rows.getInt(1) : 0;
        } catch (Exception error) {
            throw new AssertionError(error);
        }
    }

    private static int appliedReceiptCount(Path database) {
        try (var connection = DriverManager.getConnection("jdbc:sqlite:" + database);
             var statement = connection.createStatement();
             var rows = statement.executeQuery(
                 "SELECT COUNT(*) FROM quest_transition_receipts WHERE reward_key IS NOT NULL AND outcome='applied'")) {
            return rows.next() ? rows.getInt(1) : 0;
        } catch (Exception error) {
            throw new AssertionError(error);
        }
    }

    private static int completionMarkerCount(Path database) {
        try (var connection = DriverManager.getConnection("jdbc:sqlite:" + database);
             var statement = connection.createStatement();
             var rows = statement.executeQuery("SELECT COUNT(*) FROM quest_completion_latches")) {
            return rows.next() ? rows.getInt(1) : 0;
        } catch (Exception error) {
            throw new AssertionError(error);
        }
    }

    private static String receiptId(Path database, String rewardKey) {
        try (var connection = DriverManager.getConnection("jdbc:sqlite:" + database);
             var statement = connection.prepareStatement(
                 "SELECT receipt_id FROM quest_transition_receipts WHERE reward_key=?")) {
            statement.setString(1, rewardKey);
            try (var rows = statement.executeQuery()) { return rows.next() ? rows.getString(1) : null; }
        } catch (Exception error) {
            throw new AssertionError(error);
        }
    }

    private static void verifyNoInteractionsWithRewards(ArrayDeque<Runnable> tasks) {
        assertTrue(tasks.isEmpty());
    }

    private static void drain(ArrayDeque<Runnable> tasks) {
        Runnable task;
        while ((task = tasks.pollFirst()) != null) task.run();
    }

    private static void awaitAndDrain(ArrayDeque<Runnable> tasks, java.util.function.BooleanSupplier condition)
        throws InterruptedException {
        long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        while (!condition.getAsBoolean() && System.nanoTime() < end) {
            drain(tasks);
            Thread.sleep(10);
        }
        drain(tasks);
        assertTrue(condition.getAsBoolean());
    }

    private static void awaitAndDrainUntil(ArrayDeque<Runnable> tasks,
                                           java.util.function.BooleanSupplier condition)
        throws InterruptedException {
        long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        while (!condition.getAsBoolean() && System.nanoTime() < end) {
            Runnable task = tasks.pollFirst();
            if (task != null) task.run();
            Thread.sleep(10);
        }
        assertTrue(condition.getAsBoolean());
    }

    private static final class TestExecutor implements AsyncExecutor, AutoCloseable {
        private final ExecutorService executor = Executors.newSingleThreadExecutor();
        @Override public void execute(Runnable task) { executor.execute(task); }
        @Override public void close() throws InterruptedException {
            executor.shutdownNow();
            executor.awaitTermination(5, TimeUnit.SECONDS);
        }
    }
}
