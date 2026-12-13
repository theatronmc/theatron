package com.apeyron.theatron.gradle.extension;

import groovy.json.JsonOutput;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.TreeMap;
import org.gradle.api.DefaultTask;
import org.gradle.api.file.RegularFileProperty;
import org.gradle.api.provider.Property;
import org.gradle.api.tasks.Input;
import org.gradle.api.tasks.OutputFile;
import org.gradle.api.tasks.TaskAction;
import org.gradle.work.DisableCachingByDefault;

/**
 * Writes {@code <artifactName>-<target>.catalog.json}: the catalog title and description. They stay outside the
 * release envelope, whose grammar is closed.
 */
@DisableCachingByDefault(because = "Writing two strings is cheaper than a cache lookup")
public abstract class WriteExtensionCatalogEntry extends DefaultTask {
    /** Written as the catalog {@code title}. */
    @Input
    public abstract Property<String> getCatalogTitle();

    /** Written as the catalog {@code description}. */
    @Input
    public abstract Property<String> getCatalogDescription();

    /** The catalog entry file, named after the jar. */
    @OutputFile
    public abstract RegularFileProperty getOutput();

    @TaskAction
    void write() {
        TreeMap<String, Object> entry = new TreeMap<>();
        entry.put("title", getCatalogTitle().get());
        entry.put("description", getCatalogDescription().get());
        try {
            Files.writeString(getOutput().get().getAsFile().toPath(), JsonOutput.toJson(entry), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
