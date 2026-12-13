package com.apeyron.theatron.api.ui;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.Registration;
import org.bukkit.entity.Player;

/**
 * The Prompt controls every renderer shares (Sprint 197.4): while a renderer holds a viewer's
 * controls, the hotbar moves the selection and the client's confirm gesture confirms. The {@code ui}
 * module owns the mapping and picks the gesture from the viewer's profile: a jump where the client
 * honours jump strength ({@link ViewerTrait#JUMP_STRENGTH}), otherwise a left click or a tap, into the
 * air or on an entity (the hit is cancelled). So the chat renderer and any client renderer read the
 * same inputs the same way. One holder per viewer: a new capture replaces the previous one. Called
 * on the main thread.
 */
public interface PromptInput {
    Capability<PromptInput> CAPABILITY = new Capability<>("theatron:prompt-input", PromptInput.class);

    /** Routes the viewer's controls to {@code controls} until the registration is closed or they quit. */
    Registration capture(Player viewer, Controls controls);

    interface Controls {
        /** One hotbar step (-1 or +1). Returns whether it moved something, so the slot change is cancelled. */
        boolean move(int delta);

        /** The viewer made the confirm gesture. */
        void confirm();
    }
}
