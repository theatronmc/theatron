package com.apeyron.theatron.plugin.link;

/**
 * The two numbers the link reports about this server.
 *
 * <p>An interface rather than the concrete {@link ServerSnapshot} so that {@link LinkClient}
 * — which is pure networking — has no compile-time path to the Bukkit API at all. That is
 * not decoration: it is what makes it impossible to "just read
 * {@code Bukkit.getOnlinePlayers()} here" from the network thread when someone is in a
 * hurry, which is precisely the ADR-0012 violation that would be invisible in review and
 * expensive at runtime.
 *
 * <p>It also lets the client be exercised against a real engine without a Minecraft server
 * in the way — see {@code LinkProbe} in the test sources.
 */
public interface ServerMetrics {

    int onlinePlayers();

    /** Rolling 1-minute TPS, or {@code 0} when the server has not produced a reading yet. */
    double tps();

    long heapUsedMb();

    long heapMaxMb();
}
