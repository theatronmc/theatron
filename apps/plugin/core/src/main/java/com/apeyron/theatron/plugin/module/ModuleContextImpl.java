package com.apeyron.theatron.plugin.module;

import com.apeyron.theatron.api.*;
import com.apeyron.theatron.api.files.ServerFileChanges;
import com.apeyron.theatron.api.files.ServerFiles;
import com.apeyron.theatron.api.runtime.RuntimeMaterializerRegistry;
import com.apeyron.theatron.plugin.files.KernelServerFileChanges;
import com.apeyron.theatron.plugin.files.KernelServerFiles;
import com.google.gson.JsonObject;
import com.mojang.brigadier.builder.LiteralArgumentBuilder;
import io.papermc.paper.command.brigadier.CommandSourceStack;
import java.io.File;
import java.nio.file.Path;
import java.time.Clock;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;
import java.util.logging.Logger;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import org.bukkit.Bukkit;
import org.bukkit.configuration.ConfigurationSection;
import org.bukkit.configuration.file.YamlConfiguration;
import org.bukkit.event.HandlerList;
import org.bukkit.event.Event;
import org.bukkit.event.EventHandler;
import org.bukkit.event.Listener;
import org.bukkit.plugin.java.JavaPlugin;
import org.bukkit.scheduler.BukkitTask;

/** Kernel-owned context and revocation ledger for one module. */
final class ModuleContextImpl implements ModuleContext, AutoCloseable {
    private final JavaPlugin plugin;
    private final ModuleManager manager;
    private final ModuleDescriptor descriptor;
    private final File dataFolder;
    private final YamlConfiguration config;
    private final ExecutorService asyncExecutor;
    private final List<Registration> registrations = new ArrayList<>();
    private final AtomicBoolean open = new AtomicBoolean(true);
    private final AtomicBoolean healthTracked = new AtomicBoolean();

    ModuleContextImpl(JavaPlugin plugin, ModuleManager manager, ModuleDescriptor descriptor) {
        this.plugin = plugin;
        this.manager = manager;
        this.descriptor = descriptor;
        this.dataFolder = new File(plugin.getDataFolder(), "module-data/" + descriptor.id());
        if (!dataFolder.isDirectory() && !dataFolder.mkdirs()) {
            throw new IllegalStateException("Could not create module data folder " + dataFolder);
        }
        this.config = YamlConfiguration.loadConfiguration(new File(dataFolder, "config.yml"));
        this.asyncExecutor = manager.asyncExecutor();
    }

    @Override public String moduleId() { return descriptor.id(); }
    @Override public Logger logger() { return plugin.getLogger(); }
    @Override public File dataFolder() { return dataFolder; }
    @Override public ConfigurationSection config() { return config; }

    @Override
    public MainThread mainThread() {
        return new MainThread() {
            @Override public void execute(Runnable task) {
                Runnable owned = () -> manager.runCallback(descriptor.id(), "main-thread execute", task);
                if (!open.get() || !plugin.isEnabled()) return;
                if (Bukkit.isPrimaryThread()) {
                    owned.run();
                    return;
                }
                AtomicReference<Registration> ownedRef = new AtomicReference<>();
                BukkitTask scheduled = plugin.getServer().getScheduler().runTask(plugin, () -> {
                    try {
                        if (open.get()) owned.run();
                    } finally {
                        Registration registration = ownedRef.get();
                        if (registration != null) registration.close();
                    }
                });
                Registration registration = trackTask(scheduled);
                ownedRef.set(registration);
            }
            @Override public Registration later(long delayTicks, Runnable task) {
                if (!open.get() || !plugin.isEnabled()) return () -> {};
                return trackTask(plugin.getServer().getScheduler().runTaskLater(plugin,
                    () -> {
                        if (open.get()) manager.runCallback(descriptor.id(), "scheduled once", task);
                    }, delayTicks));
            }
            @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) {
                if (!open.get() || !plugin.isEnabled()) return () -> {};
                return trackTask(plugin.getServer().getScheduler().runTaskTimer(plugin,
                    () -> {
                        if (open.get()) manager.runCallback(descriptor.id(), "scheduled repeating", task);
                    }, delayTicks, periodTicks));
            }
        };
    }

    @Override
    public AsyncExecutor async() {
        return task -> {
            if (!open.get()) return;
            AtomicReference<Registration> ownedRef = new AtomicReference<>();
            Future<?> future = asyncExecutor.submit(() -> {
                try {
                    if (open.get()) {
                        manager.runGuardedCallback(descriptor.id(), "async task", task);
                    }
                } finally {
                    Registration owned = ownedRef.get();
                    if (owned != null) owned.close();
                }
            });
            Registration owned = track(() -> future.cancel(true));
            ownedRef.set(owned);
            if (future.isDone()) owned.close();
        };
    }

    @Override
    public AsyncExecutor durableAsync() {
        return task -> {
            if (!open.get()) return;
            manager.executeDurable(descriptor.id(), task);
        };
    }

    @Override
    public ListenerRegistry listeners() {
        return this::registerOwnedListener;
    }

    private Registration registerOwnedListener(Listener listener) {
        Listener owner = new Listener() {};
        int registered = 0;
        for (Method method : listener.getClass().getMethods()) {
            EventHandler annotation = method.getAnnotation(EventHandler.class);
            if (annotation == null) continue;
            Class<?>[] parameters = method.getParameterTypes();
            if (parameters.length != 1 || !Event.class.isAssignableFrom(parameters[0])) {
                throw new IllegalArgumentException("Invalid @EventHandler method " + method);
            }
            @SuppressWarnings("unchecked")
            Class<? extends Event> eventType = (Class<? extends Event>) parameters[0];
            if (!method.trySetAccessible()) {
                throw new IllegalArgumentException("Cannot access @EventHandler method " + method);
            }
            plugin.getServer().getPluginManager().registerEvent(
                eventType,
                owner,
                annotation.priority(),
                (ignored, event) -> {
                    if (!eventType.isInstance(event)) return;
                    manager.runIsolatedCallback(
                        descriptor.id(), "listener " + method.getName(), () -> {
                            try {
                                method.invoke(listener, event);
                            } catch (InvocationTargetException wrapped) {
                                Throwable cause = wrapped.getCause();
                                if (cause instanceof RuntimeException runtime) throw runtime;
                                if (cause instanceof Error error) throw error;
                                throw new IllegalStateException(cause);
                            } catch (ReflectiveOperationException reflection) {
                                throw new IllegalStateException(reflection);
                            }
                        });
                },
                plugin,
                annotation.ignoreCancelled());
            registered++;
        }
        if (registered == 0) {
            throw new IllegalArgumentException(
                "Listener " + listener.getClass().getName() + " has no public @EventHandler methods");
        }
        return track(() -> HandlerList.unregisterAll(owner));
    }

    @Override
    public CommandRegistry commands() {
        return new CommandRegistry() {
            @Override public Registration contribute(LiteralArgumentBuilder<CommandSourceStack> node) {
                return track(manager.contributeCommand(descriptor.id(), node));
            }
            @Override public boolean availableImmediately() { return true; }
        };
    }

    @Override
    public CapabilityRegistry capabilities() {
        return new CapabilityRegistry() {
            @Override public <T> Registration provide(Capability<T> capability, T implementation) {
                return track(manager.capabilities().provide(capability, implementation));
            }

            @Override public <T> Optional<T> find(Capability<T> capability) {
                return manager.capabilities().find(capability);
            }

            @Override public <T> Registration watch(
                Capability<T> capability,
                Consumer<T> available,
                Runnable unavailable
            ) {
                return track(manager.capabilities().watch(
                    capability,
                    implementation -> manager.runIsolatedCallback(
                        descriptor.id(), "capability available " + capability.id(),
                        () -> available.accept(implementation)),
                    () -> manager.runIsolatedCallback(
                        descriptor.id(), "capability unavailable " + capability.id(), unavailable)));
            }

            @Override public Set<String> availableIds() {
                return manager.capabilities().availableIds();
            }
        };
    }
    @Override public RuntimeMaterializerRegistry runtimeMaterializers() {
        return materializer -> track(manager.runtimeMaterializers(descriptor.id()).register(materializer));
    }
    @Override public FrameRegistry frames() {
        return (type, handler) -> track(manager.registerFrameHandler(descriptor.id(), type, handler));
    }
    @Override public ModuleRegistry modules() { return manager; }
    @Override public ServerFiles serverFiles() {
        Path theatronFolder = theatronFolder();
        return new KernelServerFiles(theatronFolder.getParent().getParent(), theatronFolder, Clock.systemUTC());
    }
    @Override public Optional<ServerFileChanges> serverFileChanges() {
        if (!KernelServerFileChanges.MODULE_ID.equals(descriptor.id())) return Optional.empty();
        Path theatronFolder = theatronFolder();
        return Optional.of(new KernelServerFileChanges(
            theatronFolder.getParent().getParent(), theatronFolder, kernelJars(),
            dataFolder.toPath().resolve("backups"), Clock.systemUTC()));
    }
    @Override public com.apeyron.theatron.api.provider.ManagedProviders managedProviders() {
        var kernel = manager.managedProviders();
        return new com.apeyron.theatron.api.provider.ManagedProviders() {
            @Override public Optional<Origin> origin(String providerName) { return kernel.origin(providerName); }
            @Override public boolean ownsConfiguration(String providerName) { return kernel.ownsConfiguration(providerName); }
            @Override public boolean seedPending(String providerName) { return kernel.seedPending(providerName); }
            @Override public java.util.concurrent.CompletableFuture<Void> completeSeed(String providerName) {
                return kernel.completeSeed(providerName);
            }
            // Commits arrive on the provisioning worker; each one reaches the module on the main
            // thread, isolated, and stops when the module is disabled.
            @Override public Registration onPlanCommitted(Consumer<PlanCommit> listener) {
                return track(kernel.onPlanCommitted(commit -> mainThread().execute(() -> listener.accept(commit))));
            }
        };
    }
    @Override public void publishHealth(JsonObject report) {
        if (!open.get()) return;
        manager.publishHealth(descriptor.id(), report);
        // One revocation for however many reports: disabling the module withdraws the latest.
        if (healthTracked.compareAndSet(false, true)) track(() -> manager.publishHealth(descriptor.id(), null));
    }
    @Override public void send(String frame) { manager.send(frame); }
    @Override public void sendMap(String coalesceKey, String frame) {
        manager.sendMap(coalesceKey, frame);
    }
    @Override public boolean sendMapBatch(
        String replacementKey, List<String> frames, MapBatchDelivery delivery
    ) {
        return manager.sendMapBatch(replacementKey, frames, delivery);
    }

    private Path theatronFolder() {
        return plugin.getDataFolder().toPath().toAbsolutePath().normalize();
    }

    /** The jar this kernel runs from and the update Paper would swap in for it on restart. */
    private List<Path> kernelJars() {
        try {
            Method getFile = JavaPlugin.class.getDeclaredMethod("getFile");
            getFile.setAccessible(true);
            Path jar = ((File) getFile.invoke(plugin)).toPath().toAbsolutePath().normalize();
            Path update = plugin.getServer().getUpdateFolderFile().toPath().resolve(jar.getFileName());
            return List.of(jar, update);
        } catch (ReflectiveOperationException | RuntimeException unresolvable) {
            throw new IllegalStateException("Could not resolve the Theatron kernel jar", unresolvable);
        }
    }

    private Registration trackTask(BukkitTask task) { return track(task::cancel); }
    private synchronized Registration track(Registration registration) {
        OwnedRegistration owned = new OwnedRegistration(registration);
        if (!open.get()) {
            owned.close();
            return owned;
        }
        registrations.add(owned);
        return owned;
    }

    @Override
    public void close() {
        if (!open.compareAndSet(true, false)) return;
        List<Registration> owned;
        synchronized (this) {
            owned = new ArrayList<>(registrations);
            registrations.clear();
        }
        Collections.reverse(owned);
        for (Registration registration : owned) {
            try { registration.close(); }
            catch (RuntimeException | LinkageError e) { logger().warning("Failed to revoke " + descriptor.id() + " resource: " + e.getMessage()); }
        }
    }

    private final class OwnedRegistration implements Registration {
        private final Registration delegate;
        private final AtomicBoolean open = new AtomicBoolean(true);

        private OwnedRegistration(Registration delegate) {
            this.delegate = delegate;
        }

        @Override
        public void close() {
            if (!open.compareAndSet(true, false)) return;
            try {
                delegate.close();
            } finally {
                synchronized (ModuleContextImpl.this) {
                    registrations.remove(this);
                }
            }
        }
    }
}
