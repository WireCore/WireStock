/// One address, short enough for its column.
export const isEmail = (text: string) =>
	text.length <= 255 && /^[^\s@]+@[^\s@]+$/.test(text);
