import { discoveryFromMetadata } from "@/auth/oauth";

describe("discoveryFromMetadata", () => {
	it("maps coderd's RFC 8414 metadata", () => {
		expect(
			discoveryFromMetadata({
				authorization_endpoint: "https://c.example/oauth2/authorize",
				token_endpoint: "https://c.example/oauth2/tokens",
				revocation_endpoint: "https://c.example/oauth2/revoke",
				registration_endpoint: "https://c.example/oauth2/register",
			}),
		).toEqual({
			authorizationEndpoint: "https://c.example/oauth2/authorize",
			tokenEndpoint: "https://c.example/oauth2/tokens",
			revocationEndpoint: "https://c.example/oauth2/revoke",
			registrationEndpoint: "https://c.example/oauth2/register",
		});
	});

	it("has no registration endpoint when dynamic registration is off", () => {
		expect(
			discoveryFromMetadata({
				authorization_endpoint: "https://c.example/oauth2/authorize",
				token_endpoint: "https://c.example/oauth2/tokens",
			})?.registrationEndpoint,
		).toBeUndefined();
	});

	it("rejects metadata without the required endpoints", () => {
		expect(discoveryFromMetadata({ authorization_endpoint: "https://c.example/a" })).toBeNull();
		expect(discoveryFromMetadata({ authorization_endpoint: 1, token_endpoint: "x" })).toBeNull();
	});
});
