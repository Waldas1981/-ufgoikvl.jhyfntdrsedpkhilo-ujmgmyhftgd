# Trailwise — Minecraft 26.3 Fabric companion

Trailwise is a small, **visible, client-side** survival companion for Minecraft Java 26.3. It adds a compact HUD with the player's own coordinates and status, plus rotating offline checklists for survival, fair-play PvP, farming, building, gathering, and boss preparation.

## What it does

- Shows your own position, health, hunger, and armour on a screen-space HUD.
- Offers short, manually cycled checklists for common survival tasks.
- Gives a few deterministic suggestions based only on your own health and hunger.
- Lets you hide the HUD and rebind both controls in Minecraft's Controls menu.
- Works as a client utility; it does not require a server-side Trailwise install.

### Controls

- **F8** — toggle the HUD
- **F9** — cycle the checklist

Both keys can be changed under **Options → Controls → Trailwise**.

## Fair-play and privacy

Trailwise deliberately does **not** include ESP or X-ray, through-wall rendering, player tracking, aim assist, auto-attacking, movement or packet exploits, automated building/farming, anti-cheat bypasses, or a fake identity/disguise. It identifies itself as Trailwise in the mod list and on the HUD. Its "advisor" is a small local rules engine, not a generative AI or an autonomous player. It makes no external requests and collects no telemetry.

Use any client mod only where the server owner permits it. The PvP checklist is advice for manual play, not an automation feature.

## Install

1. Install Fabric Loader for Minecraft **26.3** and Java **25**.
2. Add the matching **Fabric API 0.169.0+26.3** jar to your `mods` folder.
3. Download `trailwise-0.1.0.jar` from the GitHub Releases page and put it in that same `mods` folder.
4. Start the Fabric 26.3 profile.

This is a client-only mod. No server installation is needed, but server rules still apply.

## Build from source

Requirements: JDK 25 and an internet connection for Gradle/Fabric dependencies.

```sh
./gradlew build
```

The remapped mod jar is written to `build/libs/trailwise-0.1.0.jar`.

## 26.3 compatibility research

The project follows the Minecraft 26.3 Fabric example project's version line (Minecraft 26.3, Loader 0.20.1, Fabric API 0.169.0+26.3, Java 25, and Loom 1.19-SNAPSHOT). The HUD and keybind hooks use Fabric's client HUD, key-mapping, and client-tick APIs. Re-check the version pins when moving to another Minecraft release.

References:

- [Fabric 26.3 example mod](https://github.com/FabricMC/fabric-example-mod/tree/26.3)
- [Fabric API source for 26.3](https://github.com/FabricMC/fabric/tree/26.3)
- [Fabric's Minecraft 26.3 update notes](https://fabricmc.net/2026/09/15/263.html)
