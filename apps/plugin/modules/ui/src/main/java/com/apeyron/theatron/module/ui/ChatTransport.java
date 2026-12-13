package com.apeyron.theatron.module.ui;

import net.kyori.adventure.text.Component;
import org.bukkit.entity.Player;

interface ChatTransport {
    void begin(Player player);
    void display(Player player, Component dialogue);
    void finish(Player player);
    void forget(Player player);
}
