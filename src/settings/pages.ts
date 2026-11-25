import type { ComponentType } from "react";

import { AccountPage } from "@/components/settings/AccountPage";
import { AgentsPage } from "@/components/settings/AgentsPage";
import { ApiKeysPage } from "@/components/settings/ApiKeysPage";
import { AppearancePage } from "@/components/settings/AppearancePage";
import { CompactionPage } from "@/components/settings/CompactionPage";
import { ExternalAuthPage } from "@/components/settings/ExternalAuthPage";
import { GeneralPage } from "@/components/settings/GeneralPage";
import { ManageAgentsPage } from "@/components/settings/ManageAgentsPage";
import { McpConnectionsPage } from "@/components/settings/McpConnectionsPage";
import { NotificationsPage } from "@/components/settings/NotificationsPage";
import { SecretsPage } from "@/components/settings/SecretsPage";
import { SkillsPage } from "@/components/settings/SkillsPage";
import { TokensPage } from "@/components/settings/TokensPage";

/**
 * The app's settings pages, in the order and groups of the web UI:
 * "Agents" is the web's Agents → Settings panel, "Account" its user
 * settings (/settings/...).
 */
export type SettingsGroup = "agents" | "account";

export interface SettingsPageInfo {
	key: string;
	title: string;
	group: SettingsGroup;
	/** An SF Symbol for the list row. */
	icon: string;
	/** Only for users who can manage the deployment (the web shows it to admins). */
	adminOnly?: boolean;
	component: ComponentType;
}

export const SETTINGS_GROUPS: { key: SettingsGroup; title: string }[] = [
	{ key: "agents", title: "Agents" },
	{ key: "account", title: "Account" },
];

export const SETTINGS_PAGES: SettingsPageInfo[] = [
	{ key: "general", title: "General", group: "agents", icon: "gearshape", component: GeneralPage },
	{ key: "agents", title: "Agents", group: "agents", icon: "person.2", component: AgentsPage },
	{ key: "skills", title: "Skills", group: "agents", icon: "wand.and.stars", component: SkillsPage },
	{ key: "mcp", title: "MCP connections", group: "agents", icon: "point.3.connected.trianglepath.dotted", component: McpConnectionsPage },
	{ key: "compaction", title: "Compaction", group: "agents", icon: "arrow.down.right.and.arrow.up.left", component: CompactionPage },
	{ key: "api-keys", title: "Secrets (API keys)", group: "agents", icon: "key", component: ApiKeysPage },
	{ key: "manage-agents", title: "Manage agents", group: "agents", icon: "shield", adminOnly: true, component: ManageAgentsPage },
	{ key: "account", title: "Account", group: "account", icon: "person.crop.circle", component: AccountPage },
	{ key: "appearance", title: "Appearance", group: "account", icon: "circle.lefthalf.filled", component: AppearancePage },
	{ key: "external-auth", title: "External authentication", group: "account", icon: "link", component: ExternalAuthPage },
	{ key: "tokens", title: "Tokens", group: "account", icon: "number", component: TokensPage },
	{ key: "secrets", title: "Secrets", group: "account", icon: "lock", component: SecretsPage },
	{ key: "notifications", title: "Notifications", group: "account", icon: "bell", component: NotificationsPage },
];

export const settingsPage = (key: string | undefined): SettingsPageInfo | undefined =>
	SETTINGS_PAGES.find((p) => p.key === key);
