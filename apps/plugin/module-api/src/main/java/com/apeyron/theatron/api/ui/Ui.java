package com.apeyron.theatron.api.ui;

import com.apeyron.theatron.api.Capability;
import org.bukkit.entity.Player;

/**
 * What a feature core asks for (ADR-0151 §1): a UI Primitive for one viewer. The best renderer for
 * that viewer's profile draws it; the baseline renderer always can. One prompt per viewer: a new one
 * replaces the previous one, which is closed with {@link PromptAnswers.Reason#REPLACED}.
 */
public interface Ui {
    Capability<Ui> CAPABILITY = new Capability<>("theatron:ui", Ui.class);

    PromptHandle prompt(Player viewer, PromptView view, PromptAnswers answers);
}
