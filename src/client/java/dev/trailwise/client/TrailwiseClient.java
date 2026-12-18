package dev.trailwise.client;

import com.mojang.blaze3d.platform.InputConstants;
import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.fabricmc.fabric.api.client.keymapping.v1.KeyMappingHelper;
import net.fabricmc.fabric.api.client.rendering.v1.hud.HudElementRegistry;
import net.fabricmc.fabric.api.client.rendering.v1.hud.VanillaHudElements;
import net.minecraft.client.KeyMapping;
import net.minecraft.resources.Identifier;

public final class TrailwiseClient implements ClientModInitializer {
	private static final String MOD_ID = "trailwise";
	private static boolean hudEnabled = true;
	private static GuidePage currentGuide = GuidePage.SURVIVAL;
	private static KeyMapping toggleHudKey;
	private static KeyMapping nextGuideKey;

	@Override
	public void onInitializeClient() {
		KeyMapping.Category category = KeyMapping.Category.register(
				Identifier.fromNamespaceAndPath(MOD_ID, "controls")
		);

		toggleHudKey = KeyMappingHelper.registerKeyMapping(new KeyMapping(
				"key.trailwise.toggle_hud",
				InputConstants.Type.KEYBOARD,
				InputConstants.KEY_F8,
				category
		));
		nextGuideKey = KeyMappingHelper.registerKeyMapping(new KeyMapping(
				"key.trailwise.next_guide",
				InputConstants.Type.KEYBOARD,
				InputConstants.KEY_F9,
				category
		));

		ClientTickEvents.END_CLIENT_TICK.register(client -> {
			while (toggleHudKey.consumeClick()) {
				hudEnabled = !hudEnabled;
			}

			while (nextGuideKey.consumeClick()) {
				currentGuide = currentGuide.next();
			}
		});

		// This is a normal screen-space HUD layer: it never reads or renders hidden entities or blocks.
		HudElementRegistry.attachElementAfter(
				VanillaHudElements.MISC_OVERLAYS,
				Identifier.fromNamespaceAndPath(MOD_ID, "survival_hud"),
				TrailwiseHud::render
		);
	}

	static boolean isHudEnabled() {
		return hudEnabled;
	}

	static GuidePage currentGuide() {
		return currentGuide;
	}
}
