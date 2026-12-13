package com.apeyron.theatron.module.quest;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import me.clip.placeholderapi.expansion.PlaceholderExpansion;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.function.BiConsumer;
import java.util.function.Consumer;
import java.util.function.LongSupplier;
import java.util.function.Supplier;
import java.util.logging.Logger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Live, bounded PAPI declarations for one plugin connection. */
final class PlaceholderSuggestions implements AutoCloseable {
    static final String REQUEST = "placeholder.suggestions.request";
    static final String PAGE = "placeholder.suggestions.page";
    static final String UNAVAILABLE = "placeholder.suggestions.unavailable";
    private static final int PAGE_SIZE = 100;
    private static final int MAX_EXPANSIONS = 256;
    private static final int MAX_PER_EXPANSION = 500;
    private static final int MAX_TOTAL = 10_000;
    private static final int MAX_DECLARATION_CHARS = 128;
    private static final int MAX_SNAPSHOT_BYTES = 1024 * 1024;
    private static final int MAX_SNAPSHOTS = 4;
    private static final long IDLE_MILLIS = 5 * 60 * 1000L;
    private static final long SLOW_CALLBACK_NANOS = 5_000_000L;
    private static final Pattern TOKEN = Pattern.compile("^%([^_%\\r\\n]+)_[^%\\r\\n]+%$");
    private static final Comparator<String> TEXT_ORDER =
        Comparator.comparing((String value) -> value.toLowerCase(Locale.ROOT)).thenComparing(value -> value);

    private final Supplier<Collection<PlaceholderExpansion>> expansions;
    private final Consumer<Runnable> mainThread;
    private final BiConsumer<String, JsonObject> send;
    private final Logger logger;
    private final LongSupplier clock;
    private final Map<String, Snapshot> snapshots = new LinkedHashMap<>();

    PlaceholderSuggestions(
        Supplier<Collection<PlaceholderExpansion>> expansions,
        Consumer<Runnable> mainThread,
        BiConsumer<String, JsonObject> send,
        Logger logger,
        LongSupplier clock
    ) {
        this.expansions = expansions;
        this.mainThread = mainThread;
        this.send = send;
        this.logger = logger;
        this.clock = clock;
    }

    void handle(JsonObject request) {
        String requestId = text(request, "requestId");
        String search = text(request, "search");
        String cursor = text(request, "cursor");
        if (!uuid(requestId) || search == null || search.length() > 500 || (cursor != null && cursor.length() > 128)) return;
        mainThread.accept(() -> respond(requestId, normalizeSearch(search), cursor));
    }

    private synchronized void respond(String requestId, String search, String cursor) {
        long now = clock.getAsLong();
        expire(now);
        Snapshot snapshot = snapshots.get(requestId);
        if (snapshot == null) {
            if (cursor != null) {
                unavailable(requestId, search, cursor);
                return;
            }
            List<Item> items = collect();
            if (items == null || items.isEmpty()) {
                unavailable(requestId, search, null);
                return;
            }
            while (snapshots.size() >= MAX_SNAPSHOTS) {
                snapshots.remove(snapshots.keySet().iterator().next());
            }
            snapshot = new Snapshot(items, now);
            snapshots.put(requestId, snapshot);
        }
        snapshot.lastUsedAt = now;
        PageKey key = new PageKey(search, cursor);
        JsonObject replay = snapshot.pages.get(key);
        if (replay != null) {
            send.accept(PAGE, replay.deepCopy());
            return;
        }
        int offset = 0;
        if (cursor != null) {
            Cursor next = snapshot.cursors.get(cursor);
            if (next == null || !next.search.equals(search)) {
                unavailable(requestId, search, cursor);
                return;
            }
            offset = next.offset;
        }
        List<Item> matches = snapshot.items.stream().filter(item -> matches(item, search)).toList();
        if (offset > matches.size()) {
            unavailable(requestId, search, cursor);
            return;
        }
        int end = Math.min(offset + PAGE_SIZE, matches.size());
        String nextCursor = null;
        if (end < matches.size()) {
            nextCursor = UUID.randomUUID().toString();
            snapshot.cursors.put(nextCursor, new Cursor(search, end));
        }
        JsonObject payload = page(requestId, search, cursor, matches.subList(offset, end), nextCursor);
        snapshot.pages.put(key, payload);
        send.accept(PAGE, payload.deepCopy());
    }

    private List<Item> collect() {
        Collection<PlaceholderExpansion> current;
        try {
            current = expansions.get();
        } catch (RuntimeException | LinkageError failure) {
            return null;
        }
        if (current == null || current.size() > MAX_EXPANSIONS) return null;
        Map<String, LinkedHashSet<String>> grouped = new LinkedHashMap<>();
        int total = 0;
        for (PlaceholderExpansion expansion : current) {
            String identifier;
            List<String> declared;
            long started = System.nanoTime();
            try {
                identifier = expansion.getIdentifier();
                declared = expansion.getPlaceholders();
            } catch (RuntimeException | LinkageError failure) {
                logger.warning("Placeholder declaration callback failed");
                continue;
            } finally {
                if (System.nanoTime() - started > SLOW_CALLBACK_NANOS) {
                    logger.warning("Placeholder declaration callback exceeded 5 ms");
                }
            }
            if (identifier == null || identifier.equalsIgnoreCase("theatron") || declared == null) continue;
            if (declared.size() > MAX_PER_EXPANSION) return null;
            LinkedHashSet<String> eligible = grouped.computeIfAbsent(identifier, ignored -> new LinkedHashSet<>());
            for (String declaration : declared) {
                if (declaration == null || declaration.length() > MAX_DECLARATION_CHARS) return null;
                Matcher matcher = TOKEN.matcher(declaration);
                if (!matcher.matches() || !matcher.group(1).equalsIgnoreCase(identifier)) continue;
                if (eligible.add(declaration) && ++total > MAX_TOTAL) return null;
            }
            if (eligible.isEmpty()) grouped.remove(identifier);
        }
        List<Item> items = new ArrayList<>();
        grouped.entrySet().stream().sorted(Map.Entry.comparingByKey(TEXT_ORDER)).forEach(entry ->
            entry.getValue().stream().sorted(TEXT_ORDER).forEach(value -> items.add(new Item(entry.getKey(), value))));
        if (serializedBytes(items) > MAX_SNAPSHOT_BYTES) return null;
        return List.copyOf(items);
    }

    private static int serializedBytes(List<Item> items) {
        JsonArray encoded = new JsonArray();
        items.forEach(item -> encoded.add(item.json()));
        return encoded.toString().getBytes(StandardCharsets.UTF_8).length;
    }

    private static boolean matches(Item item, String search) {
        if (search.isEmpty()) return true;
        String haystack = (item.expansionIdentifier + " " + item.placeholder).toLowerCase(Locale.ROOT);
        for (String term : search.split(" ")) if (!haystack.contains(term)) return false;
        return true;
    }

    private static JsonObject page(
        String requestId, String search, String cursor, List<Item> items, String nextCursor
    ) {
        JsonObject payload = identity(requestId, search, cursor);
        JsonArray values = new JsonArray();
        items.forEach(item -> values.add(item.json()));
        payload.add("items", values);
        if (nextCursor == null) payload.add("nextCursor", com.google.gson.JsonNull.INSTANCE);
        else payload.addProperty("nextCursor", nextCursor);
        return payload;
    }

    private void unavailable(String requestId, String search, String cursor) {
        send.accept(UNAVAILABLE, identity(requestId, search, cursor));
    }

    private static JsonObject identity(String requestId, String search, String cursor) {
        JsonObject payload = new JsonObject();
        payload.addProperty("requestId", requestId);
        payload.addProperty("search", search);
        if (cursor != null) payload.addProperty("cursor", cursor);
        return payload;
    }

    private void expire(long now) {
        snapshots.entrySet().removeIf(entry -> now - entry.getValue().lastUsedAt >= IDLE_MILLIS);
    }

    private static String normalizeSearch(String search) {
        return String.join(" ", search.trim().toLowerCase(Locale.ROOT).split("\\s+")).trim();
    }

    private static String text(JsonObject value, String key) {
        return value.has(key) && value.get(key).isJsonPrimitive() ? value.get(key).getAsString() : null;
    }

    private static boolean uuid(String value) {
        try {
            return value != null && UUID.fromString(value).toString().equals(value);
        } catch (IllegalArgumentException failure) {
            return false;
        }
    }

    @Override
    public synchronized void close() {
        snapshots.clear();
    }

    private record Item(String expansionIdentifier, String placeholder) {
        JsonObject json() {
            JsonObject value = new JsonObject();
            value.addProperty("expansionIdentifier", expansionIdentifier);
            value.addProperty("placeholder", placeholder);
            return value;
        }
    }
    private record Cursor(String search, int offset) {}
    private record PageKey(String search, String cursor) {}
    private static final class Snapshot {
        private final List<Item> items;
        private final Map<String, Cursor> cursors = new LinkedHashMap<>();
        private final Map<PageKey, JsonObject> pages = new LinkedHashMap<>();
        private long lastUsedAt;
        private Snapshot(List<Item> items, long lastUsedAt) {
            this.items = items;
            this.lastUsedAt = lastUsedAt;
        }
    }
}
