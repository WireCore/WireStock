import {
	Alert,
	Button,
	Drawer,
	type DrawerProps,
} from '@wirecore/wirelayer-native';
import { createContext, useContext, useEffect, useState } from 'react';
import { AccessibilityInfo, Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { t } from '../../i18n';

/// Tells the page around how many sheets are open: one that has to close
/// (`ModulePage`) waits, so that nothing typed is lost without a word.
export const OpenSheets = createContext<((by: 1 | -1) => void) | undefined>(
	undefined
);

/// What a press on the button found: an error, or a question.
export type SheetNotice = { status: 'warn' | 'danger'; text: string };

/// The notice above the buttons, read out when it appears. A long list of batches
/// must not push the buttons out.
export function NoticeBox({ notice }: { notice: SheetNotice | undefined }) {
	const said = notice?.text;
	useEffect(() => {
		if (said) AccessibilityInfo.announceForAccessibility(said);
	}, [said]);
	return (
		notice && (
			<ScrollView style={{ flexGrow: 0, maxHeight: 128 }}>
				<Alert status={notice.status}>{notice.text}</Alert>
			</ScrollView>
		)
	);
}

/// WireLayer's Drawer, kept clear of the Android navigation bar: the app draws
/// edge to edge and the bottom sheet has no inset of its own. The inset goes
/// below the footer, else below the body. `notice` stands above the footer, in
/// sight wherever the body is scrolled to, and is read out when it appears.
/// `unsaved`: what would be lost; back, X and a tap outside ask first then. Needs
/// a footer.
/// shortcut: Android only; on iOS the sheet keeps its 24pt bottom padding
/// against the 34pt home indicator, check with the iOS build.
export function Sheet({
	footer: ownFooter,
	notice: ownNotice,
	unsaved,
	children,
	...rest
}: DrawerProps & { notice?: SheetNotice; unsaved?: string }) {
	const count = useContext(OpenSheets);
	const { open, onOpenChange } = rest;
	const [leaving, setLeaving] = useState(false);
	// What was to be lost is gone: the next time it asks anew.
	if (leaving && !unsaved) setLeaving(false);
	const asks = leaving && !!unsaved;
	const props = {
		...rest,
		onOpenChange: (next: boolean) =>
			!next && unsaved ? setLeaving(true) : onOpenChange(next),
	};
	const notice: SheetNotice | undefined = asks
		? { status: 'warn', text: unsaved }
		: ownNotice;
	const footer = asks ? (
		<>
			<Button
				variant="outline"
				size="lg"
				className="h-auto min-h-12 flex-1 py-2"
				onPress={() => onOpenChange(false)}
			>
				{t('booking.discard')}
			</Button>
			<Button
				size="lg"
				className="h-auto min-h-12 flex-1 py-2"
				onPress={() => setLeaving(false)}
			>
				{t('sheet.stay')}
			</Button>
		</>
	) : (
		ownFooter
	);
	useEffect(() => {
		if (!open || !count) return;
		count(1);
		return () => count(-1);
	}, [open, count]);
	const inset = useSafeAreaInsets().bottom;
	const bottom = Platform.OS === 'android' ? inset : 0;
	return footer ? (
		<Drawer
			{...props}
			footer={
				<View
					className="w-full gap-3"
					style={{ paddingBottom: bottom }}
				>
					<NoticeBox notice={notice} />
					{/* A row like the Drawer's own footer, so `flex-1` buttons
					keep their width. */}
					<View className="flex-row gap-2">{footer}</View>
				</View>
			}
		>
			{children}
		</Drawer>
	) : (
		<Drawer {...props}>
			{children}
			<View style={{ height: bottom }} />
		</Drawer>
	);
}
