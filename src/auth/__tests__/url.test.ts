/// <reference types="jest" />
import { normalizeDeploymentURL } from "../url";

describe("normalizeDeploymentURL", () => {
	it("adds https and drops the path", () => {
		expect(normalizeDeploymentURL(" coder.example.com/ ")).toBe("https://coder.example.com");
		expect(normalizeDeploymentURL("https://host.ts.net:8445/agents")).toBe("https://host.ts.net:8445");
	});

	it("allows http only for loopback hosts", () => {
		expect(normalizeDeploymentURL("http://localhost:3200")).toBe("http://localhost:3200");
		expect(normalizeDeploymentURL("http://127.0.0.1:3000")).toBe("http://127.0.0.1:3000");
		expect(() => normalizeDeploymentURL("http://192.168.1.20:3000")).toThrow(/https/);
		expect(() => normalizeDeploymentURL("http://coder.example.com")).toThrow(/https/);
	});
});
