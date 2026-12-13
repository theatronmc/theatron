package com.apeyron.theatron.gradle.extension;

import groovy.json.JsonOutput;
import groovy.json.JsonSlurper;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Map;
import java.util.TreeMap;
import java.util.regex.Pattern;
import javax.inject.Inject;
import org.gradle.api.DefaultTask;
import org.gradle.api.GradleException;
import org.gradle.api.file.DirectoryProperty;
import org.gradle.api.file.RegularFileProperty;
import org.gradle.api.provider.Property;
import org.gradle.api.tasks.Input;
import org.gradle.api.tasks.InputFile;
import org.gradle.api.tasks.Internal;
import org.gradle.api.tasks.OutputFile;
import org.gradle.api.tasks.PathSensitive;
import org.gradle.api.tasks.PathSensitivity;
import org.gradle.api.tasks.TaskAction;
import org.gradle.process.ExecOperations;
import org.gradle.process.ExecResult;
import org.gradle.work.DisableCachingByDefault;

/**
 * Writes {@code <artifactName>-<target>.release.json}, the envelope binding the canonical manifest
 * and jar digests to the target and provenance.
 */
@DisableCachingByDefault(because = "Provenance is read on every run")
public abstract class WriteExtensionRelease extends DefaultTask {
    /** The source revision of a build with neither a stamped commit nor a git checkout. */
    public static final String UNKNOWN_SOURCE_REVISION = "0000000000000000000000000000000000000000";
    private static final Pattern COMMIT = Pattern.compile("[a-f0-9]{40}|[a-f0-9]{64}");

    public WriteExtensionRelease() {
        // Provenance follows the source revision even when the jar bytes are unchanged.
        getOutputs().upToDateWhen(task -> false);
    }

    /** The packaged extension jar. */
    @InputFile
    @PathSensitive(PathSensitivity.NAME_ONLY)
    public abstract RegularFileProperty getArtifact();

    /** The generated {@code extension.json}. */
    @InputFile
    @PathSensitive(PathSensitivity.NAME_ONLY)
    public abstract RegularFileProperty getManifest();

    /** The Paper target the jar was built for. */
    @Input
    public abstract Property<String> getTarget();

    /** Publisher namespace; the extension id must carry it as its prefix. */
    @Input
    public abstract Property<String> getNamespace();

    /**
     * The commit CI stamps; without it the build reads the checkout's {@code HEAD}, and without a
     * checkout it records {@value #UNKNOWN_SOURCE_REVISION}.
     */
    @Internal
    public abstract Property<String> getCommitSha();

    /** Checkout whose {@code HEAD} is the source revision when no commit is stamped. */
    @Internal
    public abstract DirectoryProperty getSourceDirectory();

    /** The release envelope file, named after the jar. */
    @OutputFile
    public abstract RegularFileProperty getOutput();

    @Inject
    protected abstract ExecOperations getExecOperations();

    @TaskAction
    void write() throws IOException {
        byte[] manifest = Files.readAllBytes(getManifest().get().getAsFile().toPath());
        byte[] artifact = Files.readAllBytes(getArtifact().get().getAsFile().toPath());
        Map<?, ?> definition = (Map<?, ?>) new JsonSlurper().parse(manifest);
        String namespace = getNamespace().get();
        Object id = definition.get("id");
        if (!(id instanceof String value) || !value.startsWith(namespace + ":")) {
            throw new GradleException("Extension id '" + id + "' is outside the declared namespace '" + namespace + "'");
        }
        TreeMap<String, Object> extension = new TreeMap<>();
        extension.put("id", id);
        extension.put("version", definition.get("version"));
        TreeMap<String, Object> provenance = new TreeMap<>();
        provenance.put("publisher", namespace + ":publisher");
        provenance.put("sourceRevision", sourceRevision());
        TreeMap<String, Object> release = new TreeMap<>();
        release.put("protocol", 1);
        release.put("extension", extension);
        release.put("target", getTarget().get());
        release.put("manifestSha256", sha256(manifest));
        release.put("artifactSha256", sha256(artifact));
        release.put("provenance", provenance);
        Files.writeString(getOutput().get().getAsFile().toPath(), JsonOutput.toJson(release), StandardCharsets.UTF_8);
    }

    private String sourceRevision() {
        String stamped = getCommitSha().getOrElse("").trim();
        if (!stamped.isEmpty()) return stamped;
        File directory = getSourceDirectory().get().getAsFile();
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        try {
            ExecResult result = getExecOperations().exec(spec -> {
                spec.commandLine("git", "rev-parse", "HEAD");
                spec.setWorkingDir(directory);
                spec.setStandardOutput(output);
                spec.setErrorOutput(OutputStream.nullOutputStream());
                spec.setIgnoreExitValue(true);
            });
            String head = output.toString(StandardCharsets.UTF_8).trim();
            if (result.getExitValue() == 0 && COMMIT.matcher(head).matches()) return head;
        } catch (GradleException e) {
            // No git executable.
        }
        getLogger().warn("CI_COMMIT_SHA is unset and {} is not a git checkout with a commit; {} records the unknown "
                + "source revision {}", directory, getOutput().get().getAsFile().getName(), UNKNOWN_SOURCE_REVISION);
        return UNKNOWN_SOURCE_REVISION;
    }

    private static String sha256(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
