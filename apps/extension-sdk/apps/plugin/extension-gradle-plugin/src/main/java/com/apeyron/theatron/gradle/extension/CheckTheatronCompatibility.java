package com.apeyron.theatron.gradle.extension;

import java.util.ArrayList;
import java.util.List;
import org.gradle.api.DefaultTask;
import org.gradle.api.GradleException;
import org.gradle.api.provider.ListProperty;
import org.gradle.api.provider.Property;
import org.gradle.api.tasks.Input;
import org.gradle.api.tasks.Optional;
import org.gradle.api.tasks.TaskAction;
import org.gradle.work.DisableCachingByDefault;

/** Fails when the extension's declared ABI or targets do not match the applied SDK. */
@DisableCachingByDefault(because = "Produces no output")
public abstract class CheckTheatronCompatibility extends DefaultTask {
    /** Version of the applied extension SDK. */
    @Input
    public abstract Property<String> getSdkVersion();

    /** Runtime ABI the applied SDK implements. */
    @Input
    public abstract Property<Integer> getSdkAbi();

    /** Paper targets the applied SDK supports. */
    @Input
    public abstract ListProperty<String> getSupportedTargets();

    /** Runtime ABI the extension declares, if any. */
    @Input
    @Optional
    public abstract Property<Integer> getDeclaredAbi();

    /** Paper targets the extension supports. */
    @Input
    public abstract ListProperty<String> getDeclaredTargets();

    /** The Paper target this build packages. */
    @Input
    public abstract Property<String> getTarget();

    @TaskAction
    void check() {
        List<String> problems = new ArrayList<>();
        String sdk = "Theatron extension SDK " + getSdkVersion().get();
        int abi = getSdkAbi().get();
        if (getDeclaredAbi().isPresent() && getDeclaredAbi().get() != abi) {
            problems.add("The extension declares runtime ABI " + getDeclaredAbi().get() + ", but " + sdk
                    + " implements ABI " + abi + ". Apply a plugin version whose SDK implements ABI "
                    + getDeclaredAbi().get() + ", or port the extension to ABI " + abi + " and declare it.");
        }
        List<String> supported = getSupportedTargets().get();
        List<String> declared = getDeclaredTargets().get();
        for (String target : declared) {
            if (!supported.contains(target)) {
                problems.add(SdkRelease.unsupportedTarget(getSdkVersion().get(), supported, target));
            }
        }
        String target = getTarget().get();
        if (!declared.contains(target)) {
            problems.add("Build target '" + target + "' is not one of the extension's targets: "
                    + String.join(", ", declared));
        }
        if (!problems.isEmpty()) throw new GradleException(String.join("\n", problems));
    }
}
