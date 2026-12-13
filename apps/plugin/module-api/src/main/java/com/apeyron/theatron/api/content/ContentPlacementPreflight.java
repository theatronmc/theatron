package com.apeyron.theatron.api.content;

/**
 * Marks Content's protection-policy query, not a committed block placement.
 * Protection listeners may inspect/cancel it; gameplay observers must ignore it.
 */
public interface ContentPlacementPreflight {}
