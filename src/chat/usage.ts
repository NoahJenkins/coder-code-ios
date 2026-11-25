/**
 * Harness subscription limits, as the coder-code web UI shows them
 * (site/src/pages/AgentsPage/utils/harnessRateLimits.ts and
 * components/UsageLimitsView.tsx).
 */
import type { ChatHarnessRateLimit, ChatHarnessRateLimits } from "@/api/typesGenerated";

export type Severity = "normal" | "warning" | "exceeded";

const clamp = (n: number) => Math.min(100, Math.max(0, n));

const parseDate = (iso: string | undefined): Date | undefined => {
	if (!iso) return undefined;
	const d = new Date(iso);
	return Number.isNaN(d.getTime()) ? undefined : d;
};

/** Remaining capacity, only for a numeric reading whose window has not reset. */
export const limitRemaining = (limit: ChatHarnessRateLimit, now: Date): number | undefined => {
	const used = limit.used_percent;
	const reset = parseDate(limit.resets_at);
	if (
		limit.status === "rejected" ||
		used === undefined ||
		!Number.isFinite(used) ||
		used < 0 ||
		(reset && reset.getTime() <= now.getTime())
	) {
		return undefined;
	}
	return 100 - clamp(used);
};

/**
 * The newest report of each harness. A harness can have one report per
 * organization, and they describe the same subscription.
 */
export const latestRateLimits = (reports: readonly ChatHarnessRateLimits[]): ChatHarnessRateLimits[] => {
	const bySlug = new Map<string, ChatHarnessRateLimits>();
	for (const r of reports) {
		const current = bySlug.get(r.harness_slug);
		if (!current || Date.parse(current.observed_at) < Date.parse(r.observed_at)) bySlug.set(r.harness_slug, r);
	}
	return [...bySlug.values()].sort((a, b) => a.harness_slug.localeCompare(b.harness_slug, "en-US"));
};

/** "Weekly limit", "5-hour limit", ... when the harness gives no name. */
export const windowLabel = (limit: ChatHarnessRateLimit): string => {
	const minutes = limit.window_minutes ?? 0;
	if (minutes > 0 && minutes % (24 * 60) === 0) {
		const days = minutes / (24 * 60);
		return days === 7 ? "Weekly limit" : `${days}-day limit`;
	}
	if (minutes > 0 && minutes % 60 === 0) return `${minutes / 60}-hour limit`;
	return limit.id;
};

const usedSeverity = (used: number | undefined): Severity => {
	if (used === undefined || !Number.isFinite(used)) return "normal";
	if (used >= 100) return "exceeded";
	return used / 100 >= 0.85 ? "warning" : "normal";
};

/** The reported status combined with the percent used. */
export const windowSeverity = (limit: ChatHarnessRateLimit): Severity => {
	const fromUsed = usedSeverity(limit.used_percent);
	if (limit.status === "rejected") return "exceeded";
	if (limit.status === "warning") return fromUsed === "exceeded" ? "exceeded" : "warning";
	return fromUsed;
};

/** "2 days", "3 hours", "12 minutes", "less than a minute". */
export const humanDuration = (ms: number): string => {
	const minutes = Math.floor(ms / 60_000);
	if (minutes < 1) return "less than a minute";
	const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
	if (minutes < 60) return plural(minutes, "minute");
	const hours = Math.floor(minutes / 60);
	if (hours < 24) {
		const rest = minutes % 60;
		return rest ? `${plural(hours, "hour")} ${plural(rest, "minute")}` : plural(hours, "hour");
	}
	const days = Math.floor(hours / 24);
	const rest = hours % 24;
	return rest ? `${plural(days, "day")} ${plural(rest, "hour")}` : plural(days, "day");
};

export interface LimitRow {
	id: string;
	name: string;
	/** Percent left, or undefined when there is no current reading. */
	remaining?: number;
	/** Shown instead of the percent when there is none. */
	status: string;
	detail: string;
	severity: Severity;
	resetsAt?: Date;
	expired: boolean;
}

/** One window of a report, as the web UI's Usage page shows it. */
export const limitRow = (limit: ChatHarnessRateLimit, now: Date): LimitRow => {
	const remaining = limitRemaining(limit, now);
	const resetsAt = parseDate(limit.resets_at);
	const expired = resetsAt !== undefined && resetsAt.getTime() <= now.getTime();
	let status = "No percentage reported";
	if (expired) status = "Awaiting update";
	else if (limit.status === "rejected") status = "Limit reached";
	else if (limit.status === "warning") status = "Near the limit";
	let detail = "The agent did not report a percentage.";
	if (expired) detail = "Reset passed. Refresh for an updated reading.";
	else if (limit.status === "rejected") detail = "The subscription limit is reached.";
	else if (remaining !== undefined) {
		detail = `${Math.round(limit.used_percent ?? 0)}% used${limit.status === "warning" ? ", near the limit" : ""}`;
	}
	return {
		id: limit.id,
		name: limit.name || windowLabel(limit),
		remaining,
		status,
		detail,
		severity: windowSeverity(limit),
		resetsAt,
		expired,
	};
};

const usd = new Intl.NumberFormat("en-US", {
	style: "currency",
	currency: "USD",
	minimumFractionDigits: 2,
	maximumFractionDigits: 2,
});
const usdSubCent = new Intl.NumberFormat("en-US", {
	style: "currency",
	currency: "USD",
	minimumFractionDigits: 4,
	maximumFractionDigits: 4,
});

/** "$1,234.00", or 4 decimals under a cent ("$0.0042"), as the web's formatCostMicros (site/src/utils/currency.ts). */
export const formatCostMicros = (micros: number): string => {
	if (!Number.isFinite(micros)) return "$0.00";
	const dollars = Math.abs(micros) / 1_000_000;
	const rounded4 = Number(dollars.toFixed(4));
	if (rounded4 > 0 && rounded4 < 0.01) return micros < 0 ? `-$${dollars.toFixed(4)}` : usdSubCent.format(dollars);
	return usd.format(micros / 1_000_000);
};
