package com.apeyron.theatron.module.conversation;

import com.apeyron.theatron.api.chat.ChatPresentation;
import com.apeyron.theatron.api.conversation.ConversationProvider;
import com.apeyron.theatron.api.conversation.ConversationAnchor;
import com.apeyron.theatron.api.conversation.ConversationActionExecutor;
import com.apeyron.theatron.api.conversation.ConversationText;
import com.apeyron.theatron.api.ui.PromptAnswers;
import com.apeyron.theatron.api.ui.PromptHandle;
import com.apeyron.theatron.api.ui.PromptView;
import com.apeyron.theatron.api.ui.Ui;
import org.bukkit.entity.Player;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.LongSupplier;
import java.util.function.Supplier;
import java.util.logging.Logger;
import com.apeyron.theatron.api.story.StoryValues;
import com.apeyron.theatron.api.story.StoryConditionJson;

/**
 * The conversation core (ADR-0151): sessions, traversal, conditions, actions and the session policy.
 * Each line is a Prompt asked of {@link Ui}; whichever renderer draws it, the answers come back here
 * and the policy (distance, timeout, interruptions) applies the same way.
 */
public final class ConversationRuntime implements ConversationProvider {
    public static final String CONTINUE_TOKEN = "__continue";
    static final String CONTINUE_LABEL = "Continue";
    static final String FINISH_LABEL = "Finish";
    static final double MAX_DISTANCE_SQUARED = 36.0;
    static final long INACTIVITY_TIMEOUT_NANOS = 120_000_000_000L;

    private final Map<String, ConversationDefinition> conversations = new HashMap<>();
    private final Map<UUID, Session> sessions = new HashMap<>();
    private final Map<UUID, String> pendingActions = new HashMap<>();
    /** The line each player is shown, while it is shown. */
    private final Map<UUID, Line> lines = new HashMap<>();
    private final Map<String, Completion> completions = new HashMap<>();
    private final Logger logger;
    private final Supplier<ConversationActionExecutor> actionExecutor;
    private final Supplier<StoryValues> storyState;
    private final Consumer<Runnable> callbackScheduler;
    private final LongSupplier clock;
    private Ui ui;
    private ConversationTalkBridge talk;

    synchronized void bindTalk(ConversationTalkBridge next) {
        if (talk != null) talk.clear();
        talk = next;
    }

    public ConversationRuntime() {
        this(Logger.getLogger(ConversationRuntime.class.getName()), () -> null, () -> null);
    }

    public ConversationRuntime(Logger logger, Supplier<ConversationActionExecutor> actionExecutor) {
        this(logger, actionExecutor, () -> null);
    }

    public ConversationRuntime(Logger logger, Supplier<ConversationActionExecutor> actionExecutor,
                               Supplier<StoryValues> storyState) {
        this(logger, actionExecutor, storyState, Runnable::run);
    }

    public ConversationRuntime(Logger logger, Supplier<ConversationActionExecutor> actionExecutor,
                               Supplier<StoryValues> storyState, Consumer<Runnable> callbackScheduler) {
        this(logger, actionExecutor, storyState, callbackScheduler, System::nanoTime);
    }

    ConversationRuntime(Logger logger, Supplier<ConversationActionExecutor> actionExecutor,
                        Supplier<StoryValues> storyState, Consumer<Runnable> callbackScheduler, LongSupplier clock) {
        this.logger = logger;
        this.actionExecutor = actionExecutor;
        this.storyState = storyState;
        this.callbackScheduler = callbackScheduler;
        this.clock = clock;
    }

    public synchronized void replaceAll(List<ConversationDefinition> desired) {
        failAllCompletions();
        conversations.clear();
        for (ConversationDefinition conversation : desired) {
            conversations.put(conversation.key(), conversation);
            conversations.put(conversation.id(), conversation);
        }
        sessions.clear();
        pendingActions.clear();
        closeAllLines();
    }

    synchronized void bindUi(Ui next) {
        this.ui = next;
    }

    /** The {@code ui} module went away: every session ends, as when the chat surface did. */
    synchronized void unbindUi(Ui previous) {
        if (this.ui != previous) return;
        failAllCompletions();
        sessions.clear();
        pendingActions.clear();
        closeAllLines();
        this.ui = null;
    }

    @Override
    public synchronized boolean open(
        Player player,
        String conversationId,
        String speakerName,
        ConversationAnchor anchor
    ) {
        return openAndThen(player, conversationId, speakerName, anchor, null);
    }

    @Override
    public synchronized boolean openAndThen(
        Player player,
        String conversationId,
        String speakerName,
        ConversationAnchor anchor,
        Runnable onComplete
    ) {
        return openAndThen(player, conversationId, speakerName, anchor, onComplete, null);
    }

    @Override
    public synchronized boolean openAndThen(
        Player player,
        String conversationId,
        String speakerName,
        ConversationAnchor anchor,
        Runnable onComplete,
        Runnable onFailure
    ) {
        ConversationDefinition conversation = conversations.get(conversationId);
        if (conversation == null) {
            clear(player);
            player.sendMessage(ChatPresentation.error("This conversation is unavailable."));
            return false;
        }
        if (ui == null) {
            Session previous = sessions.remove(player.getUniqueId());
            if (previous != null) failCompletion(previous.id());
            player.sendMessage(ChatPresentation.error("The Conversation module is unavailable."));
            return false;
        }
        String speaker = speakerName == null || speakerName.isBlank() ? conversation.title() : speakerName;
        Session session = new Session(UUID.randomUUID().toString(), player.getUniqueId(), conversation.key(),
            conversation.rootMessageId(), speaker, anchor);
        Session previous = sessions.put(player.getUniqueId(), session);
        pendingActions.remove(player.getUniqueId());
        if (previous != null) failCompletion(previous.id());
        if (onComplete != null || onFailure != null) completions.put(session.id(), new Completion(onComplete, onFailure));
        if (talk != null && anchor != null) talk.open(session.id(), session.playerId(), anchor.id());
        render(player, conversation, session);
        return true;
    }

    @Override
    public synchronized boolean choose(Player player, String sessionId, String token) {
        Session session = sessions.get(player.getUniqueId());
        if (session == null || !session.id().equals(sessionId)) {
            return false;
        }
        if (pendingActions.containsKey(player.getUniqueId())) return false;
        ConversationDefinition conversation = conversations.get(session.conversationKey());
        if (conversation == null) {
            sessions.remove(player.getUniqueId());
            failCompletion(session.id());
            closeLine(player.getUniqueId());
            player.sendMessage(ChatPresentation.error("This conversation is no longer available."));
            return false;
        }
        ConversationDefinition.Node current = conversation.node(session.currentNodeId());
        if (current == null) {
            sessions.remove(player.getUniqueId());
            failCompletion(session.id());
            closeLine(player.getUniqueId());
            return false;
        }
        List<String> currentChildren = conversation.childrenOf(current.id());
        String next = nextNode(conversation, current, token);
        if (next == null) {
            sessions.remove(player.getUniqueId());
            Completion completion = completions.remove(session.id());
            if (talk != null) talk.close(session.id());
            closeLine(player.getUniqueId());
            if (completion != null && (CONTINUE_TOKEN.equals(token) || currentChildren.contains(token))) completion.succeed();
            return CONTINUE_TOKEN.equals(token) || currentChildren.contains(token);
        }
        pendingActions.put(player.getUniqueId(), session.id());
        advanceThroughActions(player, conversation, next, session, 256).whenComplete((advance, failure) ->
            callbackScheduler.accept(() -> finishAdvance(player, session, conversation, next, advance, failure)));
        return true;
    }

    @Override
    public synchronized boolean choose(Player player, String token) {
        Session session = sessions.get(player.getUniqueId());
        if (session == null) return false;
        return choose(player, session.id(), token);
    }

    @Override
    public synchronized void clear(Player player) {
        Session session = sessions.remove(player.getUniqueId());
        pendingActions.remove(player.getUniqueId());
        if (session != null) failCompletion(session.id());
        closeLine(player.getUniqueId());
    }

    /** The anchor is gone (its NPC despawned or died): every session anchored to it ends. */
    @Override
    public synchronized void clearByAnchor(String anchorId) {
        List<UUID> players = sessions.entrySet().stream()
            .filter(entry -> entry.getValue().anchor() != null && entry.getValue().anchor().id().equals(anchorId))
            .map(Map.Entry::getKey)
            .toList();
        for (UUID playerId : players) {
            Session session = sessions.remove(playerId);
            pendingActions.remove(playerId);
            if (session != null) failCompletion(session.id());
            closeLine(playerId);
        }
    }

    @Override
    public synchronized void clearAll() {
        failAllCompletions();
        sessions.clear();
        pendingActions.clear();
        closeAllLines();
    }

    /**
     * A right-click on the NPC the player is talking to. A renderer that gives it a meaning answers
     * (the chat renderer confirms, as the jump key does); otherwise only a line awaiting a continue
     * advances. Either way the conversation takes the click.
     */
    @Override
    public synchronized boolean interact(Player player, String anchorId) {
        Session session = sessions.get(player.getUniqueId());
        Line line = lines.get(player.getUniqueId());
        if (session == null || line == null || session.anchor() == null || !session.anchor().id().equals(anchorId)) {
            return false;
        }
        if (line.handle != null && line.handle.interact()) return true;
        if (lines.get(player.getUniqueId()) == line && line.awaitsContinue()) {
            choose(player, line.sessionId, line.continueToken);
        }
        return true;
    }

    /**
     * The session policy, whatever renderer draws the line: a line left unanswered for two minutes,
     * or a player further than six blocks from the anchor, ends the conversation.
     */
    synchronized void enforcePolicy(Function<UUID, Player> players) {
        long now = clock.getAsLong();
        List<Player> tooFar = new ArrayList<>();
        List<Player> timedOut = new ArrayList<>();
        for (Map.Entry<UUID, Line> entry : new ArrayList<>(lines.entrySet())) {
            Player player = players.apply(entry.getKey());
            if (player == null || !player.isOnline()) continue;
            Session session = sessions.get(entry.getKey());
            if (now - entry.getValue().shownAtNanos >= INACTIVITY_TIMEOUT_NANOS) {
                timedOut.add(player);
                continue;
            }
            var anchor = session == null || session.anchor() == null
                ? java.util.Optional.<ConversationAnchor.Position>empty() : session.anchor().position();
            if (anchor.isEmpty() || ConversationAnchor.Position.of(player.getLocation()).distanceSquared(anchor.get()) > MAX_DISTANCE_SQUARED) {
                tooFar.add(player);
            }
        }
        for (Player player : tooFar) {
            interrupt(player);
            player.sendMessage(ChatPresentation.warning("Conversation ended: you moved too far away."));
        }
        for (Player player : timedOut) {
            interrupt(player);
            player.sendMessage(ChatPresentation.warning("Conversation ended due to inactivity."));
        }
    }

    /**
     * Damage, death, teleport, world change or a line the player walked away from: the line comes
     * down first, then the session ends, as the chat surface's interruption did.
     */
    synchronized void interrupt(Player player) {
        if (!lines.containsKey(player.getUniqueId())) return;
        closeLine(player.getUniqueId());
        clear(player);
    }


    private String nextNode(ConversationDefinition conversation, ConversationDefinition.Node current, String token) {
        List<String> children = conversation.childrenOf(current.id());
        if (CONTINUE_TOKEN.equals(token)) {
            return conversation.firstLinearChild(current.id());
        }
        ConversationDefinition.Node selected = conversation.node(token);
        if (selected == null || !"reply".equals(selected.kind()) || !children.contains(token)) return null;
        return conversation.firstLinearChild(token);
    }

    private synchronized CompletionStage<ActionAdvance> advanceThroughActions(
        Player player, ConversationDefinition conversation, String firstNodeId, Session session, int remaining
    ) {
        String currentId = firstNodeId;
        while (currentId != null) {
            if (sessions.get(player.getUniqueId()) != session || --remaining < 0) {
                return CompletableFuture.completedFuture(new ActionAdvance(null, false, currentId));
            }
            ConversationDefinition.Node node = conversation.node(currentId);
            if (node == null) return CompletableFuture.completedFuture(new ActionAdvance(null, false, currentId));
            if ("condition".equals(node.kind())) {
                try {
                    StoryValues story = storyState.get();
                    if (story == null || node.condition() == null) throw new IllegalStateException("Story condition unavailable");
                    boolean result = story.evaluate(player.getUniqueId(), StoryConditionJson.parse(story, player.getUniqueId(), node.condition()));
                    currentId = conversation.branchChild(node.id(), result);
                    continue;
                } catch (RuntimeException failure) {
                    return CompletableFuture.completedFuture(new ActionAdvance(null, false, currentId));
                }
            }
            if ("message".equals(node.kind())) return CompletableFuture.completedFuture(new ActionAdvance(currentId, true, null));
            if (!"action".equals(node.kind())) return CompletableFuture.completedFuture(new ActionAdvance(null, false, currentId));
            ConversationActionExecutor executor = actionExecutor.get();
            if (executor == null) return CompletableFuture.completedFuture(new ActionAdvance(null, false, currentId));
            String actionId = currentId;
            int budget = remaining;
            CompletableFuture<ActionAdvance> outcome = new CompletableFuture<>();
            try {
                executor.execute(player, conversation.key(), node.id(),
                        session.anchor() == null ? null : session.anchor().id(), node.action())
                    .whenComplete((continued, failure) -> callbackScheduler.accept(() -> {
                        if (failure != null || !Boolean.TRUE.equals(continued)) {
                            outcome.complete(new ActionAdvance(null, false, actionId));
                        } else {
                            advanceThroughActions(player, conversation, conversation.firstLinearChild(node.id()), session, budget)
                                .whenComplete((advance, nestedFailure) -> {
                                    if (nestedFailure == null) outcome.complete(advance);
                                    else outcome.completeExceptionally(nestedFailure);
                                });
                        }
                    }));
            } catch (RuntimeException failure) {
                outcome.complete(new ActionAdvance(null, false, actionId));
            }
            return outcome;
        }
        return CompletableFuture.completedFuture(new ActionAdvance(null, true, null));
    }

    private synchronized void finishAdvance(
        Player player,
        Session session,
        ConversationDefinition conversation,
        String firstActionId,
        ActionAdvance advance,
        Throwable failure
    ) {
        if (!pendingActions.remove(player.getUniqueId(), session.id())) return;
        Session current = sessions.get(player.getUniqueId());
        if (current == null || !current.id().equals(session.id())) return;
        if (failure != null || advance == null || !advance.succeeded()) {
            interrupt(player, session, conversation,
                advance == null || advance.failedActionId() == null ? firstActionId : advance.failedActionId());
            return;
        }
        String next = advance.nextMessageId();
        if (next == null) {
            sessions.remove(player.getUniqueId());
            Completion completion = completions.remove(session.id());
            if (talk != null) talk.close(session.id());
            closeLine(player.getUniqueId());
            if (completion != null) completion.succeed();
            return;
        }
        Session updated = new Session(session.id(), session.playerId(), session.conversationKey(), next,
            session.speakerName(), session.anchor());
        sessions.put(player.getUniqueId(), updated);
        render(player, conversation, updated);
    }

    private void interrupt(
        Player player,
        Session session,
        ConversationDefinition conversation,
        String nodeId
    ) {
        sessions.remove(player.getUniqueId());
        failCompletion(session.id());
        closeLine(player.getUniqueId());
        logger.warning("[Theatron] Conversation " + conversation.key() + " interrupted at action " + nodeId
            + " for player " + player.getUniqueId() + ".");
        player.sendMessage(ChatPresentation.error("The conversation was interrupted."));
    }

    private void render(Player player, ConversationDefinition conversation, Session session) {
        ConversationDefinition.Node node = conversation.node(session.currentNodeId());
        if (node == null) {
            sessions.remove(player.getUniqueId());
            failCompletion(session.id());
            closeLine(player.getUniqueId());
            return;
        }
        // The single Conversation Placeholder substitution point: renderers only receive prose.
        java.util.Map<ConversationText.Value, String> values = java.util.Map.of(
            ConversationText.Value.PLAYER, player.getName(),
            ConversationText.Value.NPC, session.speakerName());
        java.util.function.BiFunction<ConversationText.StoryRef, String, String> story = storyText(player.getUniqueId());
        List<String> children = conversation.childrenOf(node.id());
        if (children.isEmpty()) {
            show(player, session, node.text().withValues(values, story), CONTINUE_TOKEN, List.of(), true);
            return;
        }
        List<PromptView.Choice> choices = new ArrayList<>();
        String continueToken = "";
        for (String childId : children) {
            ConversationDefinition.Node child = conversation.node(childId);
            if (child == null) continue;
            if ("message".equals(child.kind()) || "action".equals(child.kind()) || "condition".equals(child.kind())) {
                continueToken = CONTINUE_TOKEN;
            } else if ("reply".equals(child.kind())) {
                choices.add(new PromptView.Choice(child.id(), replyText(child.text().withValues(values, story)), true));
            }
        }
        show(player, session, node.text().withValues(values, story), continueToken, choices, false);
    }

    /**
     * Story values for the conversing player, read from the in-memory snapshot when the frame is
     * built and formatted like every other surface (ADR-0137 §4); without Story they render empty.
     */
    private java.util.function.BiFunction<ConversationText.StoryRef, String, String> storyText(UUID playerId) {
        return (ref, key) -> {
            StoryValues story = storyState.get();
            if (story == null) return ref == ConversationText.StoryRef.EXTERNAL ? "0" : "";
            return ref == ConversationText.StoryRef.EXTERNAL ? com.apeyron.theatron.api.story.StoryText.externalText(story, playerId, key)
                : story.valueFor(playerId, key).map(snapshot -> com.apeyron.theatron.api.story.StoryText.format(snapshot.value())).orElse("");
        };
    }

    private static String replyText(ConversationText text) {
        StringBuilder out = new StringBuilder();
        for (ConversationText.Segment segment : text.segments()) {
            if (segment instanceof ConversationText.TextSegment part) out.append(part.text());
        }
        return out.toString();
    }

    /** Asks for the line's Prompt. The new line is current before the Ui replaces the previous one. */
    private void show(
        Player player,
        Session session,
        ConversationText text,
        String continueToken,
        List<PromptView.Choice> choices,
        boolean terminal
    ) {
        String continueLabel = !choices.isEmpty() ? null
            : terminal ? FINISH_LABEL : continueToken.isBlank() ? null : CONTINUE_LABEL;
        PromptView view = new PromptView(session.id(), session.speakerName(), text, choices, false, continueLabel,
            new PromptView.Hints(true), session.anchor());
        Line line = new Line(session.id(), continueToken,
            choices.stream().map(PromptView.Choice::id).toList(), clock.getAsLong());
        lines.put(player.getUniqueId(), line);
        line.handle = ui.prompt(player, view, new LineAnswers(player, line));
    }

    private void closeLine(UUID playerId) {
        Line line = lines.remove(playerId);
        if (line != null && line.handle != null) line.handle.close();
    }

    private void closeAllLines() {
        List<Line> shown = List.copyOf(lines.values());
        lines.clear();
        for (Line line : shown) if (line.handle != null) line.handle.close();
    }

    /** One shown line: what its answers mean, and when it was shown. */
    private static final class Line {
        private final String sessionId;
        private final String continueToken;
        private final List<String> choiceTokens;
        private final long shownAtNanos;
        private PromptHandle handle;

        private Line(String sessionId, String continueToken, List<String> choiceTokens, long shownAtNanos) {
            this.sessionId = sessionId;
            this.continueToken = continueToken;
            this.choiceTokens = choiceTokens;
            this.shownAtNanos = shownAtNanos;
        }

        private boolean awaitsContinue() {
            return choiceTokens.isEmpty() && !continueToken.isBlank();
        }
    }

    /** The Prompt's answers for one line; a line no longer shown answers nothing. */
    private final class LineAnswers implements PromptAnswers {
        private final Player player;
        private final Line line;

        private LineAnswers(Player player, Line line) {
            this.player = player;
            this.line = line;
        }

        @Override public void onContinue() {
            synchronized (ConversationRuntime.this) {
                if (!current()) return;
                // A line with no way forward only comes down, as confirming it in chat always did:
                // the session and its completion wait for the next open, the quit or a clear.
                if (line.continueToken.isBlank()) closeLine(player.getUniqueId());
                else choose(player, line.sessionId, line.continueToken);
            }
        }

        @Override public void onChoose(int index) {
            synchronized (ConversationRuntime.this) {
                if (!current() || index < 0 || index >= line.choiceTokens.size()) return;
                choose(player, line.sessionId, line.choiceTokens.get(index));
            }
        }

        @Override public void onReply(String text) {
            synchronized (ConversationRuntime.this) {
                if (current()) choose(player, line.sessionId, text);
            }
        }

        @Override public void onClosed(Reason reason) {
            synchronized (ConversationRuntime.this) {
                if (!current()) return;
                if (reason == Reason.RENDERER_UNAVAILABLE && ui != null) {
                    // Ask the same line again; the Ui lands on another renderer, the baseline at worst.
                    Session session = sessions.get(player.getUniqueId());
                    ConversationDefinition conversation = session == null ? null : conversations.get(session.conversationKey());
                    if (session != null && conversation != null && session.id().equals(line.sessionId)) {
                        lines.remove(player.getUniqueId());
                        render(player, conversation, session);
                        return;
                    }
                }
                // Dismissed or displaced: the session ends and its completion fails, as when walking
                // away; the distance warning would be wrong, so none is sent.
                lines.remove(player.getUniqueId());
                clear(player);
            }
        }

        private boolean current() {
            return lines.get(player.getUniqueId()) == line;
        }
    }

    private record Session(
        String id,
        UUID playerId,
        String conversationKey,
        String currentNodeId,
        String speakerName,
        ConversationAnchor anchor
    ) {}

    private record ActionAdvance(String nextMessageId, boolean succeeded, String failedActionId) {}

    private void failCompletion(String sessionId) {
        if (talk != null) talk.close(sessionId);
        Completion completion = completions.remove(sessionId);
        if (completion != null) completion.fail();
    }

    private void failAllCompletions() {
        if (talk != null) talk.clear();
        List<Completion> pending = List.copyOf(completions.values());
        completions.clear();
        pending.forEach(Completion::fail);
    }

    private record Completion(Runnable success, Runnable failure) {
        private void succeed() { if (success != null) success.run(); }
        private void fail() { if (failure != null) failure.run(); }
    }
}
