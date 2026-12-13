package com.apeyron.theatron.api.content;

/**
 * Marks Content's protection-policy query for a removal it is about to make, not a committed block break.
 * Protection listeners may inspect/cancel it; gameplay observers must ignore it.
 */
public interface ContentRemovalPreflight {}
