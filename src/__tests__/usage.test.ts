import { formatCostMicros } from "@/chat/usage";

describe("formatCostMicros", () => {
	it("formats as the web does", () => {
		expect(formatCostMicros(12_340_000)).toBe("$12.34");
		expect(formatCostMicros(4_200)).toBe("$0.0042");
		expect(formatCostMicros(0)).toBe("$0.00");
	});
});
