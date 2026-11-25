import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as WebBrowser from "expo-web-browser";
import { useRef, useState } from "react";
import { ActivityIndicator, Alert, Linking, Pressable, StyleSheet, Text, View } from "react-native";

import type { ExternalAuthDevice, ExternalAuthLinkProvider } from "@/api/typesGenerated";
import {
	exchangeExternalAuthDevice,
	getExternalAuth,
	getExternalAuthDevice,
	getExternalAuths,
	unlinkExternalAuth,
} from "@/api/userSettings";
import { ApiError } from "@/api/client";
import { useClient } from "@/auth/session";
import { colors, fonts, space } from "@/theme";

import {
	errorText,
	SettingsFormSheet,
	SettingsNote,
	SettingsPageFrame,
	SettingsRow,
	SettingsSection,
	settingsStyles,
} from "./SettingsUI";

const listKey = ["settings", "external-auth"] as const;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The device flow (GitHub and others that support it): show the code, open
 * the provider's page, and poll until the user approves, as the web does.
 */
function DeviceSheet({ provider, onClose }: { provider: ExternalAuthLinkProvider | null; onClose: () => void }) {
	const client = useClient();
	const queryClient = useQueryClient();
	const [device, setDevice] = useState<ExternalAuthDevice | null>(null);
	const [status, setStatus] = useState<string | null>(null);
	const [error, setError] = useState<unknown>(null);
	const [running, setRunning] = useState(false);
	// The current flow. Closing the sheet starts a new number, so an older
	// flow stops polling and changes nothing on the screen.
	const flow = useRef(0);

	const start = async (p: ExternalAuthLinkProvider) => {
		const id = ++flow.current;
		const live = () => flow.current === id;
		setRunning(true);
		setError(null);
		try {
			const d = await getExternalAuthDevice(client, p.id);
			if (!live()) return;
			setDevice(d);
			let interval = (d.interval || 5) * 1000;
			const deadline = Date.now() + (d.expires_in || 900) * 1000;
			while (live() && Date.now() < deadline) {
				await sleep(interval);
				if (!live()) return;
				try {
					await exchangeExternalAuthDevice(client, p.id, d.device_code);
					if (!live()) return;
					setStatus("Connected.");
					void queryClient.invalidateQueries({ queryKey: listKey });
					return;
				} catch (err) {
					const detail = err instanceof ApiError ? `${err.message} ${err.detail ?? ""}` : "";
					if (detail.includes("slow_down")) interval += 5000;
					else if (!detail.includes("authorization_pending")) throw err;
				}
			}
			if (live()) throw new Error("The code expired. Try again.");
		} catch (err) {
			if (live()) setError(err);
		} finally {
			if (live()) setRunning(false);
		}
	};
	const close = () => {
		flow.current++;
		setDevice(null);
		setStatus(null);
		setError(null);
		setRunning(false);
		onClose();
	};
	return (
		<SettingsFormSheet
			visible={!!provider}
			title={provider ? `Connect ${provider.display_name || provider.id}` : "Connect"}
			onCancel={close}
			error={error ? errorText(error, "The connection failed.") : null}
		>
			{!device && !running && !status && provider ? (
				<Pressable onPress={() => void start(provider)} style={settingsStyles.button} accessibilityRole="button">
					<Text style={settingsStyles.buttonText}>Get a code</Text>
				</Pressable>
			) : null}
			{device && !status ? (
				<View style={styles.device}>
					<Text style={styles.deviceHelp}>Enter this code on the page of the provider:</Text>
					<Text selectable style={styles.code} accessibilityLabel={`Code ${device.user_code.split("").join(" ")}`}>
						{device.user_code}
					</Text>
					<Pressable
						onPress={() => void Linking.openURL(device.verification_uri)}
						style={settingsStyles.button}
						accessibilityRole="link"
					>
						<Text style={settingsStyles.buttonText}>Open {new URL(device.verification_uri).host}</Text>
					</Pressable>
					{running ? <ActivityIndicator /> : null}
				</View>
			) : running ? (
				<ActivityIndicator />
			) : null}
			{status ? <SettingsNote>{status}</SettingsNote> : null}
		</SettingsFormSheet>
	);
}

/** The web's Settings → External Authentication page: Git providers and other services. */
export function ExternalAuthPage() {
	const client = useClient();
	const queryClient = useQueryClient();
	const [deviceFor, setDeviceFor] = useState<ExternalAuthLinkProvider | null>(null);
	const [waiting, setWaiting] = useState<string | null>(null);
	const list = useQuery({ queryKey: listKey, queryFn: ({ signal }) => getExternalAuths(client, signal) });

	// The browser flow: the deployment's own page starts the provider's sign-in.
	// It needs a browser session with the deployment, so the user may have to
	// sign in there first. Afterwards, poll as the web does (1 s, up to 60 s).
	const connectInBrowser = async (p: ExternalAuthLinkProvider) => {
		setWaiting(p.id);
		try {
			await WebBrowser.openAuthSessionAsync(`${client.baseURL}/external-auth/${encodeURIComponent(p.id)}`);
			for (let i = 0; i < 60; i++) {
				const auth = await getExternalAuth(client, p.id).catch(() => null);
				if (auth?.authenticated) break;
				await sleep(1000);
			}
		} finally {
			setWaiting(null);
			void queryClient.invalidateQueries({ queryKey: listKey });
		}
	};

	const unlink = useMutation({
		mutationFn: (id: string) => unlinkExternalAuth(client, id),
		onSuccess: (res) =>
			Alert.alert(
				"Disconnected",
				res.token_revoked
					? "The link is removed, and the provider revoked the access token."
					: "The link is removed. The provider did not revoke the access token.",
			),
		onError: (err) => Alert.alert("Not disconnected", errorText(err, "Try again.")),
		onSettled: () => void queryClient.invalidateQueries({ queryKey: listKey }),
	});
	const confirmUnlink = (p: ExternalAuthLinkProvider) =>
		Alert.prompt(
			"Disconnect?",
			`${
				p.supports_revocation
					? "This removes the link and asks the provider to revoke the access token."
					: "This removes the link on this deployment only. To revoke access, do it on the provider's site."
			} Type "${p.id}" to confirm.`,
			[
				{ text: "Cancel", style: "cancel" },
				{
					text: "Disconnect",
					style: "destructive",
					onPress: (typed?: string) => {
						if (typed?.trim() === p.id) unlink.mutate(p.id);
						else Alert.alert("Not disconnected", "The name did not match.");
					},
				},
			],
		);

	const providers = list.data?.providers ?? [];
	return (
		<SettingsPageFrame title="External authentication" subtitle="Connect Git providers and other services that your workspaces use.">
			{list.isLoading ? <ActivityIndicator /> : null}
			{list.error ? <SettingsNote tone="danger">{errorText(list.error, "The providers did not load.")}</SettingsNote> : null}
			{list.data && providers.length === 0 ? <SettingsNote>No providers are set up on this deployment.</SettingsNote> : null}
			{providers.length > 0 ? (
				<SettingsSection footer="The browser sign-in uses this deployment's web page. Sign in there if it asks.">
					{providers.map((p, i) => {
						const link = list.data?.links.find((l) => l.provider_id === p.id);
						const connected = !!link?.authenticated;
						const busy = waiting === p.id;
						const details = [
							connected ? "Connected" : "Not connected",
							connected && link?.has_refresh_token ? "refreshes by itself" : null,
							link?.validate_error ? `Error: ${link.validate_error}` : null,
						]
							.filter(Boolean)
							.join(" · ");
						return (
							<SettingsRow key={p.id} label={p.display_name || p.id || p.type} description={details} last={i === providers.length - 1}>
								{busy ? (
									<ActivityIndicator />
								) : connected ? (
									<Pressable onPress={() => confirmUnlink(p)} hitSlop={8} accessibilityRole="button">
										<Text style={settingsStyles.destructiveText}>Disconnect</Text>
									</Pressable>
								) : (
									<Pressable
										onPress={() => (p.device ? setDeviceFor(p) : void connectInBrowser(p))}
										hitSlop={8}
										accessibilityRole="button"
									>
										<Text style={settingsStyles.buttonText}>Connect</Text>
									</Pressable>
								)}
							</SettingsRow>
						);
					})}
				</SettingsSection>
			) : null}
			<DeviceSheet provider={deviceFor} onClose={() => setDeviceFor(null)} />
		</SettingsPageFrame>
	);
}

const styles = StyleSheet.create({
	device: { gap: space.md, alignItems: "center", padding: space.lg },
	deviceHelp: { fontSize: 15, color: colors.secondaryLabel, textAlign: "center" },
	code: { fontFamily: fonts.mono, fontSize: 32, fontWeight: "700", letterSpacing: 4, color: colors.label },
});
