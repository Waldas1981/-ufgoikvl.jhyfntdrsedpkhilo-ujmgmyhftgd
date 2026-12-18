package dev.trailwise.client;

import java.util.List;

/** Manual, offline checklists. They never issue gameplay input or alter the world. */
enum GuidePage {
	SURVIVAL("SURVIVAL", List.of(
			"Set spawn and note your home coordinates.",
			"Keep food, blocks, torches, and a shield.",
			"Repair gear before leaving safe storage."
	)),
	PVP("PVP - FAIR PLAY", List.of(
			"Check your server rules and mod policy.",
			"Practice spacing, strafing, and hotbar swaps.",
			"Manage food, shield, and armor durability."
	)),
	FARMING("FARMING", List.of(
			"Hydrate farmland and keep crops lit.",
			"Protect crops from trampling and mobs.",
			"Plan storage before scaling output."
	)),
	BUILDING("BUILDING", List.of(
			"Mark the footprint before placing walls.",
			"Test a small block palette first.",
			"Stage materials and scaffolding nearby."
	)),
	GATHERING("GATHERING", List.of(
			"Bring the matching tool, food, and torches.",
			"Mark a safe return route and coordinates.",
			"Use ore charts for your exact game version."
	)),
	BOSS_PREP("BOSS PREP", List.of(
			"Repair armor; bring food and a shield.",
			"Set spawn and store valuables before leaving.",
			"Pack a retreat route and useful potions.",
			"Learn the target boss's attack cues."
	));

	private static final GuidePage[] PAGES = values();

	private final String title;
	private final List<String> lines;

	GuidePage(String title, List<String> lines) {
		this.title = title;
		this.lines = lines;
	}

	String title() {
		return title;
	}

	List<String> lines() {
		return lines;
	}

	GuidePage next() {
		return PAGES[(ordinal() + 1) % PAGES.length];
	}
}
