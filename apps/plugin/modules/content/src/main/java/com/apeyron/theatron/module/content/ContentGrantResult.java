package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.chat.ChatPresentation;
import com.google.gson.JsonObject;
import net.kyori.adventure.text.Component;

import java.util.UUID;

/** One local, structured result for an authorized custom-item grant attempt. */
record ContentGrantResult(
    Outcome outcome,
    String sender,
    UUID targetId,
    String resourceKey,
    Integer requestedAmount,
    int insertedAmount,
    int droppedAmount,
    String activeDeploymentId
) {
    enum Outcome {
        SUCCESS,
        UNKNOWN_OR_INACTIVE,
        INVALID_AMOUNT,
        PLAYER_NOT_ONLINE
    }

    /** The chat refusal every grant surface shows; null for a success, whose feedback each surface words itself. */
    Component refusal() {
        return switch (outcome) {
            case SUCCESS -> null;
            case INVALID_AMOUNT -> ChatPresentation.error("Amount must be a whole number from 1 to 64.");
            case PLAYER_NOT_ONLINE -> ChatPresentation.error("Player is not online.");
            case UNKNOWN_OR_INACTIVE -> ChatPresentation.error("Unknown or inactive custom item.");
        };
    }

    String logLine() {
        JsonObject event = new JsonObject();
        event.addProperty("event", "content.item.grant");
        event.addProperty("outcome", outcome.name().toLowerCase(java.util.Locale.ROOT));
        event.addProperty("sender", sender);
        if (targetId == null) event.add("targetId", null);
        else event.addProperty("targetId", targetId.toString());
        if (resourceKey == null) event.add("resourceKey", null);
        else event.addProperty("resourceKey", resourceKey);
        if (requestedAmount == null) event.add("requestedAmount", null);
        else event.addProperty("requestedAmount", requestedAmount);
        event.addProperty("insertedAmount", insertedAmount);
        event.addProperty("droppedAmount", droppedAmount);
        if (activeDeploymentId == null) event.add("activeDeploymentId", null);
        else event.addProperty("activeDeploymentId", activeDeploymentId);
        return event.toString();
    }
}
