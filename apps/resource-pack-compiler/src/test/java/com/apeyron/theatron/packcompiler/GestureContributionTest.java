package com.apeyron.theatron.packcompiler;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import java.util.zip.ZipFile;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

final class GestureContributionTest {
    @TempDir Path temporary;

    @Test
    void refusesContributionFromAnotherExactTarget() throws Exception {
        Path sources = Files.createDirectory(temporary.resolve("sources"));
        Path bundle = temporary.resolve("gesture.zip");
        try (ZipOutputStream zip = new ZipOutputStream(Files.newOutputStream(bundle))) {
            zip.putNextEntry(new ZipEntry("manifest.json"));
            zip.write("""
                {"contractVersion":1,"owner":"gesture","exactTarget":"paper-1.21.4","files":[]}
                """.getBytes(StandardCharsets.UTF_8));
            zip.closeEntry();
        }
        byte[] bytes = Files.readAllBytes(bundle);
        String hash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        Files.write(sources.resolve(hash), bytes);
        CompilerInput input = new CompilerInput(1, "paper-26.2", "test-v1", "a".repeat(64),
            "b".repeat(64), "required", List.of(), List.of(), List.of(),
            List.of(new CompilerInput.ModuleContribution("gesture", 1, hash, bytes.length, "gesture")));

        CompilationException failure = assertThrows(CompilationException.class,
            () -> new ResourcePackCompiler().compile(input, sources, temporary.resolve("output")));
        assertEquals("contribution.target", failure.code());
    }

    @Test
    void collisionPreservesLastPackAndRemovalDropsOnlyContributionFiles() throws Exception {
        Path sources = Files.createDirectory(temporary.resolve("sources"));
        Path output = temporary.resolve("output");
        CompilerInput.ModuleContribution gesture = contribution(sources, "assets/theatron/models/gesture/head.json");
        ResourcePackCompiler compiler = new ResourcePackCompiler();
        compiler.compile(input(List.of(gesture)), sources, output);
        byte[] previous = Files.readAllBytes(output.resolve("pack.zip"));

        CompilationException collision = assertThrows(CompilationException.class,
            () -> compiler.compile(input(List.of(gesture, gesture)), sources, output));
        assertEquals("path.collision", collision.code());
        assertArrayEquals(previous, Files.readAllBytes(output.resolve("pack.zip")));

        compiler.compile(input(List.of()), sources, output);
        try (ZipFile zip = new ZipFile(output.resolve("pack.zip").toFile())) {
            assertEquals(1, zip.size());
            assertFalse(zip.getEntry("pack.mcmeta") == null);
        }
    }

    @Test
    void traversalCannotReplaceTheLastValidPack() throws Exception {
        Path sources = Files.createDirectory(temporary.resolve("sources"));
        Path output = temporary.resolve("output");
        ResourcePackCompiler compiler = new ResourcePackCompiler();
        compiler.compile(input(List.of()), sources, output);
        byte[] previous = Files.readAllBytes(output.resolve("pack.zip"));
        CompilerInput.ModuleContribution unsafe = contribution(sources, "../escape.json");

        CompilationException failure = assertThrows(CompilationException.class,
            () -> compiler.compile(input(List.of(unsafe)), sources, output));
        assertEquals("path.traversal", failure.code());
        assertArrayEquals(previous, Files.readAllBytes(output.resolve("pack.zip")));
        assertFalse(Files.exists(temporary.resolve("escape.json")));
    }

    private CompilerInput.ModuleContribution contribution(Path sources, String path) throws Exception {
        byte[] model = "{}\n".getBytes(StandardCharsets.UTF_8);
        String modelHash = hash(model);
        Path bundle = Files.createTempFile(temporary, "contribution-", ".zip");
        String manifest = "{\"contractVersion\":1,\"owner\":\"gesture\",\"exactTarget\":\"paper-1.21.4\",\"files\":["
            + "{\"path\":\"" + path + "\",\"sha256\":\"" + modelHash + "\",\"sizeBytes\":" + model.length + "}]}";
        try (ZipOutputStream zip = new ZipOutputStream(Files.newOutputStream(bundle))) {
            zip.putNextEntry(new ZipEntry("manifest.json"));
            zip.write(manifest.getBytes(StandardCharsets.UTF_8));
            zip.closeEntry();
            zip.putNextEntry(new ZipEntry("files/" + path));
            zip.write(model);
            zip.closeEntry();
        }
        byte[] bytes = Files.readAllBytes(bundle);
        String digest = hash(bytes);
        Files.write(sources.resolve(digest), bytes);
        return new CompilerInput.ModuleContribution("gesture", 1, digest, bytes.length, digest);
    }

    private static CompilerInput input(List<CompilerInput.ModuleContribution> contributions) {
        return new CompilerInput(1, "paper-1.21.4", "test-v1", "a".repeat(64), "b".repeat(64),
            "required", List.of(), List.of(), List.of(), contributions);
    }

    private static String hash(byte[] bytes) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
    }
}
