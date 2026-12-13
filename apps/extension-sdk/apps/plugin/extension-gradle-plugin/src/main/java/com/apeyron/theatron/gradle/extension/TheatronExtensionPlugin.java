package com.apeyron.theatron.gradle.extension;

import groovy.json.JsonOutput;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import org.gradle.api.GradleException;
import org.gradle.api.Plugin;
import org.gradle.api.Project;
import org.gradle.api.artifacts.Configuration;
import org.gradle.api.artifacts.dsl.DependencyHandler;
import org.gradle.api.artifacts.dsl.RepositoryHandler;
import org.gradle.api.artifacts.repositories.MavenArtifactRepository;
import org.gradle.api.file.Directory;
import org.gradle.api.file.ProjectLayout;
import org.gradle.api.plugins.JavaPlugin;
import org.gradle.api.plugins.JavaPluginExtension;
import org.gradle.api.provider.Provider;
import org.gradle.api.provider.ProviderFactory;
import org.gradle.api.tasks.JavaExec;
import org.gradle.api.tasks.SourceSet;
import org.gradle.api.tasks.SourceSetContainer;
import org.gradle.api.tasks.TaskContainer;
import org.gradle.api.tasks.TaskProvider;
import org.gradle.api.tasks.bundling.Jar;
import org.gradle.api.tasks.compile.JavaCompile;
import org.gradle.jvm.toolchain.JavaLanguageVersion;
import org.gradle.jvm.toolchain.JavaToolchainService;
import org.gradle.language.jvm.tasks.ProcessResources;

/**
 * Builds a Theatron extension package: compiles against the SDK and the target's Paper API,
 * generates the descriptors from the blueprint, and writes the thin jar, release envelope and
 * catalog entry.
 */
public class TheatronExtensionPlugin implements Plugin<Project> {
    static final String PAPER_REPOSITORY = "https://repo.papermc.io/repository/maven-public/";
    static final String GSON = "com.google.code.gson:gson:2.11.0";
    static final String DESCRIPTOR_COMPILER = "com.apeyron.theatron.extensions.tooling.DescriptorCompiler";

    @Override
    public void apply(Project project) {
        SdkRelease sdk = SdkRelease.load();
        project.getPluginManager().apply(JavaPlugin.class);
        ProviderFactory providers = project.getProviders();
        ProjectLayout layout = project.getLayout();
        TaskContainer tasks = project.getTasks();

        TheatronExtension theatron = project.getExtensions().create("theatron", TheatronExtension.class);
        ExtensionSpec spec = theatron.getExtension();
        spec.getArtifactName().convention(project.getName());
        Provider<List<String>> declaredTargets = spec.getTargets()
                .map(names -> names.isEmpty() ? sdk.targetNames() : List.copyOf(names))
                .orElse(sdk.targetNames());
        theatron.getTarget().convention(providers.gradleProperty("theatron.target")
                .orElse(spec.getTargets().map(names ->
                        names.isEmpty() ? sdk.targetNames().get(sdk.targetNames().size() - 1) : names.get(0))));
        Provider<SdkRelease.Target> target = theatron.getTarget().map(sdk::target);

        // A project without repositories resolves from settings, which must then list PaperMC: adding a
        // project repository there would override them or trip the settings' repositories mode. PaperMC
        // goes first, where it was when the plugin added it before the build script's repositories.
        project.afterEvaluate(evaluated -> {
            RepositoryHandler repositories = evaluated.getRepositories();
            if (repositories.isEmpty()) return;
            MavenArtifactRepository paper = repositories.withType(MavenArtifactRepository.class).stream()
                    .filter(repository -> (repository.getUrl().toString().replaceFirst("/?$", "/")).equals(PAPER_REPOSITORY))
                    .findFirst()
                    .orElseGet(() -> repositories.maven(repository -> {
                        repository.setName("PaperMC");
                        repository.setUrl(PAPER_REPOSITORY);
                    }));
            repositories.remove(paper);
            repositories.addFirst(paper);
        });

        DependencyHandler dependencies = project.getDependencies();
        dependencies.addProvider(JavaPlugin.COMPILE_ONLY_CONFIGURATION_NAME, target.map(SdkRelease.Target::paperApi));
        for (String notation : List.of(sdk.coordinate("extension-sdk"), sdk.coordinate("extension-standard"),
                sdk.coordinate("extension-contracts"), GSON)) {
            dependencies.add(JavaPlugin.COMPILE_ONLY_CONFIGURATION_NAME, notation);
            dependencies.add(JavaPlugin.TEST_IMPLEMENTATION_CONFIGURATION_NAME, notation);
        }
        Configuration tooling = project.getConfigurations().create("theatronExtensionTooling", configuration -> {
            configuration.setDescription("The build-time descriptor compiler.");
            configuration.setCanBeConsumed(false);
        });
        dependencies.add(tooling.getName(), sdk.coordinate("extension-tooling"));
        dependencies.add(tooling.getName(), "org.jetbrains.kotlin:kotlin-stdlib:" + sdk.kotlinVersion());

        project.getPluginManager().withPlugin("org.jetbrains.kotlin.jvm",
                kotlin -> KotlinVersionGuard.apply(project, sdk.kotlinVersion()));

        JavaPluginExtension java = project.getExtensions().getByType(JavaPluginExtension.class);
        Provider<JavaLanguageVersion> jdk = target.map(t -> JavaLanguageVersion.of(t.jdk()));
        java.getToolchain().getLanguageVersion().set(jdk);
        tasks.withType(JavaCompile.class).configureEach(task ->
                task.getOptions().getRelease().set(target.map(SdkRelease.Target::javaRelease)));

        TaskProvider<CheckTheatronCompatibility> compatibility =
                tasks.register("checkTheatronCompatibility", CheckTheatronCompatibility.class, task -> {
                    task.setGroup("verification");
                    task.setDescription("Verify the declared runtime ABI and targets against the applied extension SDK.");
                    task.getSdkVersion().set(sdk.version());
                    task.getSdkAbi().set(sdk.abi());
                    task.getSupportedTargets().set(sdk.targetNames());
                    task.getDeclaredAbi().set(theatron.getAbi());
                    task.getDeclaredTargets().set(declaredTargets);
                    task.getTarget().set(theatron.getTarget());
                });
        tasks.named("check", task -> task.dependsOn(compatibility));

        SourceSet main = project.getExtensions().getByType(SourceSetContainer.class)
                .getByName(SourceSet.MAIN_SOURCE_SET_NAME);
        Provider<Directory> descriptorDirectory = layout.getBuildDirectory().dir("generated/extension-descriptor");
        JavaToolchainService toolchains = project.getExtensions().getByType(JavaToolchainService.class);
        TaskProvider<JavaExec> descriptor = tasks.register("generateExtensionDescriptor", JavaExec.class, task -> {
            task.setDescription("Compile extension.json and the runtime descriptor from the blueprint.");
            task.dependsOn(compatibility);
            task.getMainClass().set(DESCRIPTOR_COMPILER);
            task.setClasspath(project.files(main.getOutput().getClassesDirs(), tooling,
                    project.getConfigurations().getByName(JavaPlugin.COMPILE_CLASSPATH_CONFIGURATION_NAME)));
            task.getJavaLauncher().set(toolchains.launcherFor(toolchain -> toolchain.getLanguageVersion().set(jdk)));
            task.getInputs().files(main.getAllSource());
            task.getInputs().property("target", theatron.getTarget());
            task.getInputs().property("blueprint", required(providers, spec.getBlueprint(), "extension { blueprint }"));
            Provider<String> providerDeclarations = spec.getPaper().getDependencies().map(TheatronExtensionPlugin::providersJson);
            task.getInputs().property("providers", providerDeclarations);
            task.getOutputs().dir(descriptorDirectory);
            Provider<String> blueprint = spec.getBlueprint();
            Provider<String> selectedTarget = theatron.getTarget();
            task.getArgumentProviders().add(() -> List.of(blueprint.get(), selectedTarget.get(),
                    descriptorDirectory.get().getAsFile().getAbsolutePath(), providerDeclarations.get()));
        });

        tasks.named(JavaPlugin.PROCESS_RESOURCES_TASK_NAME, ProcessResources.class, task -> {
            task.dependsOn(descriptor);
            task.from(descriptorDirectory);
        });
        Provider<String> packageName = spec.getArtifactName().zip(theatron.getTarget(), (name, selected) -> name + "-" + selected);
        TaskProvider<Jar> jar = tasks.named(JavaPlugin.JAR_TASK_NAME, Jar.class,
                task -> {
                    task.getArchiveFileName().set(packageName.map(name -> name + ".jar"));
                    task.setPreserveFileTimestamps(false);
                    task.setReproducibleFileOrder(true);
                });

        TaskProvider<WriteExtensionRelease> release = tasks.register("writeExtensionRelease", WriteExtensionRelease.class, task -> {
            task.setDescription("Write the release envelope for the packaged jar.");
            task.getArtifact().set(jar.flatMap(Jar::getArchiveFile));
            task.getManifest().set(descriptorDirectory.map(directory -> directory.file("extension.json")));
            task.getTarget().set(theatron.getTarget());
            task.getNamespace().set(required(providers, theatron.getNamespace(), "namespace"));
            task.getCommitSha().set(providers.environmentVariable("CI_COMMIT_SHA"));
            task.getSourceDirectory().set(layout.getProjectDirectory());
            task.getOutput().set(layout.getBuildDirectory().file(packageName.map(name -> "libs/" + name + ".release.json")));
        });
        TaskProvider<WriteExtensionCatalogEntry> catalog = tasks.register("writeExtensionCatalogEntry", WriteExtensionCatalogEntry.class, task -> {
            task.setDescription("Write the catalog entry with the catalog title and description.");
            task.getCatalogTitle().set(required(providers, spec.getName(), "extension { name }"));
            task.getCatalogDescription().set(required(providers, spec.getDescription(), "extension { description }"));
            task.getOutput().set(layout.getBuildDirectory().file(packageName.map(name -> "libs/" + name + ".catalog.json")));
        });
        tasks.named("build", task -> task.dependsOn(release, catalog));
    }

    /** The {@code providers} manifest field as JSON, in declaration order. */
    static String providersJson(List<ProviderDependency> dependencies) {
        List<Map<String, String>> providers = new ArrayList<>();
        for (ProviderDependency dependency : dependencies) {
            Map<String, String> provider = new TreeMap<>();
            provider.put("plugin", dependency.plugin());
            if (dependency.versions() != null) provider.put("versions", dependency.versions());
            providers.add(provider);
        }
        return JsonOutput.toJson(providers);
    }

    private static Provider<String> required(ProviderFactory providers, Provider<String> value, String name) {
        return value.orElse(providers.provider(() -> {
            throw new GradleException("theatron { " + name + " } is required");
        }));
    }
}
