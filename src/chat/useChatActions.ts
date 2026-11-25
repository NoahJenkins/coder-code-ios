import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { ActionSheetIOS, Alert } from "react-native";

import { updateChat } from "@/api/chats";
import { ApiError } from "@/api/client";
import type { Chat } from "@/api/typesGenerated";
import { createWorkspaceBuild, getWorkspace } from "@/api/workspaces";
import { useClient, useSession } from "@/auth/session";

import { archiveBlockedReason } from "./chatList";
import { chatsQueryKey } from "./useChats";

/** The web's maximum title length (runes). */
const MAX_TITLE = 200;

const message = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);

/**
 * The web's chat menu (ChatActionsMenuItems.tsx) as an iOS action sheet:
 * pin, rename, mark read or unread, archive, unarchive, and archive with
 * the workspace. Only the chat's owner gets it.
 */
export const useChatActions = (onArchived?: (chat: Chat) => void) => {
	const client = useClient();
	const queryClient = useQueryClient();
	const { state } = useSession();
	const userId = state.status === "signedIn" ? state.user?.id : undefined;

	const refresh = useCallback(
		(chatId: string) => {
			void queryClient.invalidateQueries({ queryKey: chatsQueryKey });
			void queryClient.invalidateQueries({ queryKey: ["chat", chatId] });
		},
		[queryClient],
	);

	const run = useCallback(
		async (chat: Chat, body: Parameters<typeof updateChat>[2], failure: string) => {
			try {
				await updateChat(client, chat.id, body);
				return true;
			} catch (err) {
				Alert.alert(failure, message(err, "Try again."));
				return false;
			} finally {
				refresh(chat.id);
			}
		},
		[client, refresh],
	);

	const archive = useCallback(
		async (chat: Chat) => {
			const blocked = archiveBlockedReason(chat);
			if (blocked) return Alert.alert("The chat cannot be archived now", blocked);
			if (await run(chat, { archived: true }, "The chat was not archived")) onArchived?.(chat);
		},
		[run, onArchived],
	);

	const archiveAndDelete = useCallback(
		async (chat: Chat) => {
			const blocked = archiveBlockedReason(chat);
			if (blocked) return Alert.alert("The chat cannot be archived now", blocked);
			if (!chat.workspace_id) return archive(chat);
			let name: string | undefined;
			try {
				name = (await getWorkspace(client, chat.workspace_id)).name;
			} catch (err) {
				if (!(err instanceof ApiError && err.status === 404)) {
					return Alert.alert("The workspace did not load", message(err, "Try again."));
				}
			}
			// The workspace is gone already: archive only.
			if (!name) return archive(chat);
			Alert.prompt(
				"Archive the chat and delete its workspace?",
				`This deletes "${name}" and all its resources. Type the workspace name to confirm.`,
				[
					{ text: "Cancel", style: "cancel" },
					{
						text: "Archive and delete",
						style: "destructive",
						onPress: (typed?: string) => {
							if (typed?.trim() !== name) return Alert.alert("Not archived", "The name did not match.");
							void (async () => {
								if (!(await run(chat, { archived: true }, "The chat was not archived"))) return;
								onArchived?.(chat);
								try {
									await createWorkspaceBuild(client, chat.workspace_id!, { transition: "delete" });
								} catch (err) {
									if (!(err instanceof ApiError && err.status === 404)) {
										Alert.alert(
											"The workspace was not deleted",
											"The chat is archived. Unarchive it from the Archived filter, or open the workspace to delete it.",
										);
									}
								} finally {
									void queryClient.invalidateQueries({ queryKey: ["workspaces"] });
								}
							})();
						},
					},
				],
			);
		},
		[client, queryClient, run, archive, onArchived],
	);

	const rename = useCallback(
		(chat: Chat) =>
			Alert.prompt(
				"Rename chat",
				undefined,
				[
					{ text: "Cancel", style: "cancel" },
					{
						text: "Save",
						onPress: (text?: string) => {
							const title = (text ?? "").trim();
							if (!title || title === chat.title) return;
							if ([...title].length > MAX_TITLE) {
								return Alert.alert("Not renamed", `A title can have a maximum of ${MAX_TITLE} characters.`);
							}
							void run(chat, { title }, "The chat was not renamed");
						},
					},
				],
				"plain-text",
				chat.title,
			),
		[run],
	);

	/** Shows the menu for a chat. */
	const showMenu = useCallback(
		(chat: Chat) => {
			if (userId && userId !== chat.owner_id) return;
			const child = !!chat.parent_chat_id;
			const items: { label: string; destructive?: boolean; action: () => unknown }[] = [];
			if (!chat.archived && !child) {
				items.push(
					chat.pin_order > 0
						? { label: "Unpin", action: () => run(chat, { pin_order: 0 }, "The chat was not unpinned") }
						: { label: "Pin", action: () => run(chat, { pin_order: 1 }, "The chat was not pinned") },
				);
			}
			items.push({ label: "Rename", action: () => rename(chat) });
			items.push(
				chat.has_unread
					? { label: "Mark as read", action: () => run(chat, { read: true }, "The chat did not change") }
					: { label: "Mark as unread", action: () => run(chat, { read: false }, "The chat did not change") },
			);
			if (chat.archived) {
				items.push({ label: "Unarchive", action: () => run(chat, { archived: false }, "The chat was not unarchived") });
			} else {
				items.push({ label: "Archive", destructive: true, action: () => archive(chat) });
				if (chat.workspace_id) {
					items.push({ label: "Archive and delete workspace", destructive: true, action: () => archiveAndDelete(chat) });
				}
			}
			const options = [...items.map((i) => i.label), "Cancel"];
			const destructive = items.flatMap((i, n) => (i.destructive ? [n] : []));
			ActionSheetIOS.showActionSheetWithOptions(
				{
					title: chat.title || "Chat",
					options,
					cancelButtonIndex: options.length - 1,
					destructiveButtonIndex: destructive,
				},
				(index) => {
					if (index < items.length) void items[index].action();
				},
			);
		},
		[userId, run, rename, archive, archiveAndDelete],
	);

	return { showMenu };
};
