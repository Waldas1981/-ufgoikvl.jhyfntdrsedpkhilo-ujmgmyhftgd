package dev.trailwise.client;

import net.minecraft.world.entity.player.Player;

/** Small deterministic tips based only on the local player's own health and hunger. */
final class SurvivalAdvisor {
	private SurvivalAdvisor() {
	}

	static String getTip(Player player) {
		int food = player.getFoodData().getFoodLevel();
		float health = player.getHealth();
		float maxHealth = player.getMaxHealth();

		if (maxHealth > 0.0F && health <= Math.min(8.0F, maxHealth * 0.4F)) {
			return "Low health: disengage and heal first.";
		}
		if (food <= 6) {
			return "Low food: replenish before taking risks.";
		}
		if (health < maxHealth && food >= 18) {
			return "Find safety and let natural healing work.";
		}
		return "Use F9 for an offline checklist.";
	}
}
