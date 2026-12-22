import type {
  PermissionCatalogItemView,
  PermissionNodePresentation,
  PermissionPresentationKind,
  PermissionPresentationRisk,
} from "@apeyron-engineering/shared-types";

const command = (
  node: `minecraft.command.${string}` | `bukkit.command.${string}`,
  label: string,
  summary: string,
  category: string,
  risk: PermissionPresentationRisk,
  aliases: string[] = [],
  literalAliases?: string[],
): PermissionNodePresentation => {
  const literal = node.slice(node.lastIndexOf(".") + 1);
  return {
    node,
    label,
    summary,
    category,
    kind: "command",
    risk,
    searchTerms: [...(literalAliases ?? [literal, `/${literal}`]), ...aliases],
  };
};

const entry = (
  node: string,
  label: string,
  summary: string,
  category: string,
  kind: PermissionPresentationKind,
  risk: PermissionPresentationRisk,
  searchTerms: string[] = [],
): PermissionNodePresentation => ({
  node,
  label,
  summary,
  category,
  kind,
  risk,
  searchTerms,
});

const presentations: readonly PermissionNodePresentation[] = [
  // Player, chat, and presentation
  command(
    "minecraft.command.help",
    "Command help",
    "Opens the vanilla command help.",
    "Players and chat",
    "standard",
    [],
    ["minecraft:help", "/minecraft:help"],
  ),
  command(
    "minecraft.command.list",
    "Online players",
    "Shows the players who are online.",
    "Players and chat",
    "standard",
  ),
  command("minecraft.command.me", "Chat action", "Sends a narrative action to chat.", "Players and chat", "standard"),
  command(
    "minecraft.command.msg",
    "Private message",
    "Sends private messages to a player.",
    "Players and chat",
    "standard",
    ["tell", "/tell", "w", "/w"],
  ),
  command(
    "minecraft.command.teammsg",
    "Team message",
    "Sends a message to your own team.",
    "Players and chat",
    "standard",
    ["tm", "/tm"],
  ),
  command(
    "minecraft.command.trigger",
    "Trigger objective",
    "Activates a trigger-type scoreboard objective.",
    "Players and chat",
    "standard",
  ),
  command(
    "minecraft.command.say",
    "Server announcement",
    "Posts a message in the voice of the server or console.",
    "Players and chat",
    "staff",
  ),
  command(
    "minecraft.command.tellraw",
    "Advanced message",
    "Shows formatted JSON messages to selected players.",
    "Players and chat",
    "advanced",
  ),
  command(
    "minecraft.command.title",
    "On-screen titles",
    "Manages on-screen titles and subtitles.",
    "Players and chat",
    "advanced",
  ),
  command("minecraft.command.bossbar", "Boss bar", "Creates and edits boss bars.", "Players and chat", "advanced"),
  command(
    "minecraft.command.particle",
    "Particle effects",
    "Spawns particles in the world.",
    "Players and chat",
    "advanced",
  ),
  command(
    "minecraft.command.playsound",
    "Play sound",
    "Plays a sound for selected players.",
    "Players and chat",
    "advanced",
  ),
  command(
    "minecraft.command.stopsound",
    "Stop sound",
    "Stops sounds for selected players.",
    "Players and chat",
    "advanced",
  ),

  // Moderation and access
  command(
    "minecraft.command.kick",
    "Kick players",
    "Disconnects a player from the server.",
    "Moderation and access",
    "staff",
  ),
  command("minecraft.command.ban", "Ban players", "Adds players to the ban list.", "Moderation and access", "staff"),
  command(
    "minecraft.command.pardon",
    "Pardon player",
    "Removes players from the ban list.",
    "Moderation and access",
    "staff",
  ),
  command("minecraft.command.banlist", "View ban list", "Shows the ban lists.", "Moderation and access", "staff"),
  command(
    "minecraft.command.ban-ip",
    "Ban IP address",
    "Adds an IP address to the ban list.",
    "Moderation and access",
    "critical",
  ),
  command(
    "minecraft.command.pardon-ip",
    "Pardon IP",
    "Removes an IP address from the ban list.",
    "Moderation and access",
    "critical",
  ),
  command(
    "minecraft.command.whitelist",
    "Manage whitelist",
    "Views and edits the server whitelist.",
    "Moderation and access",
    "critical",
  ),
  command(
    "minecraft.command.teleport",
    "Teleport players",
    "Teleports yourself, other players, or entities.",
    "Moderation and access",
    "staff",
    ["tp", "/tp"],
  ),
  command(
    "minecraft.command.spectate",
    "Manage spectator",
    "Makes a player in spectator mode watch an entity.",
    "Moderation and access",
    "staff",
  ),
  command(
    "minecraft.command.setidletimeout",
    "Idle timeout",
    "Sets how long before idle players are kicked.",
    "Moderation and access",
    "critical",
  ),
  command(
    "minecraft.command.transfer",
    "Transfer players",
    "Transfers a player to another server.",
    "Moderation and access",
    "critical",
  ),

  // Player state and inventory
  command(
    "minecraft.command.gamemode",
    "Change game mode",
    "Changes your own or another player's game mode.",
    "Player state and inventory",
    "staff",
  ),
  command(
    "minecraft.command.clear",
    "Clear inventory",
    "Removes items from your own or another player's inventory.",
    "Player state and inventory",
    "staff",
  ),
  command(
    "minecraft.command.give",
    "Give items",
    "Gives arbitrary items to players.",
    "Player state and inventory",
    "staff",
  ),
  command(
    "minecraft.command.item",
    "Edit inventories",
    "Replaces items in inventory or block slots.",
    "Player state and inventory",
    "staff",
  ),
  command(
    "minecraft.command.effect",
    "Manage effects",
    "Adds or removes effects on players and entities.",
    "Player state and inventory",
    "staff",
  ),
  command(
    "minecraft.command.experience",
    "Manage experience",
    "Adds, sets, or reads your own or another player's experience.",
    "Player state and inventory",
    "staff",
    ["xp", "/xp"],
  ),
  command(
    "minecraft.command.enchant",
    "Enchant items",
    "Applies an enchantment to the item a player is holding.",
    "Player state and inventory",
    "staff",
  ),
  command(
    "minecraft.command.recipe",
    "Manage recipes",
    "Grants or revokes recipes for players.",
    "Player state and inventory",
    "staff",
  ),
  command(
    "minecraft.command.advancement",
    "Manage advancements",
    "Grants, revokes, or checks player advancements.",
    "Player state and inventory",
    "staff",
  ),
  command(
    "minecraft.command.attribute",
    "Manage attributes",
    "Reads or edits an entity's attributes.",
    "Player state and inventory",
    "advanced",
  ),
  command(
    "minecraft.command.damage",
    "Deal damage",
    "Deals damage to players or entities.",
    "Player state and inventory",
    "advanced",
  ),
  command(
    "minecraft.command.kill",
    "Kill entities",
    "Kills the target or whoever runs the command.",
    "Player state and inventory",
    "advanced",
  ),
  command(
    "minecraft.command.ride",
    "Manage riding",
    "Mounts or dismounts entities as passengers.",
    "Player state and inventory",
    "advanced",
  ),
  command(
    "minecraft.command.rotate",
    "Rotate entities",
    "Changes an entity's rotation.",
    "Player state and inventory",
    "advanced",
  ),

  // World and gameplay
  command(
    "minecraft.command.defaultgamemode",
    "Default game mode",
    "Changes the server's default game mode.",
    "World and gameplay",
    "advanced",
  ),
  command("minecraft.command.difficulty", "World difficulty", "Sets the difficulty.", "World and gameplay", "advanced"),
  command("minecraft.command.time", "World time", "Reads or changes the world time.", "World and gameplay", "advanced"),
  command("minecraft.command.weather", "World weather", "Sets the weather.", "World and gameplay", "advanced"),
  command("minecraft.command.gamerule", "Game rules", "Reads or changes game rules.", "World and gameplay", "advanced"),
  command("minecraft.command.seed", "View seed", "Shows the world seed.", "World and gameplay", "advanced"),
  command(
    "minecraft.command.locate",
    "Locate structures",
    "Locates structures, biomes, or points of interest.",
    "World and gameplay",
    "advanced",
  ),
  command(
    "minecraft.command.setworldspawn",
    "Set world spawn",
    "Changes the world's global spawn.",
    "World and gameplay",
    "advanced",
  ),
  command(
    "minecraft.command.spawnpoint",
    "Set spawn point",
    "Changes a player's respawn point.",
    "World and gameplay",
    "advanced",
  ),
  command(
    "minecraft.command.worldborder",
    "World border",
    "Views and edits the world border.",
    "World and gameplay",
    "advanced",
  ),
  command(
    "minecraft.command.forceload",
    "Force-load chunks",
    "Keeps selected chunks loaded or releases them.",
    "World and gameplay",
    "critical",
  ),
  command(
    "minecraft.command.tick",
    "Tick speed",
    "Controls tick rate, freezing, and tick stepping.",
    "World and gameplay",
    "critical",
  ),

  // Building, entities, and data
  command(
    "minecraft.command.setblock",
    "Set block",
    "Replaces a block at a position.",
    "Building, entities, and data",
    "advanced",
  ),
  command(
    "minecraft.command.fill",
    "Fill area",
    "Fills an area with blocks.",
    "Building, entities, and data",
    "advanced",
  ),
  command(
    "minecraft.command.fillbiome",
    "Change biome",
    "Replaces the biome in an area.",
    "Building, entities, and data",
    "advanced",
  ),
  command(
    "minecraft.command.clone",
    "Clone blocks",
    "Copies blocks from one area to another.",
    "Building, entities, and data",
    "advanced",
  ),
  command(
    "minecraft.command.place",
    "Place structure",
    "Places features, structures, jigsaws, or templates.",
    "Building, entities, and data",
    "advanced",
  ),
  command(
    "minecraft.command.summon",
    "Summon entity",
    "Creates an entity in the world.",
    "Building, entities, and data",
    "advanced",
  ),
  command(
    "minecraft.command.spreadplayers",
    "Spread players",
    "Teleports entities to randomly spread positions.",
    "Building, entities, and data",
    "advanced",
  ),
  command(
    "minecraft.command.loot",
    "Generate loot",
    "Inserts or drops items produced by a loot table.",
    "Building, entities, and data",
    "advanced",
  ),
  command(
    "minecraft.command.data",
    "Manage NBT data",
    "Reads and edits NBT data of blocks, entities, and storage.",
    "Building, entities, and data",
    "critical",
  ),
  command(
    "minecraft.command.tag",
    "Manage entity tags",
    "Adds and removes scoreboard tags on entities.",
    "Building, entities, and data",
    "advanced",
  ),
  command(
    "minecraft.command.team",
    "Manage teams",
    "Creates and edits scoreboard teams.",
    "Building, entities, and data",
    "advanced",
  ),
  command(
    "minecraft.command.scoreboard",
    "Manage scoreboard",
    "Manages objectives and scores.",
    "Building, entities, and data",
    "advanced",
  ),
  command(
    "minecraft.command.random",
    "Generate random number",
    "Generates random values and deterministic sequences.",
    "Building, entities, and data",
    "advanced",
  ),

  // Automation and server operations
  command(
    "minecraft.command.execute",
    "Run advanced commands",
    "Composes and runs other commands with a modified context.",
    "Automation and server",
    "critical",
  ),
  command(
    "minecraft.command.function",
    "Run function",
    "Runs a datapack function.",
    "Automation and server",
    "critical",
  ),
  command(
    "minecraft.command.schedule",
    "Schedule function",
    "Schedules a function to run later.",
    "Automation and server",
    "critical",
  ),
  command(
    "minecraft.command.datapack",
    "Manage datapacks",
    "Enables, disables, and orders datapacks.",
    "Automation and server",
    "critical",
  ),
  command(
    "minecraft.command.reload",
    "Reload vanilla data",
    "Reloads datapacks, loot tables, advancements, and functions.",
    "Automation and server",
    "critical",
    [],
    ["minecraft:reload", "/minecraft:reload"],
  ),
  command(
    "minecraft.command.save-all",
    "Save worlds",
    "Forces the worlds to be saved to disk.",
    "Automation and server",
    "critical",
  ),
  command(
    "minecraft.command.save-off",
    "Disable saving",
    "Disables automatic saving.",
    "Automation and server",
    "critical",
  ),
  command(
    "minecraft.command.save-on",
    "Enable saving",
    "Re-enables automatic saving.",
    "Automation and server",
    "critical",
  ),
  command("minecraft.command.stop", "Stop server", "Stops the server.", "Automation and server", "critical"),
  command(
    "minecraft.command.op",
    "Grant operator",
    "Grants operator status to a player.",
    "Automation and server",
    "critical",
  ),
  command(
    "minecraft.command.deop",
    "Revoke operator",
    "Revokes a player's operator status.",
    "Automation and server",
    "critical",
  ),
  command(
    "minecraft.command.debug",
    "Debug session",
    "Starts or stops a vanilla debug session.",
    "Automation and server",
    "critical",
  ),
  command(
    "minecraft.command.jfr",
    "JFR profiling",
    "Manages Java Flight Recorder recording.",
    "Automation and server",
    "critical",
  ),
  command(
    "minecraft.command.perf",
    "Performance metrics",
    "Starts or stops vanilla metrics collection.",
    "Automation and server",
    "critical",
  ),
  command(
    "minecraft.command.return",
    "Return from function",
    "Stops a function and returns a value.",
    "Automation and server",
    "critical",
  ),
  entry(
    "minecraft.command.selector",
    "Use target selectors",
    "Enables selectors such as @a and @e.",
    "Automation and server",
    "capability",
    "critical",
  ),

  // Reviewed first-party parents and capabilities
  entry(
    "minecraft.command",
    "All vanilla commands",
    "Also includes current or future child permissions.",
    "Minecraft",
    "parent",
    "critical",
  ),
  entry(
    "minecraft.admin.command_feedback",
    "Admin command feedback",
    "Receives feedback from admin commands.",
    "Minecraft",
    "capability",
    "critical",
  ),
  entry(
    "minecraft.commandblock",
    "Use command blocks",
    "Allows using command blocks.",
    "Minecraft",
    "capability",
    "critical",
  ),
  entry(
    "minecraft.debugstick",
    "Use debug stick in Creative",
    "Allows the debug stick in Creative mode.",
    "Minecraft",
    "capability",
    "advanced",
  ),
  entry(
    "minecraft.debugstick.always",
    "Always use debug stick",
    "Allows the debug stick outside Creative mode.",
    "Minecraft",
    "capability",
    "critical",
  ),
  entry(
    "minecraft.nbt.copy",
    "Copy NBT data in Creative",
    "Allows copying NBT data in Creative.",
    "Minecraft",
    "capability",
    "critical",
  ),
  entry(
    "minecraft.nbt.place",
    "Place blocks with NBT",
    "Allows placing blocks with NBT data.",
    "Minecraft",
    "capability",
    "critical",
  ),
  command("bukkit.command.help", "Bukkit help", "Opens the Bukkit command help.", "Bukkit and Paper", "standard", [
    "?",
    "/?",
  ]),
  command(
    "bukkit.command.plugins",
    "Plugin list",
    "Shows the plugins installed on the server.",
    "Bukkit and Paper",
    "advanced",
    ["pl", "/pl"],
  ),
  command(
    "bukkit.command.version",
    "Server version",
    "Shows the server and plugin versions.",
    "Bukkit and Paper",
    "advanced",
    ["ver", "/ver", "about", "/about"],
  ),
  command(
    "bukkit.command.reload",
    "Reload server",
    "Reloads the server configuration.",
    "Bukkit and Paper",
    "critical",
    ["rl", "/rl"],
  ),
  entry(
    "bukkit.command.paper",
    "All Paper commands",
    "Also includes current or future child permissions.",
    "Bukkit and Paper",
    "parent",
    "critical",
  ),
  entry(
    "bukkit.broadcast.user",
    "Receive public broadcasts",
    "Receives the server's public broadcasts.",
    "Bukkit and Paper",
    "capability",
    "standard",
  ),
  entry(
    "bukkit.broadcast.admin",
    "Receive admin broadcasts",
    "Receives the server's admin broadcasts.",
    "Bukkit and Paper",
    "capability",
    "critical",
  ),
  entry(
    "bukkit.broadcast",
    "Receive all broadcasts",
    "Also includes current or future admin broadcasts.",
    "Bukkit and Paper",
    "parent",
    "critical",
  ),
  entry(
    "theatron.admin",
    "Administer Theatron",
    "Allows Theatron administrative operations.",
    "Theatron",
    "capability",
    "critical",
  ),
];

/** Locale-stable normalization for exact permission-node and alias identity. */
export function normalizePermissionNode(value: string): string {
  return value.trim().toLowerCase();
}

export function validatePermissionPresentationRegistry(candidates: readonly PermissionNodePresentation[]): void {
  const nodes = new Map<string, string>();
  const aliasOwners = new Map<string, string>();
  const kinds = new Set<PermissionPresentationKind>(["command", "capability", "parent"]);
  const risks = new Set<PermissionPresentationRisk>(["standard", "staff", "advanced", "critical"]);
  for (const candidate of candidates) {
    const node = normalizePermissionNode(candidate.node);
    if (!node) throw new Error("Blank permission presentation node");
    const previousNode = nodes.get(node);
    if (previousNode)
      throw new Error(`Duplicate permission presentation node "${node}": ${previousNode} and ${candidate.node}`);
    if (
      !candidate.label.trim() ||
      !candidate.summary.trim() ||
      !candidate.category.trim() ||
      !kinds.has(candidate.kind) ||
      !risks.has(candidate.risk)
    )
      throw new Error(`Incomplete permission presentation: ${candidate.node}`);
    for (const term of candidate.searchTerms) {
      const normalized = normalizePermissionNode(term);
      if (!normalized) throw new Error(`Blank permission presentation alias: ${candidate.node}`);
      const previousOwner = aliasOwners.get(normalized);
      if (previousOwner)
        throw new Error(
          `Duplicate permission presentation alias "${normalized}": ${previousOwner} and ${candidate.node}`,
        );
      aliasOwners.set(normalized, candidate.node);
    }
    nodes.set(node, candidate.node);
  }
}

validatePermissionPresentationRegistry(presentations);

const presentationByNode = new Map(
  presentations.map((presentation) => [normalizePermissionNode(presentation.node), presentation]),
);

function clonePresentation(presentation: PermissionNodePresentation): PermissionNodePresentation {
  return { ...presentation, searchTerms: [...presentation.searchTerms] };
}

/** Resolves only an exact, case-insensitive node; no dotted-prefix inference is allowed. */
export function permissionPresentationFor(node: string): PermissionNodePresentation | null {
  const presentation = presentationByNode.get(normalizePermissionNode(node));
  return presentation ? clonePresentation(presentation) : null;
}

/** Pure, cloned registry snapshot for integrity coverage; callers cannot mutate the registry. */
export function permissionPresentationRegistryIntegrity(): {
  entries: PermissionNodePresentation[];
} {
  return { entries: presentations.map(clonePresentation) };
}

/** Adds a cloned curated presentation without replacing any observed catalogue fields. */
export function presentPermissionCatalogItem(item: Record<string, unknown>): PermissionCatalogItemView {
  if (typeof item.node !== "string") throw new Error("Permission catalog item is missing its node");
  const presentation = permissionPresentationFor(item.node);
  const view = {
    ...item,
    node: item.node,
    provenance: typeof item.provenance === "string" ? item.provenance : "provider-known",
  } as PermissionCatalogItemView;
  return presentation ? { ...view, presentation } : view;
}
