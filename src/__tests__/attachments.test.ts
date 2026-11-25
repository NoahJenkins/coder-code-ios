import type { ChatMessagePart } from "@/api/typesGenerated";
import { attachmentError, fileParts, sanitizeFileName, toolResultImage, typeFromName } from "@/chat/attachments";

describe("attachments", () => {
	it("cleans file names as the web does", () => {
		expect(sanitizeFileName("my photo (1).jpg")).toBe("my_photo_1_.jpg");
		expect(sanitizeFileName("../../etc/passwd")).toBe("etc_passwd");
		expect(sanitizeFileName("***")).toBe("file");
	});

	it("checks the type and the 10 MiB limit", () => {
		expect(attachmentError({ mimeType: "image/png", size: 1000 })).toBeNull();
		expect(attachmentError({ mimeType: "image/heic" })).not.toBeNull();
		expect(attachmentError({ mimeType: "application/pdf", size: 11 * 1024 * 1024 })).not.toBeNull();
		expect(typeFromName("notes.MD")).toBe("text/markdown");
		expect(typeFromName("x.bin")).toBe("application/octet-stream");
	});

	it("reads file parts of a message", () => {
		const parts = [
			{ type: "text", text: "see" },
			{ type: "file", file_id: "f1", name: "a.png", media_type: "image/png" },
		] as unknown as ChatMessagePart[];
		expect(fileParts(parts)).toEqual([{ fileId: "f1", name: "a.png", mediaType: "image/png", data: undefined }]);
	});

	it("finds an image in a tool result", () => {
		const data = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
		expect(toolResultImage(JSON.stringify({ data, mime_type: "image/png" }))?.uri).toBe(`data:image/png;base64,${data}`);
		expect(toolResultImage(JSON.stringify({ data, mime_type: "image/svg+xml" }))).toBeNull();
		expect(toolResultImage("plain output")).toBeNull();
	});
});
