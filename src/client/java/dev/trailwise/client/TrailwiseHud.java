package dev.trailwise.client;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

import net.minecraft.client.DeltaTracker;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.world.entity.player.Player;

final class TrailwiseHud {
	private static final int LINE_HEIGHT = 11;
	private static final int MAX_PANEL_WIDTH = 304;

	private TrailwiseHud() {
	}

	static void render(GuiGraphicsExtractor graphics, DeltaTracker deltaTracker) {
		if (!TrailwiseClient.isHudEnabled()) {
			return;
		}

		Minecraft client = Minecraft.getInstance();
		Player player = client.player;
		if (player == null || client.level == null) {
			return;
		}

		List<String> lines = buildLines(player);
		int x = 8;
		int y = 8;
		int width = Math.min(MAX_PANEL_WIDTH, Math.max(1, graphics.guiWidth() - 16));
		int height = 8 + lines.size() * LINE_HEIGHT + 8;

		graphics.fill(x, y, x + width, y + height, 0xC8141D29);
		graphics.fill(x, y, x + 3, y + height, 0xFF55D6B0);

		for (int i = 0; i < lines.size(); i++) {
			int color = i == 0 ? 0xFF77E0C1 : (i == 5 ? 0xFFFFD36E : 0xFFF1F5F9);
			graphics.text(client.font, lines.get(i), x + 9, y + 6 + i * LINE_HEIGHT, color);
		}
	}

	private static List<String> buildLines(Player player) {
		List<String> lines = new ArrayList<>();
		lines.add("TRAILWISE | SURVIVAL COMPANION");
		lines.add("F8 HUD  |  F9 checklist  |  Rebind in Controls");
		lines.add(String.format(
				Locale.ROOT,
				"POS  %d  %d  %d",
				(int) Math.floor(player.getX()),
				(int) Math.floor(player.getY()),
				(int) Math.floor(player.getZ())
		));
		lines.add(String.format(
				Locale.ROOT,
				"VITALS  %.0f/%.0f HP  |  %d FOOD  |  %d ARMOR",
				player.getHealth(),
				player.getMaxHealth(),
				player.getFoodData().getFoodLevel(),
				player.getArmorValue()
		));
		lines.add(" ");

		GuidePage guide = TrailwiseClient.currentGuide();
		lines.add("GUIDE: " + guide.title());
		lines.addAll(guide.lines());
		lines.add("ADVICE: " + SurvivalAdvisor.getTip(player));
		return lines;
	}
}
