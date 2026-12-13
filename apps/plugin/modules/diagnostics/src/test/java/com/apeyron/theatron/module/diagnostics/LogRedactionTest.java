package com.apeyron.theatron.module.diagnostics;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

import org.junit.jupiter.api.Test;

final class LogRedactionTest {
    @Test
    void masksIpv4AddressesWithOptionalPortAndKeepsPlayerNames() {
        assertEquals(
            "[12:34:56 INFO]: Steve[/[ip]] logged in with entity id 42",
            LogRedaction.redact("[12:34:56 INFO]: Steve[/203.0.113.7:54321] logged in with entity id 42"));
        assertEquals("Alex lost connection from [ip]", LogRedaction.redact("Alex lost connection from 10.0.0.1"));
        assertEquals("Paper version 1.21.4-232 (build 1.2.3)", LogRedaction.redact("Paper version 1.21.4-232 (build 1.2.3)"));
    }

    @Test
    void masksIpv6AddressesBracketedOrBareWithOptionalPort() {
        assertEquals("Notch[/[ip]] logged in", LogRedaction.redact("Notch[/[2001:db8::ff00:42:8329]:25565] logged in"));
        assertEquals("from [ip] ok", LogRedaction.redact("from 2001:0db8:85a3:0000:0000:8a2e:0370:7334 ok"));
        assertEquals("peer [ip]", LogRedaction.redact("peer fe80::1%eth0"));
        assertEquals("mapped [ip]", LogRedaction.redact("mapped ::ffff:192.0.2.1"));
        assertEquals("local [ip]", LogRedaction.redact("local [::1]:25565"));
        assertEquals("[08:15:00 WARN]: String::class at 12:30", LogRedaction.redact("[08:15:00 WARN]: String::class at 12:30"));
    }

    @Test
    void cutsTheLineOnlyAfterMaskingSoAnAddressAtTheBoundaryIsNeverLeftPartial() {
        String line = "x".repeat(LogRedaction.MAX_LINE_CHARS - 4) + " 203.0.113.7:51234 tail";

        String redacted = LogRedaction.redactLine(line);

        assertEquals(LogRedaction.MAX_LINE_CHARS, redacted.length());
        assertFalse(redacted.contains("203"));
    }

    @Test
    void masksZeroPaddedIpv4Octets() {
        assertEquals("from [ip]", LogRedaction.redact("from 010.001.002.003"));
    }

    @Test
    void masksLinkTokensAndBearerTokens() {
        assertEquals(
            "Herobrine issued server command: /theatron link [redacted]",
            LogRedaction.redact("Herobrine issued server command: /theatron link tl_9f8e7d6c5b4a"));
        assertEquals("Authorization: Bearer [redacted] sent", LogRedaction.redact("Authorization: Bearer eyJhbGciOi.J9.x-y_z sent"));
    }

    @Test
    void stripsAnsiOscAndControlCharactersButKeepsTabs() {
        assertEquals(
            "[INFO] Done (3.2s)! link\tat Foo",
            LogRedaction.redact("\033[32m[INFO]\033[0m Done (3.2s)!\033]8;;https://x\033\\ link\007\tat Foo\000"));
    }
}
