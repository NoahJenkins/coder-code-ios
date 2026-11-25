import type { Workspace, WorkspaceAgent } from "@/api/typesGenerated";
import { agentLogsStartOpen, deadlineInfo, logLineText } from "@/workspace/model";

const HOUR = 3_600_000;
const NOW = Date.parse("2026-11-24T12:00:00Z");
const ws = (build: Partial<Workspace["latest_build"]>) =>
	({ latest_build: { status: "running", updated_at: "2026-11-24T11:00:00Z", ...build } }) as Workspace;

describe("deadlineInfo", () => {
	it("is null when the workspace stops only by hand or is off", () => {
		expect(deadlineInfo(ws({ deadline: undefined }), NOW)).toBeNull();
		expect(deadlineInfo(ws({ status: "stopped", deadline: "2026-11-24T15:00:00Z" }), NOW)).toBeNull();
	});

	it("says when the workspace stops and allows ±1 hour as the web does", () => {
		const info = deadlineInfo(ws({ deadline: new Date(NOW + 3 * HOUR).toISOString() }), NOW);
		expect(info).toEqual({ text: "Stops in 3 hours", danger: false, canShorten: true, canExtend: true });
	});

	it("blocks a shorter time under 30 minutes and a longer one past 24 hours", () => {
		const soon = deadlineInfo(ws({ deadline: new Date(NOW + 80 * 60_000).toISOString() }), NOW);
		expect(soon?.canShorten).toBe(false);
		const late = deadlineInfo(ws({ deadline: "2026-11-25T10:30:00Z" }), NOW);
		expect(late?.canExtend).toBe(false);
	});

	it("warns when less than an hour is left or a stop is required soon", () => {
		expect(deadlineInfo(ws({ deadline: new Date(NOW + 20 * 60_000).toISOString() }), NOW)).toMatchObject({
			text: "Stops in 20 minutes",
			danger: true,
		});
		expect(
			deadlineInfo(
				ws({ deadline: new Date(NOW + HOUR).toISOString(), max_deadline: new Date(NOW + 90 * 60_000).toISOString() }),
				NOW,
			)?.text,
		).toBe("Required to stop soon");
	});
});

describe("agent logs", () => {
	const agent = (over: Partial<WorkspaceAgent>) =>
		({ logs_length: 10, lifecycle_state: "ready", status: "connected", scripts: [], ...over }) as WorkspaceAgent;
	it("opens by itself when the agent is not ready or a script failed", () => {
		expect(agentLogsStartOpen(agent({}))).toBe(false);
		expect(agentLogsStartOpen(agent({ lifecycle_state: "start_error" }))).toBe(true);
		expect(agentLogsStartOpen(agent({ scripts: [{ exit_code: 1 }] as unknown as WorkspaceAgent["scripts"] }))).toBe(true);
		expect(agentLogsStartOpen(agent({ lifecycle_state: "starting", logs_length: 0 }))).toBe(false);
	});
	it("shows lines without color codes and only the last carriage-return part", () => {
		expect(logLineText("\u001b[32mok\u001b[0m")).toBe("ok");
		expect(logLineText("10%\r50%\r100%")).toBe("100%");
	});
});

describe("deadline limits", () => {
	it("does not offer +1h past the template's maximum", () => {
		const info = deadlineInfo(
			ws({ deadline: new Date(NOW + 3 * HOUR).toISOString(), max_deadline: new Date(NOW + 3.5 * HOUR).toISOString() }),
			NOW,
		);
		expect(info?.canExtend).toBe(false);
	});
});
