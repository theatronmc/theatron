package com.apeyron.theatron.module.ui;

import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ui.PromptAnswers;
import com.apeyron.theatron.api.ui.PromptHandle;
import com.apeyron.theatron.api.ui.PromptRenderer;
import com.apeyron.theatron.api.ui.PromptView;
import com.apeyron.theatron.api.ui.Ui;
import com.apeyron.theatron.api.ui.UiRenderers;
import com.apeyron.theatron.api.ui.ViewerFacts;
import com.apeyron.theatron.api.ui.ViewerTrait;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerQuitEvent;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * The renderer registry and the Viewer Profiles (ADR-0151 §3–4): a module-local registry that holds
 * several renderers for the Prompt primitive, not a change to the kernel's one-provider capabilities.
 * Every call arrives on the main thread.
 */
final class UiService implements Ui, UiRenderers, ViewerFacts, Listener {
    /** What a Java client does: the profile of a viewer nobody stated facts about. */
    static final Set<ViewerTrait> DEFAULT_TRAITS = Set.copyOf(EnumSet.of(
        ViewerTrait.DISPLAY_ENTITIES, ViewerTrait.CUSTOM_GLYPHS, ViewerTrait.SIDEBAR_BLANK_SCORES,
        ViewerTrait.JUMP_STRENGTH));

    private final Logger logger;
    private final Contribution baseline;
    private final List<Contribution> renderers = new ArrayList<>();
    private final Map<UUID, List<Fact>> facts = new HashMap<>();
    private final Map<UUID, OpenPrompt> open = new HashMap<>();
    private long order;

    UiService(PromptRenderer baseline, Logger logger) {
        this.logger = logger;
        this.baseline = new Contribution(baseline, Set.of(), BASELINE_PRIORITY, order++);
        renderers.add(this.baseline);
    }

    @Override
    public Registration contribute(PromptRenderer renderer, Set<ViewerTrait> requires, int priority) {
        Contribution contribution = new Contribution(Objects.requireNonNull(renderer, "renderer"),
            Set.copyOf(requires), priority, order++);
        renderers.add(contribution);
        renderers.sort(Comparator.comparingInt((Contribution c) -> -c.priority).thenComparingLong(c -> c.order));
        return () -> withdraw(contribution);
    }

    @Override
    public Registration contribute(Player viewer, Set<ViewerTrait> add, Set<ViewerTrait> remove) {
        UUID viewerId = viewer.getUniqueId();
        Fact fact = new Fact(Set.copyOf(add), Set.copyOf(remove));
        facts.computeIfAbsent(viewerId, ignored -> new ArrayList<>()).add(fact);
        return () -> {
            List<Fact> current = facts.get(viewerId);
            if (current == null) return;
            current.remove(fact);
            if (current.isEmpty()) facts.remove(viewerId);
        };
    }

    /** The default traits, plus every live fact's additions, minus every live fact's removals. */
    Set<ViewerTrait> profile(UUID viewerId) {
        EnumSet<ViewerTrait> traits = EnumSet.copyOf(DEFAULT_TRAITS);
        List<Fact> stated = facts.getOrDefault(viewerId, List.of());
        stated.forEach(fact -> traits.addAll(fact.add));
        stated.forEach(fact -> traits.removeAll(fact.remove));
        return traits;
    }

    @Override
    public PromptHandle prompt(Player viewer, PromptView view, PromptAnswers answers) {
        UUID viewerId = viewer.getUniqueId();
        Set<ViewerTrait> profile = profile(viewerId);
        OpenPrompt previous = open.remove(viewerId);
        boolean opened = false;
        try {
            PromptHandle handle = openFirst(viewer, viewerId, profile, view, answers, previous);
            opened = true;
            return handle;
        } finally {
            // Nothing opened (the baseline threw): the previous prompt was never touched, so it stays
            // the viewer's open prompt rather than an orphan no later prompt would replace.
            if (!opened && previous != null) open.putIfAbsent(viewerId, previous);
        }
    }

    private PromptHandle openFirst(
        Player viewer, UUID viewerId, Set<ViewerTrait> profile, PromptView view, PromptAnswers answers,
        OpenPrompt previous
    ) {
        for (Contribution contribution : List.copyOf(renderers)) {
            if (!profile.containsAll(contribution.requires) || !accepts(contribution, view)) continue;
            OpenPrompt next = new OpenPrompt(viewerId, contribution, answers);
            try {
                next.handle = contribution.renderer.open(viewer, view, next);
            } catch (RuntimeException | LinkageError failure) {
                if (contribution == baseline) throw failure;
                warn(contribution, "failed to open; falling back", failure);
                continue;
            }
            // Another renderer's presentation comes down only once this one drew, so a renderer
            // that fails to open never makes the previous one restart.
            if (previous != null && previous.contribution != contribution) previous.takeDown();
            contribution.prompts.add(next);
            open.put(viewerId, next);
            if (previous != null) previous.end(PromptAnswers.Reason.REPLACED);
            return next;
        }
        throw new IllegalStateException("The baseline renderer matches every viewer");
    }

    private boolean accepts(Contribution contribution, PromptView view) {
        try {
            return contribution.renderer.accepts(view);
        } catch (RuntimeException | LinkageError failure) {
            if (contribution == baseline) throw failure;
            warn(contribution, "failed to answer accepts; skipping it", failure);
            return false;
        }
    }

    /** A failing renderer is logged at its 1st, 2nd, 4th, 8th… failure, never once per line. */
    private void warn(Contribution contribution, String what, Throwable failure) {
        long count = ++contribution.failures;
        if ((count & (count - 1)) != 0) return;
        logger.log(Level.WARNING, "[Theatron] A prompt renderer " + what + " (failure " + count + ").", failure);
    }

    /** The viewer left: their facts and prompts end silently; features own their quit policy. */
    @EventHandler(priority = EventPriority.MONITOR)
    public void onQuit(PlayerQuitEvent event) {
        forget(event.getPlayer().getUniqueId());
    }

    void forget(UUID viewerId) {
        facts.remove(viewerId);
        OpenPrompt prompt = open.remove(viewerId);
        if (prompt != null) prompt.contribution.prompts.remove(prompt);
    }

    private void withdraw(Contribution contribution) {
        if (!renderers.remove(contribution)) return;
        for (OpenPrompt prompt : List.copyOf(contribution.prompts)) {
            open.remove(prompt.viewerId, prompt);
            prompt.takeDown();
            prompt.end(PromptAnswers.Reason.RENDERER_UNAVAILABLE);
        }
    }

    private static final class Contribution {
        private final PromptRenderer renderer;
        private final Set<ViewerTrait> requires;
        private final int priority;
        private final long order;
        private final List<OpenPrompt> prompts = new ArrayList<>();
        private long failures;

        private Contribution(PromptRenderer renderer, Set<ViewerTrait> requires, int priority, long order) {
            this.renderer = renderer;
            this.requires = requires;
            this.priority = priority;
            this.order = order;
        }
    }

    private record Fact(Set<ViewerTrait> add, Set<ViewerTrait> remove) {}

    /**
     * One prompt as the feature sees it. It forwards the renderer's answers until the prompt ends,
     * and ends at most once: the feature's close, the renderer's close, a replacement or a withdrawal.
     */
    private final class OpenPrompt implements PromptHandle, PromptAnswers {
        private final UUID viewerId;
        private final Contribution contribution;
        private final PromptAnswers answers;
        private PromptHandle handle;
        private boolean ended;
        private boolean takenDown;

        private OpenPrompt(UUID viewerId, Contribution contribution, PromptAnswers answers) {
            this.viewerId = viewerId;
            this.contribution = contribution;
            this.answers = answers;
        }

        @Override public void update(PromptView view) {
            if (ended || handle == null) return;
            try {
                handle.update(view);
            } catch (RuntimeException | LinkageError failure) {
                if (contribution == baseline) throw failure;
                warn(contribution, "failed to update; asking again", failure);
                untrack();
                takeDown();
                end(Reason.RENDERER_UNAVAILABLE);
            }
        }

        @Override public void close() {
            if (ended) return;
            ended = true;
            untrack();
            takeDown();
        }

        @Override public boolean interact() {
            if (ended || handle == null) return false;
            try {
                return handle.interact();
            } catch (RuntimeException | LinkageError failure) {
                if (contribution == baseline) throw failure;
                warn(contribution, "failed an interaction", failure);
                return false;
            }
        }

        @Override public void onContinue() { if (!ended) answers.onContinue(); }
        @Override public void onChoose(int index) { if (!ended) answers.onChoose(index); }
        @Override public void onReply(String text) { if (!ended) answers.onReply(text); }

        @Override public void onClosed(Reason reason) {
            if (ended) return;
            untrack();
            end(reason);
        }

        private void untrack() {
            open.remove(viewerId, this);
            contribution.prompts.remove(this);
        }

        /** The renderer's presentation comes down; the feature is not answered. */
        private void takeDown() {
            if (handle == null || takenDown) return;
            takenDown = true;
            try {
                handle.close();
            } catch (RuntimeException | LinkageError failure) {
                logger.log(Level.WARNING, "[Theatron] A prompt renderer failed to close.", failure);
            }
        }

        private void end(Reason reason) {
            contribution.prompts.remove(this);
            if (ended) return;
            ended = true;
            answers.onClosed(reason);
        }
    }
}
