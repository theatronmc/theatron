package com.apeyron.theatron.extensions.standard

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test

class ProviderVersionsTest {
    @Test fun `reported versions are matched by their leading dotted numeric part`() {
        val cases = listOf(
            Triple("5.4..<6", "5.4.102", true),
            Triple("5.4..<6", "5.4.102-SNAPSHOT", true),
            Triple("5.4..<6", "5.3.9", false),
            Triple("5.4..<6", "6", false),
            Triple("5.4..<6", "6.0.0.0", false),
            Triple("5.4..<=6", "6.0", true),
            Triple("5.4..<=6", "6.0.1", false),
            Triple("2..", "17.0.1 (build 3)", true),
            Triple("2..", "git-Paper-123", false),
            Triple("2..", "", false),
            Triple("1.0..", "1", true),
            Triple("1..", "05.1", false),
            Triple("1..", "5.01-SNAPSHOT", false),
            Triple("1..", "1234567890.0", false),
            Triple("1..", "1.2.3.4.5", false),
            Triple("1..", "1.2.3.4-b5", true),
        )
        for ((range, version, expected) in cases) assertEquals(expected, ProviderVersions.contains(range, version), "$version in $range")
    }
}
