package com.apeyron.theatron.gradle.extension;

import java.util.Arrays;
import org.gradle.api.Action;
import org.gradle.api.provider.ListProperty;
import org.gradle.api.provider.Property;
import org.gradle.api.tasks.Nested;

/** The extension package a build produces. */
public abstract class ExtensionSpec {
    /** Display name; written as {@code title} in the catalog entry ({@code <artifactName>-<target>.catalog.json}). */
    public abstract Property<String> getName();

    /** One-line summary; written as {@code description} in the catalog entry ({@code <artifactName>-<target>.catalog.json}). */
    public abstract Property<String> getDescription();

    /** Fully qualified class name of the {@code ExtensionBlueprint}. */
    public abstract Property<String> getBlueprint();

    /** Jar base name; the jar is {@code <artifactName>-<target>.jar}. Defaults to the project name. */
    public abstract Property<String> getArtifactName();

    /** Paper targets the extension supports. Defaults to every target the applied SDK supports. */
    public abstract ListProperty<String> getTargets();

    /** Adds supported Paper targets, such as {@code targets("paper-26.3")}. */
    public void targets(String... names) {
        getTargets().addAll(Arrays.asList(names));
    }

    /** The Paper plugins the extension calls. */
    @Nested
    public abstract PaperSpec getPaper();

    /** Configures the Paper plugins the extension calls, such as {@code paper { dependency("LuckPerms") }}. */
    public void paper(Action<? super PaperSpec> action) {
        action.execute(getPaper());
    }
}
