/** Group participant management tools. */
import type { ExtensionDeps } from "./deps.js";
import { Type } from "@sinclair/typebox";

export function registerGroupTools(deps: ExtensionDeps) {
	const {
	pi,
	whatsappService,
	} = deps;
	pi.registerTool({
		name: "add_wa_group_participant",
		label: "Add Group Participant",
		description: "Add one or more participants to a WhatsApp group.",
		promptSnippet:
			"add_wa_group_participant(groupJid, participantJids) - Add participants to a group. participantJids is an array of phone numbers or JIDs.",
		parameters: Type.Object({
			groupJid: Type.String({
				description: "Group JID (e.g. 120363012345@g.us)",
			}),
			participantJids: Type.Array(
				Type.String({ description: "Phone number or JID of participant" }),
				{ description: "List of participants to add" },
			),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, _ctx) {
			const result = await whatsappService.addGroupParticipants(
				params.groupJid,
				params.participantJids,
			);

			return {
				isError: !result.success,
				details: undefined,
				content: [
					{
						type: "text" as const,
						text: JSON.stringify(result),
					},
				],
			};
		},
	});

	// Register remove_wa_group_participant tool (LLM-callable)
	pi.registerTool({
		name: "remove_wa_group_participant",
		label: "Remove Group Participant",
		description: "Remove one or more participants from a WhatsApp group.",
		promptSnippet:
			"remove_wa_group_participant(groupJid, participantJids) - Remove participants from a group.",
		parameters: Type.Object({
			groupJid: Type.String({
				description: "Group JID (e.g. 120363012345@g.us)",
			}),
			participantJids: Type.Array(
				Type.String({ description: "Phone number or JID of participant" }),
				{ description: "List of participants to remove" },
			),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, _ctx) {
			const result = await whatsappService.removeGroupParticipants(
				params.groupJid,
				params.participantJids,
			);

			return {
				isError: !result.success,
				details: undefined,
				content: [
					{
						type: "text" as const,
						text: JSON.stringify(result),
					},
				],
			};
		},
	});

	// Register get_wa_photo tool (LLM-callable, read-only)
}
