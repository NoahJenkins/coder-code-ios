const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Normalizes user input such as "coder.example.com" to
 * "https://coder.example.com".
 *
 * Plain `http://` is allowed only for a loopback host: a development server on
 * the same Mac as the simulator. Anywhere else the app would send its bearer
 * token in clear text, so it throws.
 */
export const normalizeDeploymentURL = (input: string): string => {
	const trimmed = input.trim().replace(/\/+$/, "");
	const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
	const url = new URL(withScheme);
	if (url.protocol === "http:" && !LOOPBACK_HOSTS.has(url.hostname.toLowerCase())) {
		throw new Error(
			"Use an https:// URL. Plain http:// is only allowed for localhost, because the app sends its sign-in token with every request.",
		);
	}
	return url.origin;
};
