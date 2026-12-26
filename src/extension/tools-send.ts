/** send_wa_message, send_reaction and send_wa_media tools. */
import type { ExtensionDeps } from "./deps.js";
import { Type } from "@sinclair/typebox";
import { t } from "../i18n.js";
import { SessionManager } from "../services/session.manager.js";
import { ReactionSender } from "../services/reaction.sender.js";

export function registerSendTools(deps: ExtensionDeps) {
	const {
	pi,
	sessionManager,
	whatsappService,
	recentsService,
	logger,
	isReplyEnabledConversation,
	toRecentSenderNumber,
	} = deps;
	// Register send_wa_message tool (LLM-callable)
	pi.registerTool({
		name: "send_wa_message",
		label: "Send WhatsApp Message",
		description:
			"Send a WhatsApp message to a contact or group. The 'jid' parameter is the WhatsApp JID (e.g. 5511999998888@s.whatsapp.net for contacts, or 120363012345@g.us for groups). If omitted, replies to the last conversation.",
		promptSnippet:
			"send_wa_message(jid, message) - Send a WhatsApp message. jid is required (e.g. 5511999998888@s.whatsapp.net or 120363012345@g.us). IMPORTANT: After calling this tool, do NOT generate any follow-up text or confirmation — the message is already delivered to WhatsApp. Your entire response to the user should be sent ONLY through this tool, not repeated in chat.",
		parameters: Type.Object({
			jid: Type.Optional(
				Type.String({ description: "WhatsApp JID of the recipient" }),
			),
			recipient_jid: Type.Optional(
				Type.String({ description: "Alternative name for jid" }),
			),
			message: Type.String({
				minLength: 1,
				description: "Plain-text message content to send",
			}),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, _ctx) {
			// Resolve JID: jid > recipient_jid > lastRemoteJid > operatorJid (QR-scanned number)
			const resolvedJid =
				params.jid ||
				params.recipient_jid ||
				whatsappService.getLastRemoteJid() ||
				whatsappService.getOperatorJid();
			if (!resolvedJid) {
				logger.log(
					`[send_wa_message] DEBUG: params.jid=${params.jid}, params.recipient_jid=${params.recipient_jid}`,
				);
				logger.log(
					`[send_wa_message] DEBUG: lastRemoteJid=${whatsappService.getLastRemoteJid()}, operatorJid=${whatsappService.getOperatorJid()}`,
				);
				logger.log(`[send_wa_message] DEBUG: resolvedJid=${resolvedJid}`);
				return {
					isError: true,
					details: undefined,
					content: [
						{
							type: "text" as const,
							text: JSON.stringify({
								success: false,
								error: "No JID provided and no active conversation to reply to",
								attempts: 0,
							}),
						},
					],
				};
			}

			logger.log(
				`[send_wa_message] DEBUG: status=${whatsappService.getStatus()}`,
			);
			if (whatsappService.getStatus() !== "connected") {
				return {
					isError: true,
					details: undefined,
					content: [
						{
							type: "text" as const,
							text: JSON.stringify({
								success: false,
								error: t("tool.error.notConnected"),
								attempts: 0,
							}),
						},
					],
				};
			}
			// Update list filter: if updateList is non-empty, only allow sends to listed JIDs
			const operatorJid = whatsappService.getOperatorJid();
			const resolvedOperatorJid =
				operatorJid ?
					whatsappService.resolveOutboundRecipientJid(operatorJid)
				:	null;
			const isToOperator = operatorJid && resolvedJid === resolvedOperatorJid;

			logger.log(
				`[send_wa_message] DEBUG: operatorJid=${operatorJid}, resolvedOperatorJid=${resolvedOperatorJid}, isToOperator=${isToOperator}`,
			);

			const updateList = sessionManager.getUpdateList();
			const isAllowed = await isReplyEnabledConversation(resolvedJid);
			logger.log(
				`[send_wa_message] DEBUG: updateList=[${updateList.join(",")}], isAllowed=${isAllowed}`,
			);

			if (!isToOperator) {
				if (!isAllowed && (SessionManager.isGroupJid(resolvedJid) || updateList.length > 0)) {
					logger.log(
						`[send_wa_message] BLOCKED: ${resolvedJid} not in updateList and not operator`,
					);
					return {
						isError: true,
						details: undefined,
						content: [
							{
								type: "text" as const,
								text: JSON.stringify({
									success: false,
									error: `Recipient ${resolvedJid} is not reply-enabled. Only Reply-enabled Contacts or Groups can receive messages.`,
									attempts: 0,
								}),
							},
						],
					};
				}
			}

			const message = params.message ?? "";
			const formattedMessage = message
				.split("\n")
				.map((line: string) => `    ${line}`)
				.join("\n");

			logger.log(
				[
					t("log.outgoing.title"),
					t("log.outgoing.to", { jid: resolvedJid }),
					t("log.outgoing.message"),
					formattedMessage,
				].join("\n"),
			);

			const outboundJid =
				whatsappService.resolveOutboundRecipientJid(resolvedJid);
			// Fire-and-forget: return immediately, send in background
			deps.setToolSentToJid(outboundJid);
			recentsService
				.recordMessage({
					messageId: `pending-${Date.now()}`,
					senderNumber: toRecentSenderNumber(outboundJid),
					text: message,
					direction: "outgoing",
					timestamp: Date.now(),
				})
				.catch(() => {});

			whatsappService
				.sendMessage(outboundJid, message)
				.then((result) => {
					if (result.success) {
						logger.log(
							`[send_wa_message] SENT to ${outboundJid}, messageId=${result.messageId}`,
						);
					} else {
						logger.log(
							`[send_wa_message] FAILED to ${outboundJid}: ${result.error}`,
						);
					}
				})
				.catch((err) => {
					logger.log(`[send_wa_message] ERROR sending to ${outboundJid}:`, err);
				});

			logger.log(
				`[send_wa_message] QUEUED (fire-and-forget) to ${outboundJid}`,
			);

			return {
				isError: false,
				details: undefined,
				content: [
					{
						type: "text" as const,
						text: JSON.stringify({
							success: true,
							pending: true,
							messageId: `pending-${Date.now()}`,
						}),
					},
				],
			};
		},
	});

	// Register send_reaction tool (LLM-callable)
	pi.registerTool({
		name: "send_reaction",
		label: t("tool.sendReaction.label"),
		description: t("tool.sendReaction.description"),
		promptSnippet:
			"send_reaction(jid, messageId, emoji) - React to a WhatsApp message with an emoji. The 'jid' is the chat JID (e.g. 5511999998888@s.whatsapp.net), 'messageId' is the ID of the message to react to, and 'emoji' is the emoji to react with (e.g., 👍, ❤️, 😂).",
		parameters: Type.Object({
			jid: Type.String({
				description:
					"WhatsApp JID of the chat (e.g. 5511999998888@s.whatsapp.net or 120363012345@g.us)",
			}),
			messageId: Type.String({ description: "ID of the message to react to" }),
			emoji: Type.String({
				description:
					"Emoji to react with (e.g., 👍, ❤️, 😂). Use empty string to remove reaction.",
			}),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, _ctx) {
			// Get socket from WhatsApp service
			const socket = whatsappService.getSocket();
			if (!socket) {
				return {
					isError: true,
					details: undefined,
					content: [
						{
							type: "text" as const,
							text: JSON.stringify({
								success: false,
								error: t("service.whatsapp.notConnected"),
							}),
						},
					],
				};
			}

			// Create sender with the socket
			const sender = new ReactionSender(socket as any);
			const result = await sender.sendReaction({
				jid: params.jid ?? "",
				messageId: params.messageId ?? "",
				emoji: params.emoji ?? "",
			});

			return {
				isError: !result.success,
				details: undefined,
				content: [
					{
						type: "text" as const,
						text: JSON.stringify({
							success: result.success,
							messageId: result.messageId,
							error: result.error,
						}),
					},
				],
			};
		},
	});

	// Register send_wa_media tool (LLM-callable)
	pi.registerTool({
		name: "send_wa_media",
		label: "Send WhatsApp Media",
		description:
			"Send an image, video, or document to a WhatsApp contact or group. The media must be a local file path.",
		promptSnippet:
			"send_wa_media(jid, mediaPath, type, caption?) - Send media. type is 'image', 'video', or 'document'. mediaPath is the local file path.",
		parameters: Type.Object({
			jid: Type.String({
				description:
					"WhatsApp JID (e.g. 5511999998888@s.whatsapp.net or 120363012345@g.us)",
			}),
			mediaPath: Type.String({
				description: "Local file path to the media",
			}),
			type: Type.Union(
				[
					Type.Literal("image"),
					Type.Literal("video"),
					Type.Literal("document"),
				],
				{
					description: "Media type",
				},
			),
			caption: Type.Optional(
				Type.String({ description: "Optional caption for the media" }),
			),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, _ctx) {
			// The media path never resolved the recipient on its own (the text
			// path does, inside WhatsAppService.sendMessage), so a bare number
			// went straight to Baileys and a contact with a sendNumber alias
			// was ignored. Resolve here, once, for both the send and the
			// recents entry, exactly like send_wa_message does.
			const outboundJid = whatsappService.resolveOutboundRecipientJid(
				params.jid,
			);
			const result = await whatsappService.sendMediaMessage(
				outboundJid,
				params.mediaPath,
				params.type,
				params.caption,
			);

			// Media sends were the only outgoing messages missing from the
			// recents store: they showed up in the log but never in the
			// conversation list, so the daily summary could not report them.
			// The label keeps the entry non-empty (recordMessage drops empty
			// texts) and the caption adds the context.
			if (result.success) {
				const label = t(
					params.type === "video"
						? "outgoing.media.video"
						: params.type === "document"
							? "outgoing.media.document"
							: "outgoing.media.image",
				);
				const caption = params.caption?.trim();
				await recentsService
					.recordMessage({
						messageId: result.messageId ?? `pending-${Date.now()}`,
						senderNumber: toRecentSenderNumber(outboundJid),
						text: caption ? `${label} ${caption}` : label,
						direction: "outgoing",
						timestamp: Date.now(),
					})
					.catch(() => {});
			}

			return {
				isError: !result.success,
				details: undefined,
				content: [
					{
						type: "text" as const,
						text: JSON.stringify({
							success: result.success,
							messageId: result.messageId,
							error: result.error,
						}),
					},
				],
			};
		},
	});

	// Register add_wa_group_participant tool (LLM-callable)
}
