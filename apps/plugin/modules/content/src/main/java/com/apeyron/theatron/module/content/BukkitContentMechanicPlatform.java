package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.ListenerRegistry;
import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;

import java.util.Objects;

/** Prepares deployment-owned Bukkit handlers for the frozen mechanic capability set. */
final class BukkitContentMechanicPlatform implements ContentMechanicRegistry.MechanicPlatform {
    private final ListenerRegistry listeners;
    private final ContentItemFactory items;
    private final ContentBackpackStateStore backpacks;
    private final ContentContainerSessions containers;
    private final MainThread mainThread;

    BukkitContentMechanicPlatform(
        ListenerRegistry listeners,
        ContentItemFactory items,
        ContentBackpackStateStore backpacks,
        ContentContainerSessions containers,
        MainThread mainThread
    ) {
        this.listeners = Objects.requireNonNull(listeners, "listener registry");
        this.items = Objects.requireNonNull(items, "content item factory");
        this.backpacks = Objects.requireNonNull(backpacks, "backpack state store");
        this.containers = Objects.requireNonNull(containers, "container sessions");
        this.mainThread = Objects.requireNonNull(mainThread, "main thread");
    }

    @Override
    public ContentMechanicRegistry.PreparedMechanicHandler prepare(String handlerId, ContentPlan plan) {
        return switch (handlerId) {
            case ContentMechanicRegistry.BACKPACK -> {
                BukkitBackpackMechanicListener listener = new BukkitBackpackMechanicListener(plan, items, backpacks, containers, mainThread);
                yield prepared("backpack", listener, () -> {}, listener);
            }
            case ContentMechanicRegistry.RECIPES -> {
                BukkitContentCraftListener listener = new BukkitContentCraftListener(plan, items);
                yield prepared("recipes", listener, () -> {}, () -> {});
            }
            case ContentMechanicRegistry.SOULBOUND -> {
                BukkitSoulboundListener listener = new BukkitSoulboundListener(plan, items);
                yield prepared("soulbound", listener, () -> {}, () -> {});
            }
            case ContentMechanicRegistry.SMELTING -> {
                BukkitSmeltingListener listener = new BukkitSmeltingListener(plan, items);
                yield prepared("smelting", listener, () -> {}, listener);
            }
            case ContentMechanicRegistry.STATIONS -> {
                BukkitContentStationListener listener = new BukkitContentStationListener(plan, items);
                yield prepared("stations", listener, () -> {}, () -> {});
            }
            default -> throw new IllegalArgumentException("unknown Bukkit mechanic handler: " + handlerId);
        };
    }

    private ContentMechanicRegistry.PreparedMechanicHandler prepared(
        String name,
        org.bukkit.event.Listener listener,
        Runnable start,
        AutoCloseable lifecycle
    ) {
        return new ContentMechanicRegistry.PreparedMechanicHandler() {
            private Registration registration;
            private boolean applied;
            private boolean closeRequested;
            private boolean closed;

            @Override
            public void apply() {
                if (closed || closeRequested) throw new IllegalStateException(name + " mechanic handler is closed");
                if (applied) throw new IllegalStateException(name + " mechanic handler is already applied");
                applied = true;
                registration = Objects.requireNonNull(
                    listeners.register(listener), "listener registration");
                start.run();
            }

            @Override
            public void close() throws Exception {
                if (closed) return;
                closeRequested = true;
                Exception failure = null;
                try {
                    lifecycle.close();
                } catch (Exception closeFailure) {
                    failure = closeFailure;
                }
                if (registration != null) {
                    try {
                        registration.close();
                        registration = null;
                    } catch (RuntimeException registrationFailure) {
                        if (failure == null) failure = registrationFailure;
                        else failure.addSuppressed(registrationFailure);
                    }
                }
                closed = failure == null;
                if (failure != null) throw failure;
            }
        };
    }
}
