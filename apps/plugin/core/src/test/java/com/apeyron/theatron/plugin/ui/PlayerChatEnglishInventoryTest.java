package com.apeyron.theatron.plugin.ui;

import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.file.FileVisitResult;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Guards direct and indirect Theatron-authored chat copy across every runtime module. */
final class PlayerChatEnglishInventoryTest {
    private static final Pattern ITALIAN_COPY = Pattern.compile(
        "(?iu)[àèéìòù]|\\b(?:il|lo|la|gli|le|manca|mancante|impossibile|riprova|modulo|moduli|"
            + "attivazione|applicazione|ripristino|incompleto|firmato|pronto|regione|contiene|supera|"
            + "obbligatorio|condizione|nodo|collegamento|poligono|deve|può|disponibile)\\b");
    private static final Set<String> INDIRECT_CHAT_SOURCES = Set.of(
        "modules/hud/src/main/java/com/apeyron/theatron/module/hud/HudModule.java",
        "core/src/main/java/com/apeyron/theatron/plugin/runtime/InstallationEnrollmentClient.java"
    );
    private static final Set<String> PRESENTATION_SOURCE_ROOTS = Set.of(
        "core/src/main/java/com/apeyron/theatron/plugin/ui/",
        "module-api/src/main/java/com/apeyron/theatron/api/chat/"
    );

    @Test
    void inventoryIncludesPresentationHelpersAndIndirectCopyOwners() throws Exception {
        Set<String> inventory = chatOwnedSources(locatePluginRoot());

        assertTrue(inventory.contains(
            "core/src/main/java/com/apeyron/theatron/plugin/ui/Branding.java"));
        assertTrue(inventory.contains(
            "core/src/main/java/com/apeyron/theatron/plugin/ui/ProviderPresentation.java"));
        assertTrue(inventory.contains(
            "modules/hud/src/main/java/com/apeyron/theatron/module/hud/HudModule.java"));
        assertTrue(inventory.contains(
            "core/src/main/java/com/apeyron/theatron/plugin/runtime/InstallationEnrollmentClient.java"));
    }

    @Test
    void productionStringLiteralsContainNoItalianChatCopy() throws Exception {
        Path pluginRoot = locatePluginRoot();
        List<String> violations = new ArrayList<>();
        for (String relative : chatOwnedSources(pluginRoot).stream().sorted().toList()) {
            for (String literal : stringLiterals(Files.readString(pluginRoot.resolve(relative)))) {
                if (ITALIAN_COPY.matcher(literal).find()) {
                    violations.add(relative + ": " + literal);
                }
            }
        }
        assertEquals(List.of(), violations,
            "All Theatron-authored runtime copy must remain English; authored scenario values are dynamic, not source literals");
    }

    private static Set<String> chatOwnedSources(Path pluginRoot) throws Exception {
        Set<String> inventory = new HashSet<>();
        for (Path source : productionSources(pluginRoot)) {
            String relative = slashed(pluginRoot.relativize(source));
            String production = Files.readString(source);
            boolean presentationRoot = PRESENTATION_SOURCE_ROOTS.stream()
                .anyMatch(relative::startsWith);
            boolean presentationCategory = relative.contains("/ui/")
                || source.getFileName().toString().contains("Presentation")
                || production.contains("ChatPresentation.");
            boolean emitter = production.contains("sendMessage(")
                || production.contains("sendActionBar(")
                || production.contains("OpsNotice.toOnlineAdmins(");
            if (presentationRoot || presentationCategory || emitter
                || INDIRECT_CHAT_SOURCES.contains(relative)) inventory.add(relative);
        }
        for (String required : INDIRECT_CHAT_SOURCES) {
            if (!Files.isRegularFile(pluginRoot.resolve(required))) {
                throw new IllegalStateException("Missing indirect chat-copy owner: " + required);
            }
        }
        return Set.copyOf(inventory);
    }

    /**
     * Every production Java source. Build output is never entered: Gradle writes and deletes reports
     * there while this test runs, and a file vanishing mid-walk failed the release rehearsal.
     */
    private static List<Path> productionSources(Path pluginRoot) throws IOException {
        List<Path> sources = new ArrayList<>();
        Files.walkFileTree(pluginRoot, new SimpleFileVisitor<>() {
            @Override
            public FileVisitResult preVisitDirectory(Path directory, BasicFileAttributes attributes) {
                Path name = directory.getFileName();
                return name != null && (name.toString().equals("build") || name.toString().equals(".gradle"))
                    ? FileVisitResult.SKIP_SUBTREE : FileVisitResult.CONTINUE;
            }

            @Override
            public FileVisitResult visitFile(Path file, BasicFileAttributes attributes) {
                if (file.toString().endsWith(".java") && slashed(file).contains("/src/main/java/")) sources.add(file);
                return FileVisitResult.CONTINUE;
            }
        });
        return sources;
    }

    /** Inventory keys are forward-slash paths on every OS, so Windows scans exactly what Linux scans. */
    private static String slashed(Path path) {
        return path.toString().replace(path.getFileSystem().getSeparator(), "/");
    }

    /** Small Java lexer: skips comments and character literals without losing URLs containing //. */
    private static List<String> stringLiterals(String source) {
        List<String> literals = new ArrayList<>();
        for (int index = 0; index < source.length();) {
            char current = source.charAt(index);
            if (current == '/' && index + 1 < source.length() && source.charAt(index + 1) == '/') {
                index = source.indexOf('\n', index + 2);
                if (index < 0) break;
            } else if (current == '/' && index + 1 < source.length()
                && source.charAt(index + 1) == '*') {
                int end = source.indexOf("*/", index + 2);
                index = end < 0 ? source.length() : end + 2;
            } else if (current == '\'') {
                index = quotedEnd(source, index, '\'');
            } else if (current == '"') {
                int end = quotedEnd(source, index, '"');
                literals.add(source.substring(index, Math.min(end, source.length())));
                index = end;
            } else {
                index++;
            }
        }
        return literals;
    }

    private static int quotedEnd(String source, int start, char quote) {
        boolean escaped = false;
        for (int index = start + 1; index < source.length(); index++) {
            char current = source.charAt(index);
            if (current == quote && !escaped) return index + 1;
            if (current == '\\' && !escaped) escaped = true;
            else escaped = false;
        }
        return source.length();
    }

    private static Path locatePluginRoot() {
        Path current = Path.of("").toAbsolutePath().normalize();
        while (current != null) {
            if (Files.isDirectory(current.resolve("core"))
                && Files.isDirectory(current.resolve("module-api"))
                && Files.isDirectory(current.resolve("modules"))) return current;
            current = current.getParent();
        }
        throw new IllegalStateException("Could not locate the plugin project from "
            + Path.of("").toAbsolutePath().toString().toLowerCase(Locale.ROOT));
    }
}
