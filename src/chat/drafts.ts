/**
 * Unsent composer text per chat. It lives outside React state so a draft
 * survives a screen remount, for example when the device folds or unfolds.
 */
const drafts = new Map<string, string>();

export const getDraft = (chatId: string): string => drafts.get(chatId) ?? "";

export const setDraft = (chatId: string, text: string): void => {
	if (text) drafts.set(chatId, text);
	else drafts.delete(chatId);
};
