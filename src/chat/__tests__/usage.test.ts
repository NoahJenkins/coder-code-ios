/// <reference types="jest" />
import type { ChatHarnessRateLimits } from "@/api/typesGenerated";

import { humanDuration, latestRateLimits, limitRemaining, limitRow, windowLabel, windowSeverity } from "../usage";

const now = new Date("2026-11-24T12:00:00Z");

describe("harness usage", () => {
	it("shows the percent left only for a current numeric reading", () => {
		expect(limitRemaining({ id: "a", used_percent: 62, resets_at: "2026-11-24T15:00:00Z" }, now)).toBe(38);
		expect(limitRemaining({ id: "a", used_percent: 130 }, now)).toBe(0);
		expect(limitRemaining({ id: "a", used_percent: 10, resets_at: "2026-11-24T11:00:00Z" }, now)).toBeUndefined();
		expect(limitRemaining({ id: "a", used_percent: 10, status: "rejected" }, now)).toBeUndefined();
		expect(limitRemaining({ id: "a" }, now)).toBeUndefined();
	});

	it("names windows and rates them like the web UI", () => {
		expect(windowLabel({ id: "x", window_minutes: 300 })).toBe("5-hour limit");
		expect(windowLabel({ id: "x", window_minutes: 10080 })).toBe("Weekly limit");
		expect(windowLabel({ id: "x", window_minutes: 2880 })).toBe("2-day limit");
		expect(windowLabel({ id: "five_hour" })).toBe("five_hour");
		expect(windowSeverity({ id: "x", used_percent: 50 })).toBe("normal");
		expect(windowSeverity({ id: "x", used_percent: 85 })).toBe("warning");
		expect(windowSeverity({ id: "x", used_percent: 100 })).toBe("exceeded");
		expect(windowSeverity({ id: "x", status: "warning", used_percent: 10 })).toBe("warning");
		expect(windowSeverity({ id: "x", status: "rejected" })).toBe("exceeded");
	});

	it("explains a window without a current percent", () => {
		expect(limitRow({ id: "x", status: "allowed" }, now)).toMatchObject({
			status: "No percentage reported",
			detail: "The agent did not report a percentage.",
		});
		expect(limitRow({ id: "x", used_percent: 3, resets_at: "2026-11-24T11:00:00Z" }, now)).toMatchObject({
			status: "Awaiting update",
			expired: true,
		});
		expect(limitRow({ id: "x", status: "rejected" }, now).status).toBe("Limit reached");
		expect(limitRow({ id: "x", used_percent: 91, status: "warning" }, now).detail).toBe("91% used, near the limit");
	});

	it("keeps the newest report per harness", () => {
		const r = (slug: string, at: string) =>
			({ organization_id: "o", harness_slug: slug, limits: [], observed_at: at }) as ChatHarnessRateLimits;
		const out = latestRateLimits([r("codex", "2026-11-24T10:00:00Z"), r("claude", "2026-11-24T09:00:00Z"), r("codex", "2026-11-24T11:00:00Z")]);
		expect(out.map((x) => [x.harness_slug, x.observed_at])).toEqual([
			["claude", "2026-11-24T09:00:00Z"],
			["codex", "2026-11-24T11:00:00Z"],
		]);
	});

	it("writes durations", () => {
		expect(humanDuration(30_000)).toBe("less than a minute");
		expect(humanDuration(61 * 60_000)).toBe("1 hour 1 minute");
		expect(humanDuration((4 * 24 - 1) * 3_600_000)).toBe("3 days 23 hours");
	});
});
