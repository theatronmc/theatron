import java.util.Properties

// Shared by the SDK projects and the extension plugin's own build.
val pluginRoot = buildscript.sourceFile!!.parentFile.parentFile
val sdkSource = "https://github.com/theatronmc/extension-sdk"
val sdkLicense = pluginRoot.resolve("gradle/extension-sdk-LICENSE")
val stagingRepository = pluginRoot.resolve(
    Properties().apply { pluginRoot.resolve("gradle.properties").reader().use(::load) }
        .getProperty("theatronStagingRepository"))

apply(plugin = "maven-publish")

tasks.withType<Jar>().configureEach {
    from(sdkLicense) {
        into("META-INF")
        rename { "LICENSE-theatron-extension-sdk" }
    }
}

configure<PublishingExtension> {
    publications.withType<MavenPublication>().configureEach {
        pom {
            url.set(sdkSource)
            licenses {
                license {
                    name.set("Apache License, Version 2.0")
                    url.set("https://www.apache.org/licenses/LICENSE-2.0")
                    distribution.set("repo")
                }
            }
            scm {
                url.set(sdkSource)
                connection.set("scm:git:$sdkSource.git")
            }
        }
    }
    repositories.maven {
        name = "staging"
        url = uri(stagingRepository)
    }
}
