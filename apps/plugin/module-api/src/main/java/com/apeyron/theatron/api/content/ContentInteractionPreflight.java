package com.apeyron.theatron.api.content;

/**
 * Marks a {@code PlayerInteractEntityEvent} Content raises only to ask protection whether a player may use a furniture instance
 * (an Extension's admission request). Protection plugins see it as the real interaction it asks about; gameplay observers ignore
 * it, since nothing was clicked.
 */
public interface ContentInteractionPreflight {}
