import { discoveryFromMetadata, fnv1a } from "@/auth/oauth";

const BASE = "https://c.example";

describe("discoveryFromMetadata", () => {
  it("maps coderd's RFC 8414 metadata", () => {
    expect(
      discoveryFromMetadata(
        {
          authorization_endpoint: "https://c.example/oauth2/authorize",
          token_endpoint: "https://c.example/oauth2/tokens",
          revocation_endpoint: "https://c.example/oauth2/revoke",
          registration_endpoint: "https://c.example/oauth2/register",
        },
        BASE,
      ),
    ).toEqual({
      authorizationEndpoint: "https://c.example/oauth2/authorize",
      tokenEndpoint: "https://c.example/oauth2/tokens",
      revocationEndpoint: "https://c.example/oauth2/revoke",
      registrationEndpoint: "https://c.example/oauth2/register",
    });
  });

  it("has no registration endpoint when dynamic registration is off", () => {
    expect(
      discoveryFromMetadata(
        {
          authorization_endpoint: "https://c.example/oauth2/authorize",
          token_endpoint: "https://c.example/oauth2/tokens",
        },
        BASE,
      )?.registrationEndpoint,
    ).toBeUndefined();
  });

  it("rejects metadata without the required endpoints", () => {
    expect(
      discoveryFromMetadata(
        { authorization_endpoint: "https://c.example/a" },
        BASE,
      ),
    ).toBeNull();
    expect(
      discoveryFromMetadata(
        { authorization_endpoint: 1, token_endpoint: "x" },
        BASE,
      ),
    ).toBeNull();
  });

  it("rejects endpoints on another origin", () => {
    expect(
      discoveryFromMetadata(
        {
          authorization_endpoint: "https://c.example/a",
          token_endpoint: "https://evil.example/t",
        },
        BASE,
      ),
    ).toBeNull();
    expect(
      discoveryFromMetadata(
        {
          authorization_endpoint: "https://c.example:8443/a",
          token_endpoint: "https://c.example:8443/t",
        },
        BASE,
      ),
    ).toBeNull();
    // An optional endpoint on another origin is dropped, not trusted.
    expect(
      discoveryFromMetadata(
        {
          authorization_endpoint: "https://c.example/a",
          token_endpoint: "https://c.example/t",
          registration_endpoint: "https://evil.example/r",
        },
        BASE,
      )?.registrationEndpoint,
    ).toBeUndefined();
  });
});

describe("fnv1a", () => {
  it("keeps addresses apart that a character escape would join", () => {
    expect(fnv1a("exp://metro:8081/--/oauth/callback")).not.toBe(
      fnv1a("exp://metro_8081/--/oauth/callback"),
    );
    expect(fnv1a("a")).toMatch(/^[0-9a-f]{8}$/);
  });
});
