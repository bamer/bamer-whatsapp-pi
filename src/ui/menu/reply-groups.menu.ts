import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { t } from "../../i18n.js";
import { SessionManager, type Contact } from "../../services/session.manager.js";
import type { MenuEnv } from "./menu-context.js";
import { formatAllowedGroupOption, sortContactsAlphabetically } from "./shared.helpers.js";
import { showWrappingSelect } from "../wrapping-select.js";

export async function manageReplyGroups(ctx: ExtensionCommandContext, env: MenuEnv) {
	const list = sortContactsAlphabetically(env.sessionManager.getReplyGroups());
	ctx.ui.notify(t("menu.replyGroups.explanation"), "info");
	const addGroupLabel = t("menu.replyGroups.addGroup");
	const backLabel = t("menu.root.back");
	const choice = await showWrappingSelect(ctx.ui, t("menu.replyGroups.title"), [
		...list.map(formatAllowedGroupOption),
		addGroupLabel,
		backLabel,
	]);

	if (choice === addGroupLabel) {
		const groupJid = await ctx.ui.input(t("menu.replyGroups.enterGroup"));
		if (groupJid && SessionManager.isGroupJid(groupJid)) {
			if (env.sessionManager.isReplyEnabledGroup(groupJid)) {
				ctx.ui.notify(t("menu.replyGroups.alreadyAdded", { groupJid }), "info");
			} else {
				const known = env.sessionManager.getAllowedGroup(groupJid);
				await env.sessionManager.addReplyGroup(groupJid, known?.name);
				ctx.ui.notify(t("menu.replyGroups.added", { groupJid }), "info");
			}
		} else {
			ctx.ui.notify(t("menu.replyGroups.invalidGroup"), "error");
		}
		await manageReplyGroups(ctx, env);
		return;
	}

	if (choice === backLabel || !choice) {
		await env.openRootMenu(ctx);
		return;
	}

	const selected = list.find((group) => formatAllowedGroupOption(group) === choice);
	if (!selected) {
		await manageReplyGroups(ctx, env);
		return;
	}
	await manageReplyGroup(ctx, env, selected);
}

async function manageReplyGroup(ctx: ExtensionCommandContext, env: MenuEnv, group: Contact) {
	const displayName = formatAllowedGroupOption(group);
	const removeLabel = t("menu.replyGroups.removeGroup");
	const backLabel = t("menu.replyGroups.back");
	const choice = await showWrappingSelect(ctx.ui, t("menu.replyGroups.target.title", { displayName }), [
		removeLabel,
		backLabel,
	]);

	if (choice === removeLabel) {
		const confirmed = await ctx.ui.confirm(
			t("menu.replyGroups.removeConfirmTitle"),
			t("menu.replyGroups.removeConfirmMessage", { displayName }),
		);
		if (confirmed) {
			await env.sessionManager.removeReplyGroup(group.number);
			ctx.ui.notify(t("menu.replyGroups.removed", { displayName }), "info");
		}
	}
	await manageReplyGroups(ctx, env);
}
