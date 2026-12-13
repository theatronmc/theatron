package com.apeyron.theatron.gradle.extension;

import javax.inject.Inject;
import org.gradle.api.Action;
import org.gradle.api.model.ObjectFactory;
import org.gradle.api.provider.Property;

/** The {@code theatron} block of an extension build. */
public abstract class TheatronExtension {
    private final ExtensionSpec extension;

    @Inject
    public TheatronExtension(ObjectFactory objects) {
        extension = objects.newInstance(ExtensionSpec.class);
    }

    /** Publisher namespace. Extension and entry ids carry it as their prefix, as in {@code acme:greeter}. */
    public abstract Property<String> getNamespace();

    /**
     * Runtime ABI the extension is written against. Optional; when set, the build fails unless the
     * applied SDK implements exactly this ABI.
     */
    public abstract Property<Integer> getAbi();

    /**
     * The Paper target this build compiles and packages. Defaults to the {@code theatron.target}
     * Gradle property, then to the first declared target, then to the newest SDK target.
     */
    public abstract Property<String> getTarget();

    /** The extension package this build produces. */
    public ExtensionSpec getExtension() {
        return extension;
    }

    /** Configures the extension package this build produces. */
    public void extension(Action<? super ExtensionSpec> action) {
        action.execute(extension);
    }
}
