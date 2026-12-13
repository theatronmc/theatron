package com.apeyron.theatron.api.ui;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.Registration;

import java.util.Set;

/**
 * Where client modules contribute renderers (ADR-0151 §3). Several renderers may serve one
 * primitive; per viewer the highest-priority one whose required traits the viewer's profile holds
 * is chosen. Closing the registration withdraws the renderer and closes its open prompts with
 * {@link PromptAnswers.Reason#RENDERER_UNAVAILABLE}. A contributor closes it when it is disabled.
 */
public interface UiRenderers {
    Capability<UiRenderers> CAPABILITY = new Capability<>("theatron:ui-renderers", UiRenderers.class);

    /** The baseline renderer's priority; a contribution must rank above it to be preferred. */
    int BASELINE_PRIORITY = 0;

    Registration contribute(PromptRenderer renderer, Set<ViewerTrait> requires, int priority);
}
