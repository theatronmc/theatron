package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.chat.ChatPresentation;
import net.kyori.adventure.text.Component;

/**
 * What a player is told, on the action bar, when furniture is not placed. Silent where nothing was refused or where the refusal
 * is already explained: the Item used natively, and a protection plugin's own denial.
 */
final class ContentFurnitureFeedback {
    private ContentFurnitureFeedback() {}

    static Component placement(ContentFurnitureRuntime.Placement placement) {
        String text = switch (placement) {
            case RESERVED, NOT_FURNITURE, NATIVE_USE -> null;
            case GAME_MODE -> "Furniture cannot be placed in this game mode.";
            case UNAVAILABLE -> "Furniture cannot be placed here right now: this area is still loading or cannot be saved.";
            case FACE -> "This furniture cannot be placed on that side of a block.";
            case HEIGHT -> "This furniture does not fit within the world's height here.";
            case CHUNK -> "This furniture must fit inside one chunk: move it away from the chunk border.";
            case UNLOADED -> "This area is not loaded.";
            case BORDER -> "This furniture would cross the world border.";
            case OCCUPIED -> "There is not enough free space for this furniture.";
            case SUPPORT -> "This furniture cannot be placed on that block.";
            case ENTITY -> "Something is standing where this furniture would go.";
            case CAPACITY -> "Too many placements are in progress; try again in a moment.";
        };
        return text == null ? null : ChatPresentation.warning(text);
    }

    /** A click on furniture whose every seat is held. */
    static Component seatsTaken() { return ChatPresentation.warning("Every seat is taken."); }

    /** A click on furniture whose every bed is held. */
    static Component bedTaken() { return ChatPresentation.warning("Letto occupato"); }

    /** A click that could not lay the player down: they hold a seat, or something changed before they lay down. */
    static Component cannotLie() { return ChatPresentation.warning("Non puoi sdraiarti qui"); }

    /** A click on a bed on a server that cannot show beds (no PacketEvents). */
    static Component bedsUnavailable() { return ChatPresentation.warning("Letti non disponibili su questo server"); }

    /** A removal refused because a seated player has no safe place to be put down. */
    static Component seatedPlayerStays() {
        return ChatPresentation.warning("Someone is seated here and there is no safe place to put them down: the furniture stays.");
    }

    /** A removal refused, or not made yet, because of the furniture's container. */
    static Component storageStays(ContentFurnitureStorage.Gate gate) {
        String text = switch (gate) {
            case CLEAR -> null;
            case HOLDS -> "Empty this furniture's storage before removing it.";
            case WAIT -> "This furniture's storage is still saving; try again in a moment.";
            case QUARANTINED -> "This furniture's storage is quarantined, so the furniture stays. Its contents are kept; tell an operator.";
            case FAILING -> "This furniture's storage is not saving, so the furniture stays. Its contents are safe in memory; tell an operator.";
            case UNAVAILABLE -> "Furniture storage is not ready, so the furniture stays for now.";
        };
        return text == null ? null : ChatPresentation.warning(text);
    }

    /** A click on furniture whose container could not open for the player. */
    static Component storage(ContentFurnitureStorage.Tell tell) {
        return ChatPresentation.warning(switch (tell) {
            case REMOVING -> "This furniture is being removed.";
            case STARTING -> "Furniture storage is still starting. Try again shortly.";
            case QUARANTINED -> "This storage is quarantined: its contents are kept safe. Tell an operator.";
            case FAILING -> "This storage is not saving. Its contents are safe in memory; tell an operator.";
            case IN_USE -> "Someone else is using this storage.";
            case OTHER_CONTENT -> "This storage belongs to different Content.";
            case UNPREPARED -> "This storage could not be prepared. Try again shortly.";
        });
    }

    /** A removal asked of furniture its Item no longer places: retired by a publication, or waiting for one to land. */
    static Component retired(boolean decided) {
        return ChatPresentation.warning(decided
            ? "This furniture is no longer published: it stays as it is, with its contents."
            : "This furniture is waiting for the server's content to load; try again shortly.");
    }

    /** A click whose state transition asks for a permission the player does not hold. */
    static Component stateRefused() { return ChatPresentation.warning("You cannot change this furniture's state."); }

    /** A state change that could not be saved, so it did not happen. */
    static Component stateUnsaved() { return ChatPresentation.warning("This furniture's state could not be saved; nothing changed."); }

    /** A click in a furniture container's view that it refused. */
    static Component backpackInStorage() { return ChatPresentation.error("A backpack cannot be kept in furniture storage."); }

    static Component beyondCapacity() {
        return ChatPresentation.warning("These rows only give items back: this storage holds less than it used to.");
    }

    static Component resolution(ContentFurnitureRuntime.Resolution resolution) {
        String text = switch (resolution) {
            case STALE -> "The furniture was not placed: something changed before it could stand. Nothing was used.";
            case FAILED -> "The furniture could not be placed. Nothing was used.";
            case COMMITTED, REMOVED, CLOSED, DENIED -> null;
        };
        return text == null ? null : ChatPresentation.warning(text);
    }
}
