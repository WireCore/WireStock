import { Alert, Button, Text } from '@wirecore/wirelayer-native';
import { useNavigation } from 'expo-router';
import { Keyboard, ScanBarcode } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Vibration, View } from 'react-native';
import { t } from '../../i18n';
import type { Notice, Source } from '../../lib/labels';
import { useOnline } from '../../lib/network';
import { findArticle } from '../../lib/receipts';
import { codeGuard, type codeHandover } from '../../lib/resolveCode';
import { CodeEntry } from '../scan/CodeEntry';
import { Scanner } from '../scan/Scanner';

/// A scan that leads nowhere feels different, as in the scan mode.
const REFUSED = [0, 60, 80, 60];

/// Finds an article by the camera or a typed code, one after the other.
export function ArticleScan({
	spaceId,
	paused = false,
	seen,
	onFound,
}: {
	spaceId: string;
	/// A sheet is open, which may have a camera of its own: there is one at a time.
	paused?: boolean;
	/// What was read for that sheet.
	seen?: ReturnType<typeof codeHandover>;
	/// Without a product nobody knows the code. Says why it leads nowhere.
	onFound: (found: {
		code: string;
		product?: { id: string; name: string };
	}) => Notice | undefined;
}) {
	const online = useOnline();
	const navigation = useNavigation();
	const [typing, setTyping] = useState(false);
	const [busy, setBusy] = useState(false);
	const [notice, setNotice] = useState<Notice>();
	const guard = useRef(codeGuard()).current;
	// Set synchronously: the camera fires faster than state updates.
	const working = useRef(false);
	// For the answer of a scan: the person may have gone on by hand.
	const waits = useRef(false);
	useEffect(() => {
		waits.current = !paused;
		return () => void (waits.current = false);
	}, [paused]);

	/// Whether it was a hit.
	async function scan(content: string, source: Source): Promise<boolean> {
		if (!content.trim() || working.current) return false;
		working.current = true;
		setBusy(true);
		setNotice(undefined);
		const found = await findArticle(spaceId, content, source, online);
		working.current = false;
		setBusy(false);
		if (!waits.current || !navigation.isFocused()) return false;
		const problem = found.notice ?? onFound(found);
		setNotice(problem);
		Vibration.vibrate(problem ? REFUSED : 60);
		return !problem;
	}

	return (
		<View className="gap-2 pb-2">
			{typing ? (
				<View className="px-4">
					<CodeEntry
						busy={busy}
						many
						action="scan.lookup"
						onCode={(code) => scan(code, 'typed')}
					/>
				</View>
			) : paused ? (
				<View className="h-48 bg-bg-2" />
			) : (
				<Scanner
					compact
					onCode={(code, source) => {
						// The guard first: it has to see every report.
						if (!guard(code) || seen?.has(code)) return;
						void scan(code, source);
					}}
				/>
			)}
			<View className="min-h-11 flex-row items-center gap-2 px-4">
				<Text
					variant="muted"
					className="flex-1"
					accessibilityLiveRegion="polite"
				>
					{t(busy ? 'scan.looking' : 'scan.hint')}
				</Text>
				<Button
					variant="text"
					className="min-h-11"
					leadingIcon={typing ? ScanBarcode : Keyboard}
					onPress={() => setTyping(!typing)}
				>
					{t(typing ? 'scanMode.camera' : 'scan.manual')}
				</Button>
			</View>
			{notice && (
				<View className="px-4" accessibilityLiveRegion="polite">
					<Alert
						status="warn"
						title={notice.title && t(notice.title)}
					>
						{notice.text}
					</Alert>
				</View>
			)}
		</View>
	);
}
