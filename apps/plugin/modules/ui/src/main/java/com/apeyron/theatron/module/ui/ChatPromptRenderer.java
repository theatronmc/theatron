package com.apeyron.theatron.module.ui;

import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ui.PromptAnswers;
import com.apeyron.theatron.api.ui.PromptHandle;
import com.apeyron.theatron.api.ui.PromptInput;
import com.apeyron.theatron.api.ui.PromptRenderer;
import com.apeyron.theatron.api.ui.PromptView;
import io.papermc.paper.event.player.AsyncChatEvent;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import net.kyori.adventure.text.format.TextDecoration;
import org.bukkit.Bukkit;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerQuitEvent;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executor;

/**
 * The baseline Prompt renderer: the vanilla chat dialogue that used to be conversation's surface,
 * moved unchanged (ADR-0151). It draws, types out and maps raw input to {@link PromptAnswers}: chat
 * replies itself, jump and hotbar through the shared {@link PromptInputRouter}. Distance, timeout
 * and interruptions are the feature's session policy.
 */
final class ChatPromptRenderer implements PromptRenderer, Listener {
    // Strikethrough spaces (&8&m): a seamless rule in the default font, unlike U+2500 which falls back to unifont.
    private static final Component RULE = Component.text(" ".repeat(56), NamedTextColor.DARK_GRAY, TextDecoration.STRIKETHROUGH);
    static final double GRAPHEMES_PER_SECOND = 24.0;

    private final ChatTransport transport;
    private final PromptInputRouter input;
    private final Executor mainThread;
    private final ConversationTextRenderer textRenderer = new ConversationTextRenderer();
    private final Map<UUID, Session> sessions = new ConcurrentHashMap<>();
    private final Map<UUID, Registration> controls = new ConcurrentHashMap<>();

    ChatPromptRenderer(ChatTransport transport, PromptInputRouter input, Executor mainThread) {
        this.transport = transport;
        this.input = input;
        this.mainThread = mainThread;
    }

    @Override
    public PromptHandle open(Player player, PromptView view, PromptAnswers answers) {
        Session previous = sessions.get(player.getUniqueId());
        if (previous == null) {
            controls.put(player.getUniqueId(), input.capture(player, new PromptInput.Controls() {
                @Override public boolean move(int delta) { return moveSelection(player, delta); }
                @Override public void confirm() { ChatPromptRenderer.this.confirm(player); }
            }));
            transport.begin(player);
        }
        Session session = new Session(answers);
        session.show(view, textRenderer);
        sessions.put(player.getUniqueId(), session);
        render(player, session);
        return new Handle(player, session);
    }

    boolean confirm(Player player) {
        Session session = sessions.get(player.getUniqueId());
        if (session == null) return false;
        if (session.visible < session.length) {
            session.visible = session.length;
            render(player, session);
            return true;
        }
        if (session.view.choices().isEmpty()) session.answers.onContinue();
        else session.answers.onChoose(session.selected);
        return true;
    }

    boolean moveSelection(Player player, int delta) {
        Session session = sessions.get(player.getUniqueId());
        if (session == null || session.visible < session.length || session.view.choices().isEmpty()) return false;
        session.selected = Math.floorMod(session.selected + delta, session.view.choices().size());
        render(player, session);
        return true;
    }

    void tick() {
        long now = System.nanoTime();
        for (Map.Entry<UUID, Session> entry : new ArrayList<>(sessions.entrySet())) {
            Player player = Bukkit.getPlayer(entry.getKey());
            if (player == null || !player.isOnline()) continue;
            Session session = entry.getValue();
            int visible = Math.min(session.length,
                (int) (((now - session.startedAtNanos) / 1_000_000_000.0) * GRAPHEMES_PER_SECOND));
            if (!session.view.hints().revealGradually()) visible = session.length;
            if (visible != session.visible) {
                session.visible = visible;
                render(player, session);
            }
        }
    }

    private void clear(Player player, Session session) {
        if (!sessions.remove(player.getUniqueId(), session)) return;
        release(player.getUniqueId());
        transport.finish(player);
    }

    private void release(UUID playerId) {
        Registration held = controls.remove(playerId);
        if (held != null) held.close();
    }

    void clearAll() {
        for (Map.Entry<UUID, Session> entry : List.copyOf(sessions.entrySet())) {
            Player player = Bukkit.getPlayer(entry.getKey());
            if (player != null) clear(player, entry.getValue());
            else sessions.remove(entry.getKey());
        }
    }

    /** The viewer is leaving: forget the chat state. The feature ends its own session on quit. */
    @EventHandler
    public void onQuit(PlayerQuitEvent event) {
        sessions.remove(event.getPlayer().getUniqueId());
        release(event.getPlayer().getUniqueId());
        transport.forget(event.getPlayer());
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onChat(AsyncChatEvent event) {
        Session session = sessions.get(event.getPlayer().getUniqueId());
        if (session == null || !session.view.acceptsReply()) return;
        event.setCancelled(true);
        String input = net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer.plainText()
            .serialize(event.message()).strip();
        if (input.isEmpty()) return;
        String accepted = input.substring(0, Math.min(256, input.length()));
        mainThread.execute(() -> {
            if (sessions.get(event.getPlayer().getUniqueId()) == session) {
                session.answers.onReply(accepted);
            }
        });
    }

    private void render(Player player, Session session) {
        PromptView view = session.view;
        Component visible = DialogueText.prefix(session.renderedText, session.visible);
        Component output = Component.empty().append(RULE)
            .appendNewline()
            .appendNewline()
            .append(Component.text(view.speaker(), NamedTextColor.GOLD, TextDecoration.BOLD))
            .appendNewline();
        List<Component> lines = new ArrayList<>(DialogueText.wrap(visible, 40));
        while (lines.size() < 3) lines.add(Component.empty());
        for (Component line : lines) output = output.append(line).appendNewline();
        if (session.visible < session.length) {
            for (int index = 0; index < view.choices().size(); index++) output = output.appendNewline();
            output = output.appendNewline().append(RULE)
                .appendNewline()
                .append(Component.empty());
        }
        if (session.visible >= session.length) {
            // A Bedrock client on this fallback confirms with a click or a tap: a jump is only a jump.
            boolean jumps = input.confirmsByJump(player);
            if (!view.choices().isEmpty()) {
                for (int index = 0; index < view.choices().size(); index++) {
                    PromptView.Choice choice = view.choices().get(index);
                    NamedTextColor color = !choice.enabled() ? NamedTextColor.DARK_GRAY
                        : index == session.selected ? NamedTextColor.YELLOW : NamedTextColor.GRAY;
                    output = output.append(Component.text((index == session.selected ? "> " : "  ") + choice.label(), color))
                        .appendNewline();
                }
                output = output.appendNewline().append(RULE)
                    .appendNewline()
                    .append(Component.text(jumps
                        ? "Scroll to choose · Press SPACE to confirm"
                        : "Switch hotbar slot to choose · Click or tap to confirm", NamedTextColor.DARK_GRAY));
            } else if (view.acceptsReply()) {
                output = output.appendNewline().append(RULE)
                    .appendNewline()
                    .append(Component.text("Type your reply in chat", NamedTextColor.DARK_GRAY));
            } else {
                output = output.appendNewline().append(RULE)
                    .appendNewline()
                    .append(Component.text((jumps ? "Press SPACE to " : "Click or tap to ") + view.continueAction(),
                        NamedTextColor.DARK_GRAY));
            }
        }
        transport.display(player, output);
    }

    /** One opened prompt; stale once another prompt replaced it on this viewer. */
    private final class Handle implements PromptHandle {
        private final Player player;
        private final Session session;

        private Handle(Player player, Session session) {
            this.player = player;
            this.session = session;
        }

        @Override
        public void update(PromptView view) {
            if (sessions.get(player.getUniqueId()) != session) return;
            session.show(view, textRenderer);
            render(player, session);
        }

        @Override
        public void close() {
            clear(player, session);
        }

        @Override
        public boolean interact() {
            return sessions.get(player.getUniqueId()) == session && confirm(player);
        }
    }

    private static final class Session {
        private final PromptAnswers answers;
        private volatile PromptView view;
        private long startedAtNanos;
        private Component renderedText;
        private int length;
        private int visible;
        private int selected;

        private Session(PromptAnswers answers) {
            this.answers = answers;
        }

        /** A new frame restarts the typing only when its text changed. */
        private void show(PromptView next, ConversationTextRenderer textRenderer) {
            boolean sameText = view != null && view.body().equals(next.body());
            if (!sameText) {
                renderedText = textRenderer.render(next.body());
                length = DialogueText.graphemeCount(renderedText);
                startedAtNanos = System.nanoTime();
                visible = next.hints().revealGradually() ? 0 : length;
            }
            if (selected >= next.choices().size()) selected = 0;
            view = next;
        }
    }
}
