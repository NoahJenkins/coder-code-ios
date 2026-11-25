import { Image } from "expo-image";
import { SymbolView } from "expo-symbols";
import * as WebBrowser from "expo-web-browser";
import { useEffect, useState } from "react";
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { chatFileURL, getChatFileDownloadURL } from "@/api/chats";
import { useClient } from "@/auth/session";
import { type AttachmentRef, isRasterImage } from "@/chat/attachments";
import type { PendingAttachment } from "@/chat/useAttachments";
import { colors, space } from "@/theme";

/** The session's access token, for image requests that need the header. */
const useAccessToken = () => {
	const client = useClient();
	const [token, setToken] = useState<string | null>(null);
	useEffect(() => {
		let live = true;
		void client.getAccessToken().then((t) => {
			if (live) setToken(t);
		});
		return () => {
			live = false;
		};
	}, [client]);
	return token;
};

function Lightbox({ source, onClose }: { source: object | null; onClose: () => void }) {
	return (
		<Modal visible={!!source} animationType="fade" presentationStyle="fullScreen" onRequestClose={onClose}>
			<SafeAreaView style={styles.lightbox}>
				<Pressable onPress={onClose} style={styles.close} accessibilityRole="button" accessibilityLabel="Close">
					<SymbolView name="xmark" size={20} weight="semibold" tintColor="white" />
				</Pressable>
				{source ? (
					<ScrollView
						contentContainerStyle={styles.zoom}
						maximumZoomScale={4}
						minimumZoomScale={1}
						centerContent
						showsHorizontalScrollIndicator={false}
						showsVerticalScrollIndicator={false}
					>
						<Image source={source} style={styles.full} contentFit="contain" accessibilityIgnoresInvertColors />
					</ScrollView>
				) : null}
			</SafeAreaView>
		</Modal>
	);
}

/** The attachments of a sent message: image thumbnails (tap to enlarge) and file cards (tap to open). */
export function MessageAttachments({ files }: { files: readonly AttachmentRef[] }) {
	const client = useClient();
	const token = useAccessToken();
	const [open, setOpen] = useState<object | null>(null);
	if (files.length === 0) return null;
	const sourceOf = (f: AttachmentRef) =>
		f.data
			? { uri: `data:${f.mediaType};base64,${f.data}` }
			: { uri: chatFileURL(client, f.fileId), headers: token ? { Authorization: `Bearer ${token}` } : undefined };
	const openFile = async (f: AttachmentRef) => {
		try {
			const res = await getChatFileDownloadURL(client, f.fileId);
			await WebBrowser.openBrowserAsync(new URL(res.url, client.baseURL).toString());
		} catch (err) {
			Alert.alert("The file did not open", err instanceof Error ? err.message : "It may have expired.");
		}
	};
	return (
		<View style={styles.list}>
			{files.map((f, i) =>
				isRasterImage(f.mediaType) && (f.data || token) ? (
					<Pressable
						key={`${f.fileId}-${i}`}
						onPress={() => setOpen(sourceOf(f))}
						accessibilityRole="imagebutton"
						accessibilityLabel={`Image ${f.name}`}
						accessibilityHint="Opens the image"
					>
						<Image source={sourceOf(f)} style={styles.thumb} contentFit="cover" accessibilityIgnoresInvertColors />
					</Pressable>
				) : (
					<Pressable
						key={`${f.fileId}-${i}`}
						onPress={() => (f.fileId ? void openFile(f) : undefined)}
						style={({ pressed }) => [styles.file, pressed && styles.pressed]}
						accessibilityRole="button"
						accessibilityLabel={`File ${f.name}`}
					>
						<SymbolView name="doc" size={18} tintColor={colors.secondaryLabel} />
						<Text style={styles.fileName} numberOfLines={1}>
							{f.name}
						</Text>
					</Pressable>
				),
			)}
			<Lightbox source={open} onClose={() => setOpen(null)} />
		</View>
	);
}

/** The files of the next message, above the message box. */
export function PendingAttachments({
	items,
	onRemove,
}: {
	items: readonly PendingAttachment[];
	onRemove: (key: string) => void;
}) {
	if (items.length === 0) return null;
	return (
		<ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pending}>
			{items.map((a) => (
				<View key={a.key} style={[styles.chip, a.state === "error" && styles.chipError]}>
					{a.image ? (
						<Image source={{ uri: a.uri }} style={styles.chipThumb} contentFit="cover" accessibilityIgnoresInvertColors />
					) : (
						<SymbolView name="doc" size={18} tintColor={colors.secondaryLabel} />
					)}
					<View style={styles.chipText}>
						<Text style={styles.chipName} numberOfLines={1}>
							{a.name}
						</Text>
						{a.state === "error" ? (
							<Text style={styles.chipErrorText} numberOfLines={2}>
								{a.error}
							</Text>
						) : null}
					</View>
					{a.state === "uploading" ? <ActivityIndicator size="small" /> : null}
					<Pressable
						onPress={() => onRemove(a.key)}
						hitSlop={8}
						accessibilityRole="button"
						accessibilityLabel={`Remove ${a.name}`}
					>
						<SymbolView name="xmark.circle.fill" size={18} tintColor={colors.tertiaryLabel} />
					</Pressable>
				</View>
			))}
		</ScrollView>
	);
}

const styles = StyleSheet.create({
	list: { flexDirection: "row", flexWrap: "wrap", gap: space.sm, justifyContent: "flex-end" },
	thumb: { width: 120, height: 120, borderRadius: 10, backgroundColor: colors.fill },
	file: {
		flexDirection: "row",
		alignItems: "center",
		gap: space.sm,
		maxWidth: 260,
		minHeight: 44,
		paddingHorizontal: space.md,
		borderRadius: 10,
		backgroundColor: colors.secondaryBackground,
	},
	fileName: { flexShrink: 1, fontSize: 15, color: colors.label },
	pressed: { opacity: 0.6 },
	lightbox: { flex: 1, backgroundColor: "black" },
	close: { position: "absolute", top: 56, right: 20, zIndex: 1, minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
	zoom: { flexGrow: 1, justifyContent: "center" },
	full: { width: "100%", height: "100%", minHeight: 300 },
	pending: { gap: space.sm, paddingVertical: space.xs },
	chip: {
		flexDirection: "row",
		alignItems: "center",
		gap: space.sm,
		maxWidth: 240,
		minHeight: 44,
		paddingHorizontal: space.sm,
		borderRadius: 10,
		backgroundColor: colors.secondaryBackground,
	},
	chipError: { borderWidth: 1, borderColor: colors.danger },
	chipThumb: { width: 32, height: 32, borderRadius: 6 },
	chipText: { flexShrink: 1 },
	chipName: { fontSize: 14, color: colors.label },
	chipErrorText: { fontSize: 12, color: colors.danger },
});
