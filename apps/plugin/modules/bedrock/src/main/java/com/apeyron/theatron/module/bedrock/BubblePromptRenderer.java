package com.apeyron.theatron.module.bedrock;

import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.conversation.ConversationAnchor;
import com.apeyron.theatron.api.ui.PromptAnswers;
import com.apeyron.theatron.api.ui.PromptHandle;
import com.apeyron.theatron.api.ui.PromptInput;
import com.apeyron.theatron.api.ui.PromptRenderer;
import com.apeyron.theatron.api.ui.PromptView;
import net.kyori.adventure.key.Key;
import net.kyori.adventure.sound.Sound;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import org.bukkit.Location;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerQuitEvent;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.function.BiConsumer;
import java.util.function.Consumer;
import java.util.function.Predicate;
import java.util.function.Supplier;

/**
 * The Prompt renderer for Bedrock players (Sprint 197.4): non-modal and in the world. The line is a
 * speech bubble above the speaker, a {@code text_display} only this viewer receives (Geyser draws it
 * as a plain name tag facing the camera, keeping only colour and weight), wrapped and paged ("1/3").
 * The speaker's own name tag sits right below it, so the bubble carries only the words: quoted and
 * yellow, to tell it apart from that white name tag. A short click marks each new line the viewer
 * can see. The choices, or the continue hint, are in the action bar
 * ({@code ◀ Ask about the map · 2/3 ▶}). The controls come from {@link PromptInput}: the hotbar
 * selects as in chat; a Bedrock client does not honour jump strength, so {@code ui} confirms with a
 * left click or a tap (into the air or on the speaker, whose hit is cancelled) — the hints say "Tap"
 * on a touch screen, "Click" otherwise — and jumping stays a jump.
 *
 * <p>It declines a prompt with no speaker in the world, and one that takes a free reply, so the
 * {@code ui} module gives those to the chat renderer. While the speaker has no position (it
 * despawned, or is in another world) the bubble is taken down; the conversation's own policy ends
 * such a session. The typewriter hint is ignored: a bubble rewritten every tick over Geyser costs a
 * packet per tick per viewer for no reading benefit. Main thread only.
 */
final class BubblePromptRenderer implements PromptRenderer, Listener {
    static final int BUBBLE_WIDTH = 30;
    static final int BUBBLE_LINES = 4;
    /** Above a player-sized NPC and its own name tag. */
    static final double BUBBLE_HEIGHT = 2.6;
    static final int ACTION_BAR_REFRESH_TICKS = 40;
    static final double MOVE_EPSILON_SQUARED = 0.0025;
    /** Heard only by the viewer, once per line: the eye goes to the speaker without turning to chat. */
    static final Sound NEW_LINE = Sound.sound(Key.key("minecraft", "ui.button.click"), Sound.Source.MASTER, 0.35f, 1.4f);

    /** The per-viewer speech bubbles; the only packet code of this renderer. */
    interface BubbleSink {
        int spawn(Player viewer, ConversationAnchor.Position at, Component text);
        void text(Player viewer, int bubble, Component text);
        void move(Player viewer, int bubble, ConversationAnchor.Position at);
        void remove(Player viewer, int bubble);
    }

    private final BubbleSink bubbles;
    private final BiConsumer<Player, Component> actionBar;
    private final Consumer<Player> newLine;
    /** Whether the viewer plays on a touch screen: the hints say "Tap" there, "Click" elsewhere. */
    private final Predicate<Player> touch;
    private final Supplier<PromptInput> input;
    private final Map<UUID, Shown> shown = new HashMap<>();
    /** Counts this renderer's ticks: one tap delivered twice arrives within the same one. */
    private long ticks;

    BubblePromptRenderer(BubbleSink bubbles, Predicate<Player> touch, Supplier<PromptInput> input) {
        this(bubbles, Player::sendActionBar, viewer -> viewer.playSound(NEW_LINE), touch, input);
    }

    BubblePromptRenderer(BubbleSink bubbles, BiConsumer<Player, Component> actionBar, Consumer<Player> newLine,
                         Predicate<Player> touch, Supplier<PromptInput> input) {
        this.bubbles = bubbles;
        this.actionBar = actionBar;
        this.newLine = newLine;
        this.touch = touch;
        this.input = input;
    }

    /** A bubble needs a speaker in the world and the shared controls; a free reply needs typing. */
    @Override
    public boolean accepts(PromptView view) {
        return view.anchor() != null && !view.acceptsReply() && input.get() != null;
    }

    @Override
    public PromptHandle open(Player viewer, PromptView view, PromptAnswers answers) {
        Shown next = new Shown(viewer, view, answers, ticks);
        Shown previous = shown.put(viewer.getUniqueId(), next);
        if (previous != null) {
            // The next line of the same dialogue: the bubble and the controls stay, only the words change.
            next.bubble = previous.bubble;
            next.bubbleAt = previous.bubbleAt;
            next.controls = previous.controls;
            next.confirmedAt = previous.confirmedAt;
            previous.bubble = -1;
            previous.controls = null;
        }
        try {
            if (next.controls == null) next.capture();
            next.render();
        } catch (RuntimeException | LinkageError failure) {
            // `ui` gives the line to chat: nothing of this renderer may stay on the viewer.
            next.discard();
            throw failure;
        }
        // Heard only with something to look at: no cue while the speaker is out of sight.
        if (next.bubble >= 0) newLine.accept(viewer);
        return next;
    }

    /**
     * Keeps the bubble on its speaker (or down while it has no position) and the action bar up. A
     * viewer whose bubble fails loses only that prompt, asked again elsewhere: a failure escaping this
     * repeating task would quarantine the whole module, and with it the Java access guard.
     */
    void tick() {
        ticks++;
        for (Shown current : List.copyOf(shown.values())) {
            if (!current.viewer.isOnline() || !current.current()) continue;
            try {
                current.place();
                if (++current.ticksSinceBar >= ACTION_BAR_REFRESH_TICKS) current.showActionBar();
            } catch (RuntimeException | LinkageError failure) {
                current.discard();
                current.answers.onClosed(PromptAnswers.Reason.RENDERER_UNAVAILABLE);
            }
        }
    }

    @EventHandler
    public void onQuit(PlayerQuitEvent event) {
        Shown gone = shown.remove(event.getPlayer().getUniqueId());
        if (gone != null) gone.releaseControls();
    }

    /** Greedy word wrap; a word longer than the width is cut. */
    static List<String> wrap(String text, int width) {
        List<String> lines = new ArrayList<>();
        for (String paragraph : text.split("\n", -1)) {
            StringBuilder line = new StringBuilder();
            for (String word : paragraph.trim().split("\\s+")) {
                if (word.isEmpty()) continue;
                while (word.length() > width) {
                    if (!line.isEmpty()) {
                        lines.add(line.toString());
                        line.setLength(0);
                    }
                    lines.add(word.substring(0, width));
                    word = word.substring(width);
                }
                if (!line.isEmpty() && line.length() + 1 + word.length() > width) {
                    lines.add(line.toString());
                    line.setLength(0);
                }
                if (!line.isEmpty()) line.append(' ');
                line.append(word);
            }
            if (!line.isEmpty()) lines.add(line.toString());
        }
        return lines.isEmpty() ? List.of("") : lines;
    }

    /** The wrapped line cut into pages of {@code linesPerPage}. */
    static List<String> pages(String text, int width, int linesPerPage) {
        List<String> lines = wrap(text, width);
        List<String> pages = new ArrayList<>();
        for (int from = 0; from < lines.size(); from += linesPerPage) {
            pages.add(String.join("\n", lines.subList(from, Math.min(lines.size(), from + linesPerPage))));
        }
        return pages;
    }

    private static boolean moved(ConversationAnchor.Position from, ConversationAnchor.Position to) {
        return from == null || from.distanceSquared(to) > MOVE_EPSILON_SQUARED;
    }

    /** One prompt on one viewer; stale once another prompt took its place or it was closed. */
    private final class Shown implements PromptHandle {
        private final Player viewer;
        private final UUID viewerId;
        private final PromptAnswers answers;
        private final long openedAt;
        private PromptView view;
        private String text;
        private List<String> pages;
        private int page;
        private int selected;
        private int bubble = -1;
        private ConversationAnchor.Position bubbleAt;
        private Registration controls;
        private int ticksSinceBar;
        private long confirmedAt = -1;

        private Shown(Player viewer, PromptView view, PromptAnswers answers, long openedAt) {
            this.viewer = viewer;
            this.viewerId = viewer.getUniqueId();
            this.answers = answers;
            this.openedAt = openedAt;
            show(view);
        }

        private void show(PromptView next) {
            String nextText = next.body().toPlainText();
            if (!nextText.equals(text)) page = 0;
            if (selected >= next.choices().size()) selected = 0;
            view = next;
            text = nextText;
            pages = pages("«" + text + "»", BUBBLE_WIDTH, BUBBLE_LINES);
        }

        private boolean current() {
            return shown.get(viewerId) == this;
        }

        @Override
        public void update(PromptView next) {
            if (!current()) return;
            show(next);
            render();
        }

        @Override
        public void close() {
            if (!shown.remove(viewerId, this)) return;
            takeBubbleDown();
            actionBar.accept(viewer, Component.empty());
            releaseControls();
        }

        /** A right-click on the speaker reads like a click or a tap. */
        @Override
        public boolean interact() {
            if (!current()) return false;
            confirmOncePerTick();
            return true;
        }

        /**
         * A click, a tap or a right-click confirms at most once per tick and never in the tick the line
         * appeared: one Bedrock tap can arrive twice, or as a click and an interaction together, and
         * the second must not turn a page or answer a line the player has not seen.
         */
        private void confirmOncePerTick() {
            if (ticks == openedAt || ticks == confirmedAt) return;
            confirmedAt = ticks;
            confirm();
        }

        private void capture() {
            PromptInput controlsOwner = input.get();
            if (controlsOwner == null) return;
            // The controls outlive this line (the next line of the dialogue inherits them), so they
            // always act on whichever line the viewer is shown.
            controls = controlsOwner.capture(viewer, new PromptInput.Controls() {
                @Override public boolean move(int delta) {
                    Shown line = shown.get(viewerId);
                    return line != null && line.select(delta);
                }
                @Override public void confirm() {
                    Shown line = shown.get(viewerId);
                    if (line != null) line.confirmOncePerTick();
                }
            });
        }

        private void releaseControls() {
            if (controls != null) controls.close();
            controls = null;
        }

        /** After a failure: off the map, controls released, the bubble taken down if it still can be. */
        private void discard() {
            shown.remove(viewerId, this);
            releaseControls();
            try {
                takeBubbleDown();
            } catch (RuntimeException | LinkageError ignored) {
                bubble = -1;
                bubbleAt = null;
            }
        }

        private void confirm() {
            if (page < pages.size() - 1) {
                page++;
                render();
                return;
            }
            if (view.choices().isEmpty()) answers.onContinue();
            else answers.onChoose(selected);
        }

        private boolean select(int delta) {
            if (view.choices().isEmpty() || page < pages.size() - 1) return false;
            selected = Math.floorMod(selected + delta, view.choices().size());
            showActionBar();
            return true;
        }

        /** Above the speaker, while it has a position in the viewer's world. */
        private Optional<ConversationAnchor.Position> bubblePosition() {
            Optional<ConversationAnchor.Position> at = view.anchor().position();
            Location location = viewer.getLocation();
            if (at.isEmpty() || location == null || location.getWorld() == null
                || !ConversationAnchor.Position.of(location).worldId().equals(at.get().worldId())) {
                return Optional.empty();
            }
            ConversationAnchor.Position speaker = at.get();
            return Optional.of(new ConversationAnchor.Position(speaker.worldId(), speaker.x(),
                speaker.y() + BUBBLE_HEIGHT, speaker.z()));
        }

        /** The words only: the speaker's name tag is right below. */
        private Component bubbleText() {
            Component words = Component.text(pages.get(page), NamedTextColor.YELLOW);
            if (pages.size() == 1) return words;
            return words.append(Component.text("  (" + (page + 1) + "/" + pages.size() + ")", NamedTextColor.GRAY));
        }

        private void render() {
            if (bubble >= 0) bubbles.text(viewer, bubble, bubbleText());
            place();
            showActionBar();
        }

        /** Spawns, follows or takes down the bubble as the speaker moves, vanishes or comes back. */
        private void place() {
            Optional<ConversationAnchor.Position> at = bubblePosition();
            if (at.isEmpty()) {
                takeBubbleDown();
                return;
            }
            if (bubble < 0) {
                bubble = bubbles.spawn(viewer, at.get(), bubbleText());
                bubbleAt = at.get();
            } else if (moved(bubbleAt, at.get())) {
                bubbles.move(viewer, bubble, at.get());
                bubbleAt = at.get();
            }
        }

        private void takeBubbleDown() {
            if (bubble >= 0) bubbles.remove(viewer, bubble);
            bubble = -1;
            bubbleAt = null;
        }

        private void showActionBar() {
            ticksSinceBar = 0;
            actionBar.accept(viewer, actionBarText());
        }

        private Component actionBarText() {
            String verb = touch.test(viewer) ? "Tap" : "Click";
            if (page < pages.size() - 1) return Component.text(verb + " to read on", NamedTextColor.GRAY);
            if (view.choices().isEmpty()) return Component.text(verb + " to " + view.continueAction(), NamedTextColor.GRAY);
            PromptView.Choice choice = view.choices().get(selected);
            return Component.text("◀ ", NamedTextColor.GRAY)
                .append(Component.text(choice.label(), choice.enabled() ? NamedTextColor.YELLOW : NamedTextColor.DARK_GRAY))
                .append(Component.text(" · " + (selected + 1) + "/" + view.choices().size() + " ▶", NamedTextColor.GRAY));
        }
    }
}
