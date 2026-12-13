package com.apeyron.theatron.module.bedrock;

import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ui.PromptRenderer;
import com.apeyron.theatron.api.ui.UiRenderers;
import com.apeyron.theatron.api.ui.ViewerFacts;
import com.apeyron.theatron.api.ui.ViewerTrait;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.event.player.PlayerQuitEvent;

import java.util.HashMap;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;

/**
 * What Bedrock Support tells the {@code ui} module (ADR-0151): a Floodgate player's client has forms
 * and lacks display entities, glyph fonts, blank sidebar scores (ADR-0147 research) and jump strength
 * (it jumps whatever the attribute says, so {@code ui} confirms Prompts with a click or tap), and the speech
 * bubble renderer draws their Prompts. Everything is withdrawn when this module goes, and Bedrock players
 * fall back to the chat renderer. Main thread only.
 */
final class BedrockViewers implements Listener {
    static final int BEDROCK_PRIORITY = UiRenderers.BASELINE_PRIORITY + 100;
    static final Set<ViewerTrait> ADD = Set.of(ViewerTrait.FORMS);
    static final Set<ViewerTrait> REMOVE = Set.of(
        ViewerTrait.DISPLAY_ENTITIES, ViewerTrait.CUSTOM_GLYPHS, ViewerTrait.SIDEBAR_BLANK_SCORES,
        ViewerTrait.JUMP_STRENGTH);

    private final Function<UUID, Optional<Boolean>> floodgatePlayer;
    private final Map<UUID, Registration> facts = new HashMap<>();
    private ViewerFacts viewerFacts;
    private Registration renderer;

    BedrockViewers(Function<UUID, Optional<Boolean>> floodgatePlayer) {
        this.floodgatePlayer = floodgatePlayer;
    }

    void factsAvailable(ViewerFacts available, Iterable<? extends Player> online) {
        viewerFacts = available;
        online.forEach(this::state);
    }

    void factsUnavailable() {
        viewerFacts = null;
        facts.clear();
    }

    /** The renderer requires {@code FORMS}: the trait only a Floodgate (Bedrock) client carries. */
    void renderersAvailable(UiRenderers renderers, PromptRenderer bedrock) {
        if (renderer != null) renderer.close();
        renderer = renderers.contribute(bedrock, ADD, BEDROCK_PRIORITY);
    }

    void renderersUnavailable() {
        renderer = null;
    }

    /** Everything this module told {@code ui}, withdrawn. */
    void close() {
        if (renderer != null) renderer.close();
        renderer = null;
        facts.values().forEach(Registration::close);
        facts.clear();
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onJoin(PlayerJoinEvent event) {
        if (event.getPlayer().isOnline()) state(event.getPlayer());
    }

    @EventHandler
    public void onQuit(PlayerQuitEvent event) {
        Registration stated = facts.remove(event.getPlayer().getUniqueId());
        if (stated != null) stated.close();
    }

    /** Floodgate knows a Bedrock player from the login on; unknown (no Floodgate) states nothing. */
    private void state(Player player) {
        if (viewerFacts == null || facts.containsKey(player.getUniqueId())) return;
        if (!floodgatePlayer.apply(player.getUniqueId()).orElse(false)) return;
        facts.put(player.getUniqueId(), viewerFacts.contribute(player, ADD, REMOVE));
    }
}
