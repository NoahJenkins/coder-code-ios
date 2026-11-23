/// <reference types="jest" />
import { ApiError } from "@/api/client";

jest.mock("@/auth/session", () => ({ useClient: jest.fn() }));

const { rejectedParameterNames } =
	jest.requireActual<typeof import("../useWorkspaces")>("../useWorkspaces");

describe("rejectedParameterNames", () => {
	it("uses field errors when the server sends them", () => {
		expect(rejectedParameterNames(new ApiError(400, "bad", undefined, [{ field: "cpu", detail: "too high" }]))).toEqual([
			"cpu",
		]);
	});

	it("reads the parameter name from a classic coderd message and detail", () => {
		const err = new ApiError(
			400,
			'Unable to validate parameter "region"',
			'parameter validation failed: Parameter "zone" is not mutable, so it can\'t be updated after creating a workspace.',
		);
		expect(rejectedParameterNames(err)).toEqual(["region", "zone"]);
	});

	it("returns nothing when no parameter is named", () => {
		expect(rejectedParameterNames(new ApiError(400, "Template version is archived"))).toEqual([]);
	});
});
