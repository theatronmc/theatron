package com.apeyron.theatron.module.world;

import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonParser;

import java.io.File;
import java.io.IOException;
import java.io.Reader;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * Where a server's deployed POINTS used to live between restarts — a JSON file in the plugin's
 * data folder, holding each point in the runtime JSON shape.
 *
 * <p>The protected runtime path now uses the sealed active deployment as authority. A file that is
 * missing, empty or corrupt is treated as "no points" on this legacy path.
 */
public final class PointStore {

    private final File file;
    private final Logger logger;

    public PointStore(File file, Logger logger) {
        this.file = file;
        this.logger = logger;
    }

    /** Replace the file with the current set. A full rewrite: the set is the truth. */
    public void save(Collection<DeployedPoint> points) {
        JsonArray arr = new JsonArray();
        for (DeployedPoint p : points) arr.add(p.toJson());
        try {
            File parent = file.getParentFile();
            if (parent != null) parent.mkdirs();
            try (Writer w = Files.newBufferedWriter(file.toPath(), StandardCharsets.UTF_8)) {
                new Gson().toJson(arr, w);
            }
        } catch (IOException e) {
            logger.log(Level.WARNING,
                "[Theatron] Could not save deployed points to " + file.getName()
                    + "; they will not survive a restart until the next successful publish.", e);
        }
    }

    /** Load the points, or an empty list if the file is absent, empty or unreadable. */
    public List<DeployedPoint> load() {
        if (!file.exists()) return List.of();
        try (Reader r = Files.newBufferedReader(file.toPath(), StandardCharsets.UTF_8)) {
            JsonElement root = JsonParser.parseReader(r);
            if (root == null || !root.isJsonArray()) return List.of();
            List<DeployedPoint> out = new ArrayList<>();
            for (JsonElement el : root.getAsJsonArray()) {
                if (!el.isJsonObject()) continue;
                DeployedPoint p = DeployedPoint.fromJson(el.getAsJsonObject());
                if (p != null) out.add(p);
            }
            return out;
        } catch (Exception e) {
            logger.log(Level.WARNING,
                "[Theatron] Could not read deployed points from " + file.getName()
                    + "; starting with none. Re-publish from the dashboard to rebuild it.", e);
            return List.of();
        }
    }
}
