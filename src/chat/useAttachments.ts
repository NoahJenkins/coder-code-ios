import type * as ImagePickerTypes from "expo-image-picker";
import { useCallback, useRef, useState } from "react";
import { ActionSheetIOS, Alert } from "react-native";

import { uploadChatFile } from "@/api/chats";
import { useClient } from "@/auth/session";

import { attachmentError, sanitizeFileName, typeFromName } from "./attachments";

/** Longest side of an attached photo, so photos stay well under the 5 MiB inline limit of some providers. */
const MAX_IMAGE_SIDE = 2048;

export interface PendingAttachment {
	key: string;
	uri: string;
	name: string;
	mimeType: string;
	image: boolean;
	state: "uploading" | "done" | "error";
	fileId?: string;
	error?: string;
}

/**
 * The files of the next message. Each one uploads as soon as it is picked,
 * as on the web; Send waits until every upload is done.
 */
export const useAttachments = (organizationId: string | undefined) => {
	const client = useClient();
	const [items, setItems] = useState<PendingAttachment[]>([]);
	const counter = useRef(0);

	const patch = (key: string, change: Partial<PendingAttachment>) =>
		setItems((prev) => prev.map((i) => (i.key === key ? { ...i, ...change } : i)));

	/**
	 * Uploads a file. `key` is a chip that already exists (a photo that was
	 * converting); without it, a new chip is added.
	 */
	const add = useCallback(
		async (file: { uri: string; name: string; mimeType: string; size?: number; image: boolean }, existing?: string) => {
			const key = existing ?? `a${++counter.current}`;
			const name = sanitizeFileName(file.name);
			const problem = attachmentError(file);
			const item: PendingAttachment = {
				key,
				uri: file.uri,
				name,
				mimeType: file.mimeType,
				image: file.image,
				state: problem ? "error" : "uploading",
				error: problem ?? undefined,
			};
			setItems((prev) => (existing ? prev.map((i) => (i.key === key ? item : i)) : [...prev, item]));
			if (problem || !organizationId) {
				if (!organizationId) patch(key, { state: "error", error: "This chat has no organization." });
				return;
			}
			try {
				const res = await uploadChatFile(client, organizationId, { uri: file.uri, name, mimeType: file.mimeType });
				patch(key, { state: "done", fileId: res.id });
			} catch (err) {
				patch(key, { state: "error", error: err instanceof Error ? err.message : "The upload failed." });
			}
		},
		[client, organizationId],
	);

	/** Photos become JPEG (the server does not take HEIC) with the longest side at most 2048. */
	const addPhotos = useCallback(
		async (assets: ImagePickerTypes.ImagePickerAsset[]) => {
			// Loaded on use, so a build without these native modules still starts.
			const { manipulateAsync, SaveFormat } = await import("expo-image-manipulator");
			// Every photo shows (and holds Send) while it converts, not only after.
			const keys = assets.map((a) => {
				const key = `a${++counter.current}`;
				const base = (a.fileName ?? "photo").replace(/\.[^.]+$/, "");
				return { key, a, name: `${base}.jpg` };
			});
			setItems((prev) => [
				...prev,
				...keys.map(({ key, a, name }) => ({
					key,
					uri: a.uri,
					name,
					mimeType: "image/jpeg",
					image: true,
					state: "uploading" as const,
				})),
			]);
			for (const { key, a, name } of keys) {
				try {
					const resize =
						Math.max(a.width, a.height) > MAX_IMAGE_SIDE
							? [{ resize: a.width >= a.height ? { width: MAX_IMAGE_SIDE } : { height: MAX_IMAGE_SIDE } }]
							: [];
					const out = await manipulateAsync(a.uri, resize, { compress: 0.8, format: SaveFormat.JPEG });
					void add({ uri: out.uri, name, mimeType: "image/jpeg", image: true }, key);
				} catch {
					patch(key, { state: "error", error: "The photo could not be read." });
				}
			}
		},
		[add],
	);

	const pick = useCallback(() => {
		const choose = async (index: number) => {
			if (index === 3) return;
			const ImagePicker = await import("expo-image-picker");
			if (index === 0) {
				const res = await ImagePicker.launchImageLibraryAsync({
					mediaTypes: ["images"],
					allowsMultipleSelection: true,
					quality: 1,
					preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
				});
				if (!res.canceled) await addPhotos(res.assets);
			} else if (index === 1) {
				const permission = await ImagePicker.requestCameraPermissionsAsync();
				if (!permission.granted) {
					return Alert.alert("No camera access", "Allow camera access for Coder Code in Settings to take a photo.");
				}
				const res = await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 1 });
				if (!res.canceled) await addPhotos(res.assets);
			} else if (index === 2) {
				const DocumentPicker = await import("expo-document-picker");
				const res = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
				if (res.canceled) return;
				for (const f of res.assets) {
					const mimeType = f.mimeType && f.mimeType !== "application/octet-stream" ? f.mimeType : typeFromName(f.name);
					void add({ uri: f.uri, name: f.name, mimeType, size: f.size, image: mimeType.startsWith("image/") });
				}
			}
		};
		ActionSheetIOS.showActionSheetWithOptions(
			{ options: ["Photo Library", "Take Photo", "Choose File", "Cancel"], cancelButtonIndex: 3 },
			(i) =>
				void choose(i).catch(() =>
					Alert.alert("The file could not be attached", "This build of the app may not include the file pickers yet."),
				),
		);
	}, [add, addPhotos]);

	const remove = useCallback((key: string) => setItems((prev) => prev.filter((i) => i.key !== key)), []);
	/** Removes the chips that were sent (not files added after Send started). */
	const clear = useCallback(
		(keys: readonly string[]) => setItems((prev) => prev.filter((i) => !keys.includes(i.key))),
		[],
	);

	const uploading = items.some((i) => i.state === "uploading");
	const done = items.filter((i) => i.state === "done" && i.fileId);
	const fileIds = done.map((i) => i.fileId!);
	const doneKeys = done.map((i) => i.key);
	return { items, pick, remove, clear, uploading, fileIds, doneKeys, hasErrors: items.some((i) => i.state === "error") };
};
