package com.apeyron.theatron.packcompiler;

import java.util.List;

record CompilationResult(
    int contractVersion,
    String exactTarget,
    String compilerVersion,
    String presentationInputHash,
    String artifactSha256,
    String minecraftSha1,
    String uuid,
    long sizeBytes,
    int packFormat,
    int protocolMin,
    int protocolMax,
    List<Entry> entries,
    List<Diagnostic> diagnostics,
    /** Present only for a build with `bedrock: true`; Gson leaves a null field out, so a Java-only result is unchanged. */
    BedrockOutput bedrock
) {
    record Entry(String path, String sha256, long sizeBytes) {}
    record Diagnostic(String code, String path, String message, String owner) {}
}
