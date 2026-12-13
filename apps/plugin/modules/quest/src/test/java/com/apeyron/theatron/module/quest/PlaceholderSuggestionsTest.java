package com.apeyron.theatron.module.quest;

import com.google.gson.JsonObject;
import me.clip.placeholderapi.expansion.PlaceholderExpansion;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

final class PlaceholderSuggestionsTest {
    @Test
    void returnsSortedEligibleSuggestionsAndReusesSnapshotForSearch() {
        PlaceholderExpansion vault = expansion("Vault", List.of(
            "%Vault_balance%", "%other_balance%", "%Vault_balance%", "Vault_bare"));
        PlaceholderExpansion player = expansion("player", List.of(
            "%player_name%", "%player_stat_<name>%"));
        PlaceholderExpansion own = expansion("theatron", List.of("%theatron_tracked:quest%"));
        List<Response> responses = new ArrayList<>();
        AtomicLong now = new AtomicLong(1_000);
        PlaceholderSuggestions suggestions = new PlaceholderSuggestions(
            () -> List.of(vault, player, own), Runnable::run,
            (type, payload) -> responses.add(new Response(type, payload)),
            Logger.getAnonymousLogger(), now::get);

        suggestions.handle(request("00000000-0000-0000-0000-000000000001", "", null));
        suggestions.handle(request("00000000-0000-0000-0000-000000000001", "PLAYER stat", null));

        assertEquals("placeholder.suggestions.page", responses.get(0).type());
        assertEquals("player", responses.get(0).payload().getAsJsonArray("items").get(0)
            .getAsJsonObject().get("expansionIdentifier").getAsString());
        assertEquals("%player_name%", responses.get(0).payload().getAsJsonArray("items").get(0)
            .getAsJsonObject().get("placeholder").getAsString());
        assertEquals(3, responses.get(0).payload().getAsJsonArray("items").size());
        assertEquals(1, responses.get(1).payload().getAsJsonArray("items").size());
    }

    @Test
    void pagesOneHundredRowsWithOpaqueIdempotentCursor() {
        List<String> declarations = new ArrayList<>();
        for (int index = 0; index < 101; index++) {
            declarations.add("%many_value_" + String.format("%03d", index) + "%");
        }
        List<Response> responses = new ArrayList<>();
        PlaceholderSuggestions suggestions = new PlaceholderSuggestions(
            () -> List.of(expansion("many", declarations)), Runnable::run,
            (type, payload) -> responses.add(new Response(type, payload)),
            Logger.getAnonymousLogger(), () -> 1_000L);
        String requestId = "00000000-0000-0000-0000-000000000002";

        suggestions.handle(request(requestId, "", null));
        String cursor = responses.get(0).payload().get("nextCursor").getAsString();
        suggestions.handle(request(requestId, "", cursor));
        suggestions.handle(request(requestId, "", cursor));

        assertEquals(100, responses.get(0).payload().getAsJsonArray("items").size());
        assertEquals(1, responses.get(1).payload().getAsJsonArray("items").size());
        assertEquals(responses.get(1).payload(), responses.get(2).payload());
    }

    @Test
    void rejectsWholeCollectionWhenBoundCrossed() {
        List<String> declarations = new ArrayList<>();
        for (int index = 0; index < 501; index++) declarations.add("%large_" + index + "%");
        List<Response> responses = new ArrayList<>();
        PlaceholderSuggestions suggestions = new PlaceholderSuggestions(
            () -> List.of(expansion("large", declarations)), Runnable::run,
            (type, payload) -> responses.add(new Response(type, payload)),
            Logger.getAnonymousLogger(), () -> 1_000L);

        suggestions.handle(request("00000000-0000-0000-0000-000000000003", "", null));

        assertEquals("placeholder.suggestions.unavailable", responses.getFirst().type());
    }

    @Test
    void isolatesBrokenExpansionAndExpiresOrEvictsIdleSnapshots() {
        PlaceholderExpansion broken = mock(PlaceholderExpansion.class);
        when(broken.getIdentifier()).thenThrow(new LinkageError("broken provider"));
        AtomicInteger collections = new AtomicInteger();
        AtomicLong now = new AtomicLong(1_000);
        List<Response> responses = new ArrayList<>();
        PlaceholderSuggestions suggestions = new PlaceholderSuggestions(
            () -> {
                collections.incrementAndGet();
                return List.of(broken, expansion("ok", List.of("%ok_value%")));
            }, Runnable::run, (type, payload) -> responses.add(new Response(type, payload)),
            Logger.getAnonymousLogger(), now::get);

        for (int index = 1; index <= 5; index++) {
            suggestions.handle(request(String.format("00000000-0000-0000-0000-%012d", index), "", null));
        }
        suggestions.handle(request("00000000-0000-0000-0000-000000000001", "ok", null));
        now.addAndGet(Duration.ofMinutes(5).toMillis());
        suggestions.handle(request("00000000-0000-0000-0000-000000000005", "ok", null));
        suggestions.close();
        suggestions.handle(request("00000000-0000-0000-0000-000000000005", "ok", null));

        assertEquals(8, collections.get());
        assertEquals("placeholder.suggestions.page", responses.getFirst().type());
    }

    @Test
    void retainsValidDeclarationsFromSlowCallbackAndHidesEmptyExpansion() {
        PlaceholderExpansion slow = mock(PlaceholderExpansion.class);
        when(slow.getIdentifier()).thenReturn("slow");
        when(slow.getPlaceholders()).thenAnswer(ignored -> {
            Thread.sleep(8);
            return List.of("%slow_value%");
        });
        List<Response> responses = new ArrayList<>();
        PlaceholderSuggestions suggestions = new PlaceholderSuggestions(
            () -> List.of(expansion("empty", List.of()), slow), Runnable::run,
            (type, payload) -> responses.add(new Response(type, payload)),
            Logger.getAnonymousLogger(), () -> 1_000L);

        suggestions.handle(request("00000000-0000-0000-0000-000000000009", "", null));

        assertEquals(1, responses.getFirst().payload().getAsJsonArray("items").size());
        assertEquals("slow", responses.getFirst().payload().getAsJsonArray("items").get(0)
            .getAsJsonObject().get("expansionIdentifier").getAsString());
    }

    private static PlaceholderExpansion expansion(String identifier, List<String> placeholders) {
        PlaceholderExpansion expansion = mock(PlaceholderExpansion.class);
        when(expansion.getIdentifier()).thenReturn(identifier);
        when(expansion.getPlaceholders()).thenReturn(placeholders);
        return expansion;
    }

    private static JsonObject request(String requestId, String search, String cursor) {
        JsonObject request = new JsonObject();
        request.addProperty("requestId", requestId);
        request.addProperty("search", search);
        if (cursor != null) request.addProperty("cursor", cursor);
        return request;
    }

    private record Response(String type, JsonObject payload) {}
}
