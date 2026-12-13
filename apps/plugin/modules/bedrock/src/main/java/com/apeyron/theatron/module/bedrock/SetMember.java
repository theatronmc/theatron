package com.apeyron.theatron.module.bedrock;

/**
 * The Bedrock Provider Set's projects ({@code BEDROCK_UPSTREAM_PROJECTS}) and the Paper plugin
 * names their jars declare, which are also the names the plan pins them under.
 */
enum SetMember {
    GEYSER("geyser", "Geyser-Spigot"),
    FLOODGATE("floodgate", "floodgate"),
    VIAVERSION("viaversion", "ViaVersion"),
    VIABACKWARDS("viabackwards", "ViaBackwards");

    final String project;
    final String pluginName;

    SetMember(String project, String pluginName) {
        this.project = project;
        this.pluginName = pluginName;
    }
}
