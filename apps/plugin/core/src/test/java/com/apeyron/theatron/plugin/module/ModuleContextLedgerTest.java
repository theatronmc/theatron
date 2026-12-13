package com.apeyron.theatron.plugin.module;

import static com.mojang.brigadier.builder.LiteralArgumentBuilder.literal;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.ModuleContext;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.bukkit.event.EventHandler;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerJoinEvent;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.plugin.PluginMock;

final class ModuleContextLedgerTest {
    private static final Capability<Runnable> CAPABILITY =
        new Capability<>("test:owned", Runnable.class);

    private ServerMock server;
    private PluginMock plugin;
    private ModuleManager manager;

    @BeforeEach
    void setUp() {
        server = MockBukkit.mock();
        plugin = MockBukkit.createMockPlugin("Theatron");
        manager = new ModuleManager(plugin, ignored -> {});
    }

    @AfterEach
    void tearDown() {
        manager.close();
        MockBukkit.unmock();
    }

    @Test
    void closingContextRevokesEveryPublicRegistration() {
        ModuleContextImpl context = new ModuleContextImpl(plugin, manager, descriptor());
        AtomicInteger availability = new AtomicInteger();
        AtomicInteger revocations = new AtomicInteger();
        AtomicInteger taskRuns = new AtomicInteger();
        AtomicInteger joins = new AtomicInteger();

        context.capabilities().watch(
            CAPABILITY,
            ignored -> availability.incrementAndGet(),
            revocations::incrementAndGet);
        context.capabilities().provide(CAPABILITY, () -> {});
        context.commands().contribute(literal("owned"));
        context.mainThread().repeating(1, 1, taskRuns::incrementAndGet);
        context.listeners().register(new JoinListener(joins));

        server.getScheduler().performOneTick();
        server.addPlayer("BeforeClose");
        assertEquals(1, availability.get());
        assertTrue(manager.commandNames().contains("owned"));
        assertEquals(1, taskRuns.get());
        assertEquals(1, joins.get());

        context.close();
        server.getScheduler().performOneTick();
        server.addPlayer("AfterClose");

        assertTrue(manager.findCapability(CAPABILITY).isEmpty());
        assertEquals(1, revocations.get());
        assertFalse(manager.commandNames().contains("owned"));
        assertEquals(1, taskRuns.get());
        assertEquals(1, joins.get());

        manager.provideCapability(CAPABILITY, () -> {});
        assertEquals(1, availability.get());
    }

    @Test
    void closingContextInterruptsItsRunningAsyncTasks() throws Exception {
        ModuleContextImpl context = new ModuleContextImpl(plugin, manager, descriptor());
        CountDownLatch started = new CountDownLatch(1);
        CountDownLatch interrupted = new CountDownLatch(1);

        context.async().execute(() -> {
            started.countDown();
            try {
                Thread.sleep(TimeUnit.SECONDS.toMillis(30));
            } catch (InterruptedException expected) {
                interrupted.countDown();
                Thread.currentThread().interrupt();
            }
        });

        assertTrue(started.await(2, TimeUnit.SECONDS));
        context.close();
        assertTrue(interrupted.await(2, TimeUnit.SECONDS));
    }

    @Test
    void closingContextAndManagerLetsAcceptedDurableIoFinish() throws Exception {
        ModuleContextImpl context = new ModuleContextImpl(plugin, manager, descriptor());
        CountDownLatch started = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        CountDownLatch completed = new CountDownLatch(1);

        context.durableAsync().execute(() -> {
            started.countDown();
            try {
                release.await(2, TimeUnit.SECONDS);
                completed.countDown();
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
            }
        });

        assertTrue(started.await(2, TimeUnit.SECONDS));
        context.close();
        CountDownLatch managerClosed = new CountDownLatch(1);
        Thread closer = new Thread(() -> {
            manager.close();
            managerClosed.countDown();
        });
        closer.start();
        assertFalse(managerClosed.await(50, TimeUnit.MILLISECONDS));
        release.countDown();
        assertTrue(completed.await(2, TimeUnit.SECONDS));
        assertTrue(managerClosed.await(2, TimeUnit.SECONDS));
        closer.join();
    }

    @Test
    void closingContextCancelsMainThreadWorkQueuedFromAnotherThread() throws Exception {
        ModuleContextImpl context = new ModuleContextImpl(plugin, manager, descriptor());
        AtomicInteger executions = new AtomicInteger();
        Thread submitter = new Thread(() -> context.mainThread().execute(executions::incrementAndGet));

        submitter.start();
        submitter.join();
        context.close();
        server.getScheduler().performOneTick();

        assertEquals(0, executions.get());
    }

    @Test
    void disabledKernelRejectsNewDelayedCleanupWorkWithoutThrowing() {
        ModuleContextImpl context = new ModuleContextImpl(plugin, manager, descriptor());
        AtomicInteger executions = new AtomicInteger();
        server.getPluginManager().disablePlugin(plugin);

        var registration = assertDoesNotThrow(
            () -> context.mainThread().later(1, executions::incrementAndGet));
        server.getScheduler().performTicks(2);
        registration.close();

        assertEquals(0, executions.get());
    }

    private static ModuleDescriptor descriptor() {
        return new ModuleDescriptor(
            "ledger-test",
            "Ledger test",
            "1.0.0",
            "example.LedgerTest",
            1,
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            "paper-1.21.4",
            List.of("1.21.4"),
            true);
    }

    private static final class JoinListener implements Listener {
        private final AtomicInteger joins;

        private JoinListener(AtomicInteger joins) {
            this.joins = joins;
        }

        @EventHandler
        public void onJoin(PlayerJoinEvent ignored) {
            joins.incrementAndGet();
        }
    }
}
