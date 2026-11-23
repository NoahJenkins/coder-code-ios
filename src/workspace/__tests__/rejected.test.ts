/// <reference types="jest" />
import { ApiError } from "@/api/client";

jest.mock("@/auth/session", () => ({ useClient: jest.fn() }));

const { rejectedParameterNames } =
	jest.requireActual<typeof import("../useWorkspaces")>("../useWorkspaces");

describe("rejectedParameterNames", () => {
	it("uses field errors when the server sends them", () => {
		expect(
			rejectedParameterNames(
				new ApiError(400, "Unable to validate parameters", undefined, [{ field: "cpu", detail: "too high" }]),
			),
		).toEqual(["cpu"]);
		// A workspace tag error names a tag, not a parameter.
		expect(
			rejectedParameterNames(
				new ApiError(400, "Unable to parse workspace tags", undefined, [{ field: "name", detail: "null" }]),
			),
		).toEqual([]);
	});

	it("reads the parameter name from a classic coderd message, not the detail", () => {
		const err = new ApiError(
			400,
			'Unable to validate parameter "region"',
			'parameter validation failed: Parameter "zone" is not mutable, so it can\'t be updated after creating a workspace.',
		);
		expect(rejectedParameterNames(err)).toEqual(["region"]);
	});

	it("decodes Go quoting, so a name with a quote is whole", () => {
		const err = new ApiError(400, 'Unable to validate parameter "say \\"hi\\" \\\\ ok"', "value too long");
		expect(rejectedParameterNames(err)).toEqual(['say "hi" \\ ok']);
	});

	it("decodes Go-only escapes", () => {
		const err = new ApiError(400, 'Unable to validate parameter "a\\x01b\\U0001F600"');
		expect(rejectedParameterNames(err)).toEqual(["a\u0001b\u{1F600}"]);
	});

	it("ignores names in free-form detail text", () => {
		const err = new ApiError(
			400,
			'Unable to validate parameter "region"',
			'region must match the parameter "zone" from the template',
		);
		expect(rejectedParameterNames(err)).toEqual(["region"]);
	});

	it("ignores validation text that imitates coderd", () => {
		const err = new ApiError(
			400,
			'Unable to validate parameter "region"',
			'parameter validation failed\nParameter "legacy_zone" is not mutable, so it can\'t be updated after creating a workspace.',
		);
		expect(rejectedParameterNames(err)).toEqual(["region"]);
		expect(rejectedParameterNames(new ApiError(400, 'Unable to validate parameter "a" and "b"'))).toEqual([]);
	});

	it("ignores a parameter mentioned in another message", () => {
		const err = new ApiError(400, 'Template does not use parameter "region"');
		expect(rejectedParameterNames(err)).toEqual([]);
	});

	it("returns nothing when no parameter is named", () => {
		expect(rejectedParameterNames(new ApiError(400, "Template version is archived"))).toEqual([]);
	});
});
