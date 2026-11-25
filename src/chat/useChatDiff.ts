import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { getChatDiff } from "@/api/chats";
import { openReconnectingSocket, type SocketStatus } from "@/api/socket";
import type { WorkspaceAgentGitServerMessage, WorkspaceAgentRepoChanges } from "@/api/typesGenerated";
import { useClient } from "@/auth/session";

/** The chat's pull request or branch diff (GET /chats/{id}/diff). */
export const useRemoteDiff = (chatId: string, enabled: boolean) => {
	const client = useClient();
	return useQuery({
		queryKey: ["chat-diff", chatId],
		queryFn: ({ signal }) => getChatDiff(client, chatId, signal),
		enabled,
		staleTime: 30_000,
	});
};

/**
 * The workspace's uncommitted changes, streamed from the agent
 * (/chats/{id}/stream/git). The first message of each connection is the
 * full state; later messages change or remove one repository.
 */
export const useWorkingChanges = (chatId: string, enabled: boolean) => {
	const client = useClient();
	const [repos, setRepos] = useState<Map<string, WorkspaceAgentRepoChanges>>(new Map());
	const [error, setError] = useState<string | null>(null);
	const [status, setStatus] = useState<SocketStatus>("connecting");
	const fresh = useRef(true);

	useEffect(() => {
		if (!enabled) return;
		return openReconnectingSocket<WorkspaceAgentGitServerMessage>({
			client,
			url: () => client.webSocketURL(`/api/v2/chats/${encodeURIComponent(chatId)}/stream/git`),
			onStatus: setStatus,
			onOpen: () => {
				fresh.current = true;
			},
			onMessage: (msg) => {
				if (msg.type === "error") {
					setError(msg.message ?? "The working changes could not be read.");
					return;
				}
				setError(null);
				const full = fresh.current;
				fresh.current = false;
				setRepos((prev) => {
					const next = full ? new Map<string, WorkspaceAgentRepoChanges>() : new Map(prev);
					for (const repo of msg.repositories ?? []) {
						if (repo.removed) next.delete(repo.repo_root);
						else next.set(repo.repo_root, repo);
					}
					return next;
				});
			},
		});
	}, [client, chatId, enabled]);

	const list = [...repos.values()].sort((a, b) => a.repo_root.localeCompare(b.repo_root, "en-US"));
	return { repos: list, error, status };
};
