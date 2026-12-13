package com.apeyron.theatron.api.ui;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.Registration;
import org.bukkit.entity.Player;

import java.util.Set;

/**
 * How a client module states what one player's client can or cannot do (ADR-0151 §4). A viewer's
 * profile is the default (Java) traits, plus every live contribution's {@code add}, minus its
 * {@code remove}. Closing the registration withdraws the facts; all facts end when the player quits.
 * A feature core never reads a profile.
 */
public interface ViewerFacts {
    Capability<ViewerFacts> CAPABILITY = new Capability<>("theatron:viewer-facts", ViewerFacts.class);

    Registration contribute(Player viewer, Set<ViewerTrait> add, Set<ViewerTrait> remove);
}
