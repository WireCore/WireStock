import { useEffect, useState } from 'react';

/// A text as it was once nobody typed for a moment: without a copy each search
/// is a request.
export function useDebounced(text: string): string {
	const [settled, setSettled] = useState(text);
	useEffect(() => {
		const timer = setTimeout(() => setSettled(text), 300);
		return () => clearTimeout(timer);
	}, [text]);
	return settled;
}
