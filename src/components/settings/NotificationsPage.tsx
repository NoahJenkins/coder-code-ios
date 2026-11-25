import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ActivityIndicator } from "react-native";

import type { NotificationPreference } from "@/api/typesGenerated";
import {
	getNotificationMethods,
	getNotificationPreferences,
	getNotificationTemplates,
	getPermissions,
	putNotificationPreferences,
} from "@/api/userSettings";
import { useClient, useSession } from "@/auth/session";
import { methodLabel, notificationGroups, templateDisabled } from "@/settings/userSettingsLogic";

import { permissionsKey } from "./AccountPage";
import { errorText, SettingsNote, SettingsPageFrame, SettingsSection, SettingsSwitchRow } from "./SettingsUI";

const toMap = (prefs: readonly NotificationPreference[] | null | undefined): Record<string, boolean> =>
	Object.fromEntries((prefs ?? []).map((p) => [p.id, p.disabled]));

/**
 * The web's Settings → Notifications page: which notifications you get
 * (email or webhook, as the deployment sends them). Push notifications of
 * this app are separate.
 */
export function NotificationsPage() {
	const client = useClient();
	const queryClient = useQueryClient();
	const { state } = useSession();
	const userId = state.status === "signedIn" ? (state.user?.id ?? "me") : "me";
	const prefsKey = ["settings", "notification-prefs", userId];
	const prefs = useQuery({ queryKey: prefsKey, queryFn: ({ signal }) => getNotificationPreferences(client, userId, signal) });
	const system = useQuery({
		queryKey: ["settings", "notification-templates", "system"],
		queryFn: ({ signal }) => getNotificationTemplates(client, "system", signal),
	});
	const custom = useQuery({
		queryKey: ["settings", "notification-templates", "custom"],
		queryFn: ({ signal }) => getNotificationTemplates(client, "custom", signal),
	});
	const methods = useQuery({
		queryKey: ["settings", "notification-methods"],
		queryFn: ({ signal }) => getNotificationMethods(client, signal),
		staleTime: Number.POSITIVE_INFINITY,
	});
	const perms = useQuery({ queryKey: permissionsKey, queryFn: ({ signal }) => getPermissions(client, signal) });

	const map = toMap(prefs.data);
	const save = useMutation({
		mutationFn: (change: Record<string, boolean>) => putNotificationPreferences(client, userId, { ...map, ...change }),
		onMutate: async (change) => {
			await queryClient.cancelQueries({ queryKey: prefsKey });
			const before = queryClient.getQueryData<NotificationPreference[] | null>(prefsKey);
			const next = { ...toMap(before), ...change };
			queryClient.setQueryData(
				prefsKey,
				Object.entries(next).map(([id, disabled]) => ({ id, disabled, updated_at: "" })),
			);
			return { before };
		},
		onError: (_e, _c, ctx) => queryClient.setQueryData(prefsKey, ctx?.before),
		onSettled: () => void queryClient.invalidateQueries({ queryKey: prefsKey }),
		scope: { id: "notification-prefs" },
	});

	const loading = prefs.isLoading || system.isLoading || custom.isLoading || perms.isLoading;
	const error = prefs.error ?? system.error ?? custom.error;
	const groups = notificationGroups(system.data ?? [], custom.data ?? [], perms.data ?? {});

	return (
		<SettingsPageFrame title="Notifications" subtitle="Choose the notifications that you get.">
			{loading ? <ActivityIndicator /> : null}
			{error ? <SettingsNote tone="danger">{errorText(error, "The notification settings did not load.")}</SettingsNote> : null}
			{save.error ? <SettingsNote tone="danger">{errorText(save.error, "The change did not save.")}</SettingsNote> : null}
			{!loading && !error && groups.length === 0 ? <SettingsNote>There are no notifications to choose.</SettingsNote> : null}
			{groups.map(({ group, templates }) => {
				const allOn = templates.every((t) => !templateDisabled(t, map));
				return (
					<SettingsSection key={group} title={group}>
						<SettingsSwitchRow
							label={`All ${group.toLowerCase()}`}
							value={allOn}
							onChange={(on) => save.mutate(Object.fromEntries(templates.map((t) => [t.id, !on])))}
						/>
						{templates.map((t, i) => (
							<SettingsSwitchRow
								key={t.id}
								label={t.name}
								description={`By ${methodLabel(t.method || methods.data?.default || "")}`}
								value={!templateDisabled(t, map)}
								onChange={(on) => save.mutate({ [t.id]: !on })}
								last={i === templates.length - 1}
							/>
						))}
					</SettingsSection>
				);
			})}
		</SettingsPageFrame>
	);
}
