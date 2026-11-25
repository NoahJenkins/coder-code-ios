/**
 * Chat attachments, with the web's rules (useFileAttachments.ts,
 * chatFileUploads.ts): the allowed types, the 10 MiB limit, and the file
 * name cleanup. Photos become JPEG, because the server does not take HEIC.
 */
import type { ChatMessagePart } from "@/api/typesGenerated";

export const MAX_FILE_BYTES = 10 * 1024 * 1024;

/** The types the server takes (codersdk ChatAttachmentMediaTypes). */
export const ALLOWED_TYPES = new Set([
	"application/json",
	"application/pdf",
	"image/gif",
	"image/jpeg",
	"image/png",
	"image/svg+xml",
	"image/webp",
	"text/csv",
	"text/markdown",
	"text/plain",
]);

/** The web's sanitizeChatFileName. */
export const sanitizeFileName = (name: string): string => {
	const cleaned = name
		.replace(/[()[\]{}<>'"`;,:*?|&#$\\/\s\p{Cc}]/gu, "_")
		.replace(/_+/g, "_")
		.replace(/^[_.\s]+|[_.\s]+$/g, "");
	return cleaned || "file";
};

/** Images that show inline (not SVG, which is download-only). */
export const isRasterImage = (mediaType: string) => mediaType.startsWith("image/") && mediaType !== "image/svg+xml";

/** A type from a file name when the picker gives none. */
export const typeFromName = (name: string): string => {
	const ext = name.split(".").pop()?.toLowerCase() ?? "";
	const map: Record<string, string> = {
		json: "application/json",
		pdf: "application/pdf",
		gif: "image/gif",
		jpg: "image/jpeg",
		jpeg: "image/jpeg",
		png: "image/png",
		svg: "image/svg+xml",
		webp: "image/webp",
		csv: "text/csv",
		md: "text/markdown",
		markdown: "text/markdown",
		txt: "text/plain",
	};
	return map[ext] ?? "application/octet-stream";
};

/** Why a file cannot be attached, or null. */
export const attachmentError = (file: { mimeType: string; size?: number }): string | null => {
	// An unknown type goes to the server, which checks the bytes, as on the web.
	if (!ALLOWED_TYPES.has(file.mimeType) && file.mimeType !== "application/octet-stream") {
		return "This file type is not supported. Attach an image, PDF, text, Markdown, CSV, or JSON file.";
	}
	if (file.size !== undefined && file.size > MAX_FILE_BYTES) return "The file is larger than 10 MiB.";
	return null;
};

export interface AttachmentRef {
	fileId: string;
	name: string;
	mediaType: string;
	/** Inline data (old messages), when there is no stored file. */
	data?: string;
}

/** The file parts of a message, in order. */
export const fileParts = (parts: readonly ChatMessagePart[] | undefined): AttachmentRef[] =>
	(parts ?? []).flatMap((p) => {
		if (p.type !== "file") return [];
		const f = p as unknown as { file_id?: string; name?: string; media_type?: string; data?: string };
		if (!f.file_id && !f.data) return [];
		return [{ fileId: f.file_id ?? "", name: f.name ?? "file", mediaType: f.media_type ?? "", data: f.data }];
	});

/** An image in a tool result ({ data, mime_type }), as the web's parseMediaToolResult. */
export const toolResultImage = (result: string | undefined): { uri: string } | null => {
	if (!result || result.length < 32 || !result.includes("mime_type")) return null;
	try {
		const r = JSON.parse(result) as { data?: unknown; mime_type?: unknown };
		if (typeof r.data !== "string" || typeof r.mime_type !== "string" || !isRasterImage(r.mime_type)) return null;
		return { uri: `data:${r.mime_type};base64,${r.data}` };
	} catch {
		return null;
	}
};
