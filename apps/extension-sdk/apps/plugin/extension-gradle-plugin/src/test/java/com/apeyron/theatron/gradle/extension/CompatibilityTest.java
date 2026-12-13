package com.apeyron.theatron.gradle.extension;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import org.gradle.testkit.runner.BuildResult;
import org.gradle.testkit.runner.GradleRunner;
import org.gradle.testkit.runner.TaskOutcome;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class CompatibilityTest {
    private static final SdkRelease SDK = SdkRelease.load();

    @TempDir
    Path project;

    @Test
    void acceptsTheSdkAbiAndASupportedTarget() throws IOException {
        String target = SDK.targetNames().get(SDK.targetNames().size() - 1);
        BuildResult result = runner(theatron("abi = " + SDK.abi(), "targets(\"" + target + "\")")).build();
        assertEquals(TaskOutcome.SUCCESS, result.task(":checkTheatronCompatibility").getOutcome());
    }

    @Test
    void refusesAnotherAbi() throws IOException {
        int declared = SDK.abi() - 1;
        String output = runner(theatron("abi = " + declared, "")).buildAndFail().getOutput();
        assertTrue(output.contains("The extension declares runtime ABI " + declared + ", but Theatron extension SDK "
                + SDK.version() + " implements ABI " + SDK.abi()), output);
    }

    @Test
    void refusesATargetTheSdkDoesNotSupport() throws IOException {
        String output = runner(theatron("", "targets(\"paper-1.8.8\")")).buildAndFail().getOutput();
        assertTrue(output.contains("Target 'paper-1.8.8' is not supported by Theatron extension SDK " + SDK.version()), output);
    }

    @Test
    void refusesABuildTargetOutsideTheDeclaredTargets() throws IOException {
        String declared = SDK.targetNames().get(0);
        String selected = SDK.targetNames().get(1);
        String output = runner(theatron("", "targets(\"" + declared + "\")"), "-Ptheatron.target=" + selected)
                .buildAndFail().getOutput();
        assertTrue(output.contains("Build target '" + selected + "' is not one of the extension's targets: " + declared), output);
    }

    private static String theatron(String setting, String targets) {
        return """
                theatron {
                    namespace = "acme"
                    %s
                    extension {
                        name = "Greeter"
                        description = "Greets players."
                        blueprint = "com.acme.greeter.GreeterBlueprint"
                        %s
                    }
                }
                """.formatted(setting, targets);
    }

    private GradleRunner runner(String theatron, String... arguments) throws IOException {
        Files.writeString(project.resolve("settings.gradle.kts"), "rootProject.name = \"greeter\"\n");
        Files.writeString(project.resolve("build.gradle.kts"), "plugins { id(\"com.apeyron.theatron.extension\") }\n" + theatron);
        String[] all = new String[arguments.length + 1];
        all[0] = "checkTheatronCompatibility";
        System.arraycopy(arguments, 0, all, 1, arguments.length);
        return GradleRunner.create().withProjectDir(project.toFile()).withPluginClasspath().withArguments(all);
    }
}
