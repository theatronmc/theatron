package com.apeyron.theatron.api;

import org.bukkit.event.Listener;

/** Registers Bukkit listeners in the module's revocation ledger. */
public interface ListenerRegistry {
    Registration register(Listener listener);
}
