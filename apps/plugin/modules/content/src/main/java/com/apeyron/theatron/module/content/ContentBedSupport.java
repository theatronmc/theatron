package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import org.bukkit.Bukkit;
import org.bukkit.plugin.Plugin;

import java.util.Optional;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * Whether this server can show furniture beds: only with the PacketEvents plugin enabled (a soft dependency of Content, never a
 * requirement). {@link PacketEventsBedPresentation} is only ever named from {@link #presentation}, after the check, so a server
 * without PacketEvents never loads a PacketEvents class.
 */
final class ContentBedSupport {
    static final String PACKET_EVENTS_PLUGIN = "packetevents";
    private static final String PACKET_EVENTS_API = "com.github.retrooper.packetevents.PacketEvents";

    private ContentBedSupport() {}

    /** The PacketEvents plugin is enabled and its API is visible to Content's class loader. */
    static boolean packetEvents() {
        Plugin plugin = Bukkit.getPluginManager().getPlugin(PACKET_EVENTS_PLUGIN);
        if (plugin == null || !plugin.isEnabled()) return false;
        try {
            Class.forName(PACKET_EVENTS_API, false, ContentBedSupport.class.getClassLoader());
            return true;
        } catch (ClassNotFoundException | LinkageError missing) {
            return false;
        }
    }

    /** The PacketEvents presentation when PacketEvents is there; empty (beds unavailable) otherwise, or when it cannot start. */
    static Optional<BedPresentation> presentation(MainThread main, Consumer<UUID> leaveBed, Logger logger) {
        if (!packetEvents()) return Optional.empty();
        try {
            return Optional.of(PacketEventsBedPresentation.create(main, leaveBed));
        } catch (RuntimeException | LinkageError failure) {
            logger.log(Level.WARNING, "PacketEvents is enabled but furniture beds could not start; beds are unavailable", failure);
            return Optional.empty();
        }
    }
}
