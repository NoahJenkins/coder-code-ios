import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as WebBrowser from "expo-web-browser";
import { useState } from "react";
import { ActivityIndicator, Alert, Pressable, Text } from "react-native";

import { disconnectMcpServer, getMcpServers, mcpConnectURL } from "@/api/agentSettings";
import type { MCPServerConfig } from "@/api/typesGenerated";
import { useClient } from "@/auth/session";
import { colors } from "@/theme";

import { OrgPicker, useOrganizations } from "./OrgPicker";
import { errorText, SettingsNote, SettingsPageFrame, SettingsRow, SettingsSection, settingsStyles } from "./SettingsUI";

const name = (s: MCPServerConfig) => s.display_name || s.id;

/** The web's Agents → Settings → MCP connections page: tools that agents can use for you. */
export function McpConnectionsPage() {
	const client = useClient();
	const queryClient = useQueryClient();
	const { list, selected, setSelected, orgs } = useOrganizations();
	const orgId = selected?.id;
	const key = ["settings", "mcp", orgId];
	const servers = useQuery({
		queryKey: key,
		queryFn: ({ signal }) => getMcpServers(client, orgId!, signal),
		enabled: !!orgId,
	});
	const [connecting, setConnecting] = useState<string | null>(null);

	// The deployment's own page starts the server's OAuth sign-in. It needs a
	// browser session with the deployment, so the user may have to sign in
	// there first. The list is read again when the browser closes.
	const connect = async (s: MCPServerConfig) => {
		setConnecting(s.id);
		try {
			await WebBrowser.openAuthSessionAsync(mcpConnectURL(client.baseURL, orgId!, s.id));
		} finally {
			setConnecting(null);
			void queryClient.invalidateQueries({ queryKey: ["settings", "mcp"] });
		}
	};
	const disconnect = useMutation({
		mutationFn: (id: string) => disconnectMcpServer(client, id),
		onSuccess: (res) => {
			if (res.token_revocation_error) Alert.alert("Disconnected", `The provider did not revoke the token: ${res.token_revocation_error}`);
		},
		onError: (err) => Alert.alert("Not disconnected", errorText(err, "Try again.")),
		onSettled: () => void queryClient.invalidateQueries({ queryKey: ["settings", "mcp"] }),
	});

	const enabled = (servers.data ?? []).filter((s) => s.enabled);
	const added = enabled.filter((s) => s.auth_type !== "oauth2" || s.auth_connected);
	const available = enabled.filter((s) => s.auth_type === "oauth2" && !s.auth_connected);

	return (
		<SettingsPageFrame title="MCP connections" subtitle="Connect the tools that your agents can use for you.">
			<OrgPicker list={list} selected={selected} onChange={setSelected} />
			{orgs.isLoading || servers.isLoading ? <ActivityIndicator /> : null}
			{servers.error ? <SettingsNote tone="danger">{errorText(servers.error, "The connections did not load.")}</SettingsNote> : null}
			{servers.data && enabled.length === 0 ? <SettingsNote>This organization has no MCP servers.</SettingsNote> : null}
			{added.length > 0 ? (
				<SettingsSection title={`Added (${added.length} of ${enabled.length})`}>
					{added.map((s, i) => (
						<SettingsRow key={s.id} label={name(s)} description={s.description || undefined} last={i === added.length - 1}>
							{s.auth_type === "oauth2" ? (
								disconnect.isPending && disconnect.variables === s.id ? (
									<ActivityIndicator />
								) : (
									<Pressable
										onPress={() =>
											Alert.alert(
												`Disconnect ${name(s)}?`,
												"This removes your credentials for this MCP server from Coder. You can connect again later.",
												[
													{ text: "Cancel", style: "cancel" },
													{ text: "Disconnect", style: "destructive", onPress: () => disconnect.mutate(s.id) },
												],
											)
										}
										hitSlop={8}
										accessibilityRole="button"
									>
										<Text style={settingsStyles.destructiveText}>Disconnect</Text>
									</Pressable>
								)
							) : (
								<Text style={{ color: colors.secondaryLabel, fontSize: 15 }}>No sign-in needed</Text>
							)}
						</SettingsRow>
					))}
				</SettingsSection>
			) : null}
			{available.length > 0 ? (
				<SettingsSection
					title="Available"
					footer="Connect opens this deployment's web page. Sign in there if it asks."
				>
					{available.map((s, i) => (
						<SettingsRow key={s.id} label={name(s)} description={s.description || undefined} last={i === available.length - 1}>
							{connecting === s.id ? (
								<ActivityIndicator />
							) : (
								<Pressable onPress={() => void connect(s)} hitSlop={8} accessibilityRole="button">
									<Text style={settingsStyles.buttonText}>Connect</Text>
								</Pressable>
							)}
						</SettingsRow>
					))}
				</SettingsSection>
			) : null}
		</SettingsPageFrame>
	);
}
