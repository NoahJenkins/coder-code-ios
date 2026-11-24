/// <reference types="jest" />
jest.mock("expo-secure-store", () => ({ getItemAsync: jest.fn(async () => null), setItemAsync: jest.fn(async () => undefined) }));

import { avatarAppearance } from "../agentAvatars";

describe("agent avatar appearance", () => {
	it("matches the web UI's pinned example", () => {
		// site/.../ChatsSidebar/tree/AgentAvatar.test.ts: hash 333952636,
		// suit 4 (fuchsia-300), accessory 2 (patch).
		expect(avatarAppearance("6f1c2a9e-4b7d-4e0a-9c3f-2d8b1e5a7c40")).toEqual({ suit: "#f4a8ff", accessory: "patch" });
	});

	it("is stable for one chat", () => {
		expect(avatarAppearance("abc")).toEqual(avatarAppearance("abc"));
	});
});
