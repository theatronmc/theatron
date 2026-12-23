# Theatron authoring

The language of Flows: how pages are born, where a chain of nodes starts, and which nodes can run
there.

## Pages

**Page origin**:
How a Flow Page was born: from an NPC, from a Quest, or free. It decides the page's generated
name and nothing else; it never limits what the page can hold.
_Avoid_: page type, page kind

**NPC page**:
A page born from an NPC. Its name follows the NPC's name until someone renames the page.

**Quest page**:
A page born from a Quest. Its name follows the Quest's title until someone renames the page.

**Free page**:
A page born empty. It has no generated name.

## Quests

**Quest**:
A goal a player takes on, active while its activation condition holds and done when its
completion condition holds. It can sit on any page.

**EZ Quest**:
A Quest authored in the Quests section instead of on a Flow Page; converting it to Flow gives it
a Quest page.
_Avoid_: guided quest, simple quest

## Chains

**Root**:
The node a chain starts from: an NPC, region, point or spawn trigger, a global event, or a Quest's
completion.
_Avoid_: entry, start node

**Vocabulary**:
The set of nodes that can run under one kind of Root.
_Avoid_: scope

**Compatible connection**:
An edge after which every node downstream can run under every Root upstream.
