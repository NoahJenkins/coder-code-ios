import { memo } from "react";
import { useColorScheme, View } from "react-native";
import { useMarkdown } from "react-native-marked";

import { colors, fonts, space } from "@/theme";

/** Markdown in the app's text style (chat text, plans, notifications). */
export const MarkdownText = memo(function MarkdownText({ text }: { text: string }) {
	const scheme = useColorScheme();
	const elements = useMarkdown(text, {
		colorScheme: scheme ?? undefined,
		styles: {
			text: { fontSize: 17, lineHeight: 24, color: colors.label },
			paragraph: { paddingVertical: 3 },
			code: { backgroundColor: colors.secondaryBackground, borderRadius: 8, padding: space.md },
			codespan: { fontFamily: fonts.mono, fontSize: 15, backgroundColor: colors.tertiaryFill },
			link: { color: colors.tint },
		},
	});
	return <View>{elements}</View>;
});
