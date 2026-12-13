package com.apeyron.theatron.module.bedrock;

import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ui.PromptRenderer;
import com.apeyron.theatron.api.ui.UiRenderers;
import com.apeyron.theatron.api.ui.ViewerFacts;
import com.apeyron.theatron.api.ui.ViewerTrait;
import org.bukkit.entity.Player;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

final class BedrockViewersTest {
    private final UUID bedrockId = UUID.randomUUID();
    private final Player bedrock = player(bedrockId);
    private final Player java = player(UUID.randomUUID());
    private final BedrockViewers viewers = new BedrockViewers(id -> id.equals(bedrockId) ? Optional.of(true) : Optional.of(false));

    @Test
    void aFloodgatePlayerGainsFormsAndLosesWhatGeyserCannotDraw() {
        RecordingFacts facts = new RecordingFacts();
        viewers.factsAvailable(facts, List.of(bedrock, java));

        assertEquals(List.of(bedrockId), facts.viewers);
        assertEquals(Set.of(ViewerTrait.FORMS), facts.added.getFirst());
        assertEquals(Set.of(ViewerTrait.DISPLAY_ENTITIES, ViewerTrait.CUSTOM_GLYPHS, ViewerTrait.SIDEBAR_BLANK_SCORES,
            ViewerTrait.JUMP_STRENGTH),
            facts.removed.getFirst());
    }

    @Test
    void withoutFloodgateNothingIsStated() {
        BedrockViewers noFloodgate = new BedrockViewers(id -> Optional.empty());
        RecordingFacts facts = new RecordingFacts();
        noFloodgate.factsAvailable(facts, List.of(bedrock));
        assertTrue(facts.viewers.isEmpty());
    }

    @Test
    void theFormsRendererRanksAboveTheBaselineOnFormsAndEverythingIsWithdrawnOnClose() {
        RecordingFacts facts = new RecordingFacts();
        RecordingRenderers renderers = new RecordingRenderers();
        viewers.factsAvailable(facts, List.of(bedrock));
        viewers.renderersAvailable(renderers, null);

        assertEquals(Set.of(ViewerTrait.FORMS), renderers.requires);
        assertTrue(renderers.priority > UiRenderers.BASELINE_PRIORITY);

        viewers.close();
        assertEquals(1, facts.closed);
        assertEquals(1, renderers.closed);
    }

    private static Player player(UUID id) {
        return (Player) Proxy.newProxyInstance(Player.class.getClassLoader(), new Class<?>[] { Player.class },
            (proxy, method, args) -> switch (method.getName()) {
                case "getUniqueId" -> id;
                case "isOnline" -> true;
                default -> null;
            });
    }

    private static final class RecordingFacts implements ViewerFacts {
        private final List<UUID> viewers = new ArrayList<>();
        private final List<Set<ViewerTrait>> added = new ArrayList<>();
        private final List<Set<ViewerTrait>> removed = new ArrayList<>();
        private int closed;

        @Override public Registration contribute(Player viewer, Set<ViewerTrait> add, Set<ViewerTrait> remove) {
            viewers.add(viewer.getUniqueId());
            added.add(add);
            removed.add(remove);
            return () -> closed++;
        }
    }

    private static final class RecordingRenderers implements UiRenderers {
        private Set<ViewerTrait> requires;
        private int priority;
        private int closed;

        @Override public Registration contribute(PromptRenderer renderer, Set<ViewerTrait> requires, int priority) {
            this.requires = requires;
            this.priority = priority;
            return () -> closed++;
        }
    }
}
