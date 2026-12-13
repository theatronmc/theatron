package com.apeyron.theatron.module.hud;

import com.apeyron.theatron.api.*;
import com.apeyron.theatron.api.story.StoryText;
import com.apeyron.theatron.api.story.StoryValues;
import java.text.DecimalFormat;
import java.util.*;
import java.util.function.Function;
import java.util.function.Predicate;
import java.util.function.Supplier;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.minimessage.MiniMessage;
import org.bukkit.Bukkit;
import org.bukkit.attribute.Attribute;
import org.bukkit.entity.Player;

/**
 * Live renderer for the single signed immutable HUD plan. Layouts render from compiled segments
 * (ADR-0137); the substituted text is cached per player and layout, so MiniMessage parses and the
 * packet goes out only when it changed.
 */
final class HudRuntime implements AutoCloseable {
    private static final MiniMessage MINI = MiniMessage.miniMessage();
    private static final DecimalFormat NUMBER = new DecimalFormat("0.#");
    /** An action bar fades after about three seconds on the client, so unchanged text is re-sent. */
    static final long ACTIONBAR_KEEPALIVE_TICKS = 40;
    /**
     * An External Value is a PlaceholderAPI read on the server thread (ADR-0083): the HUD reads each
     * one at most once per this many ticks per viewer, and at most {@link #EXTERNAL_READS_PER_REFRESH}
     * reads per HUD tick; in between the viewer keeps the text it last saw (ADR-0137 §6).
     */
    static final long EXTERNAL_REFRESH_TICKS = 20;
    static final int EXTERNAL_READS_PER_REFRESH = 16;
    private final Supplier<HudPlan> plans;
    private final Predicate<java.util.UUID> enabled;
    private final Supplier<? extends StoryValues> story;
    private final long periodTicks;
    private final Map<UUID, net.kyori.adventure.bossbar.BossBar> bars = new HashMap<>();
    private final Map<UUID, Rendered> actionBars = new HashMap<>();
    private final Map<UUID, Rendered> bossBarTitles = new HashMap<>();
    private final Map<UUID, Map<String, ExternalRead>> externalReads = new HashMap<>();
    private int externalBudget;
    long externalLookups;
    private final Registration task;
    private long ticks;
    long parses;

    private record Rendered(HudPlan.Layout layout, String text, Component component, long sentAt) {}
    private record ExternalRead(String text, long readAt) {}

    HudRuntime(MainThread mainThread, int periodTicks, Supplier<HudPlan> plans,
               Predicate<java.util.UUID> enabled) {
        this(mainThread, periodTicks, plans, enabled, () -> null);
    }

    HudRuntime(MainThread mainThread, int periodTicks, Supplier<HudPlan> plans,
               Predicate<java.util.UUID> enabled, Supplier<? extends StoryValues> story) {
        this.plans = Objects.requireNonNull(plans, "HUD plans");
        this.enabled = enabled;
        this.story = Objects.requireNonNull(story, "Story values");
        this.periodTicks = periodTicks;
        this.task = mainThread.repeating(1, periodTicks, this::refreshAll);
    }

    void refreshAll() {
        ticks += periodTicks;
        externalBudget = EXTERNAL_READS_PER_REFRESH;
        externalReads.keySet().removeIf(id -> Bukkit.getPlayer(id) == null);
        HudPlan current = plans.get();
        HudPlan.Layout actionbar = layout(current, HudPlan.Display.ACTIONBAR);
        HudPlan.Layout bossbar = layout(current, HudPlan.Display.BOSSBAR);
        StoryValues values = story.get();
        for (Player player : Bukkit.getOnlinePlayers()) {
            if (!enabled.test(player.getUniqueId())) {
                clearActionBar(player);
                hideBossBar(player);
                continue;
            }
            if (actionbar == null) clearActionBar(player);
            else {
                Rendered previous = actionBars.get(player.getUniqueId());
                Rendered next = rendered(previous, actionbar, player, values);
                if (next != previous || ticks - previous.sentAt() >= ACTIONBAR_KEEPALIVE_TICKS) {
                    player.sendActionBar(next.component());
                    actionBars.put(player.getUniqueId(), new Rendered(next.layout(), next.text(), next.component(), ticks));
                }
            }
            if (bossbar == null) hideBossBar(player);
            else updateBossBar(player, bossbar, values);
        }
        bars.keySet().removeIf(uuid -> Bukkit.getPlayer(uuid) == null);
        bossBarTitles.keySet().removeIf(uuid -> Bukkit.getPlayer(uuid) == null);
        actionBars.keySet().removeIf(uuid -> Bukkit.getPlayer(uuid) == null);
    }

    static HudPlan.Layout layout(HudPlan plan, HudPlan.Display display) {
        for (HudPlan.Definition definition : plan.definitions().values()) {
            for (HudPlan.Layout layout : definition.layouts().values()) {
                if (layout.display() == display) return layout;
            }
        }
        return null;
    }

    /** The cached render when the layout and its substituted text are unchanged; else a fresh parse. */
    private Rendered rendered(Rendered previous, HudPlan.Layout layout, Player player, StoryValues values) {
        String text = text(layout.text(), player, values, externals(values));
        if (previous != null && previous.layout() == layout && previous.text().equals(text)) return previous;
        parses++;
        return new Rendered(layout, text, MINI.deserialize(text), ticks);
    }

    private static float daylight(Player player) {
        long time = player.getWorld().getTime() % 24000L;
        float daylight = (float) ((1D + Math.sin(2D * Math.PI * time / 24000D)) / 2D);
        return Math.max(0.001F, Math.min(1F, daylight));
    }

    private void updateBossBar(Player player, HudPlan.Layout layout, StoryValues values) {
        Rendered previous = bossBarTitles.get(player.getUniqueId());
        Rendered title = rendered(previous, layout, player, values);
        bossBarTitles.put(player.getUniqueId(), title);
        float progress = daylight(player);
        var bar = bars.get(player.getUniqueId());
        if (bar == null) {
            bar = net.kyori.adventure.bossbar.BossBar.bossBar(title.component(), progress,
                net.kyori.adventure.bossbar.BossBar.Color.YELLOW,
                net.kyori.adventure.bossbar.BossBar.Overlay.PROGRESS, Set.of());
            bars.put(player.getUniqueId(), bar);
            player.showBossBar(bar);
        } else {
            if (title != previous) bar.name(title.component());
            bar.progress(progress);
        }
    }

    /** Applies capability changes immediately instead of waiting for the periodic HUD tick. */
    void refreshPlayer(UUID playerId) {
        Player player = Bukkit.getPlayer(playerId);
        if (player == null) return;
        HudPlan.Layout definition = layout(plans.get(), HudPlan.Display.BOSSBAR);
        if (definition == null || !enabled.test(playerId)) hideBossBar(player);
        else updateBossBar(player, definition, story.get());
    }

    private void hideBossBar(Player player) {
        bossBarTitles.remove(player.getUniqueId());
        var bar = bars.remove(player.getUniqueId());
        if (bar != null) player.hideBossBar(bar);
    }

    private void clearActionBar(Player player) {
        if (actionBars.remove(player.getUniqueId()) != null) player.sendActionBar(Component.empty());
    }

    static Component render(HudPlan.Layout layout, Player player, StoryValues story) {
        return MINI.deserialize(text(layout.text(), player, story,
            (viewer, key) -> story == null ? "0" : StoryText.externalText(story, viewer, key)));
    }

    /** The External Value text a viewer sees now: a fresh read when due and budgeted, else the last one. */
    private StoryText.ExternalText externals(StoryValues values) {
        return (viewer, key) -> {
            if (values == null) return "0";
            Map<String, ExternalRead> seen = externalReads.computeIfAbsent(viewer, ignored -> new HashMap<>());
            ExternalRead last = seen.get(key);
            if (last != null && (ticks - last.readAt() < EXTERNAL_REFRESH_TICKS || externalBudget <= 0)) return last.text();
            if (last == null && externalBudget <= 0) return "0";
            externalBudget--;
            externalLookups++;
            ExternalRead read = new ExternalRead(StoryText.externalText(values, viewer, key), ticks);
            seen.put(key, read);
            return read.text();
        };
    }

    /**
     * The MiniMessage text for one viewer: literals are authored MiniMessage, every value (context,
     * Story Variable, External Value) is escaped text. A player Variable is the viewer's value.
     */
    static String text(StoryText template, Player player, StoryValues story, StoryText.ExternalText externals) {
        StringBuilder out = new StringBuilder();
        Function<String, String> context = context(player);
        UUID viewer = player.getUniqueId();
        for (StoryText.Segment segment : template.segments()) {
            switch (segment) {
                case StoryText.Literal literal -> out.append(literal.text());
                case StoryText.ContextRef named -> out.append(MINI.escapeTags(context.apply(named.name())));
                case StoryText.VariableRef variable -> {
                    if (story != null) story.valueFor(viewer, variable.key())
                        .ifPresent(snapshot -> out.append(MINI.escapeTags(StoryText.format(snapshot.value()))));
                }
                case StoryText.ExternalRef external -> out.append(MINI.escapeTags(externals.text(viewer, external.key())));
            }
        }
        return out.toString();
    }

    private static Function<String, String> context(Player player) {
        return name -> switch (name) {
            case "player" -> player.getName();
            case "health" -> NUMBER.format(player.getHealth());
            case "max_health" -> NUMBER.format(player.getAttribute(Attribute.MAX_HEALTH) == null ? 20
                : player.getAttribute(Attribute.MAX_HEALTH).getValue());
            case "world" -> player.getWorld().getName();
            case "time" -> worldTime(player.getWorld().getTime());
            case "x" -> Integer.toString(player.getLocation().getBlockX());
            case "y" -> Integer.toString(player.getLocation().getBlockY());
            case "z" -> Integer.toString(player.getLocation().getBlockZ());
            default -> "";
        };
    }

    private static String worldTime(long ticks) {
        long minutes = ((ticks + 6000L) % 24000L) * 60L / 1000L;
        return String.format(Locale.ROOT, "%02d:%02d", minutes / 60L, minutes % 60L);
    }

    @Override public void close() {
        task.close();
        Bukkit.getOnlinePlayers().forEach(player -> {
            clearActionBar(player);
            hideBossBar(player);
        });
        actionBars.clear();
        bossBarTitles.clear();
        externalReads.clear();
    }
}
