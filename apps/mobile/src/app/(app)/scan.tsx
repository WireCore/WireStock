import { Alert, Button } from '@wirecore/wirelayer-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Vibration, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CodeEntry } from '../../components/scan/CodeEntry';
import { MoveSheet } from '../../components/scan/MoveSheet';
import { PlaceSheet, ProductSpaces } from '../../components/scan/PlaceSheet';
import { Scanner } from '../../components/scan/Scanner';
import { PageHeader } from '../../components/ui/PageHeader';
import { t, useLocale } from '../../i18n';
import { openedSpace } from '../../lib/copySync';
import {
	placeText,
	readIn,
	readingNotice,
	resolveLabel,
	targetNotice,
	type LabelledPlace,
	type LabelTarget,
	type Notice,
	type Reading,
} from '../../lib/labels';
import { useOnline } from '../../lib/network';
import { moveProblem } from '../../lib/places';
import { canCreate } from '../../lib/products';
import {
	codeGuard,
	errorText,
	resolveCode,
	scanNotice,
	type Resolved,
} from '../../lib/resolveCode';
import { useScanList } from '../../lib/scanList';
import { useSpace } from '../../lib/spaces';

type Open =
	| { kind: 'place'; place: LabelledPlace; switched: boolean }
	| { kind: 'spaces'; target: Extract<LabelTarget, { kind: 'product' }> }
	| { kind: 'move'; container: LabelledPlace; target: LabelledPlace };

/// Scans one code or label and opens what it stands for. After "umziehen" on a
/// container it waits for the label of the target instead.
export default function ScanScreen() {
	useLocale();
	const { spaceId } = useLocalSearchParams<{ spaceId: string }>();
	const online = useOnline();
	const space = useSpace(spaceId).data;
	const waiting = useScanList(spaceId).lines.length;
	const [busy, setBusy] = useState(false);
	const { bottom } = useSafeAreaInsets();
	const [message, setMessage] = useState<Notice & { done?: true }>();
	const [sheet, setSheet] = useState<Open>();
	/// The container that waits for its target.
	const [moving, setMoving] = useState<LabelledPlace>();
	const guard = useRef(codeGuard()).current;
	// Set synchronously: the camera fires faster than state updates.
	const working = useRef(false);

	async function lookup(raw: string) {
		if (!raw.trim() || working.current) return;
		working.current = true;
		setBusy(true);
		setMessage(undefined);
		try {
			await open(readIn(spaceId, raw));
		} catch (error) {
			setMessage({ text: errorText(error) });
		} finally {
			working.current = false;
			setBusy(false);
		}
	}

	async function open(reading: Reading) {
		if (reading.kind === 'foreign' || reading.kind === 'other')
			return setMessage(readingNotice(reading));
		if (reading.kind === 'label') {
			const target = await resolveLabel(spaceId, reading.label, online);
			if (target.kind === 'offline' || target.kind === 'unknown')
				return setMessage(targetNotice(target));
			if (moving) return openTarget(moving, target);
			return target.kind === 'place'
				? openPlace(target.place)
				: openProduct(target);
		}
		if (moving) return setMessage({ text: t('label.targetMissing') });
		openCode(
			await resolveCode(spaceId, reading.code, online),
			reading.code
		);
	}

	function openPlace(place: LabelledPlace) {
		const switched = place.spaceId !== spaceId;
		if (switched) {
			router.setParams({ spaceId: place.spaceId });
			openedSpace(place.spaceId);
		}
		setSheet({ kind: 'place', place, switched });
	}

	function openProduct(target: Extract<LabelTarget, { kind: 'product' }>) {
		if (target.spaces[0]?.id !== spaceId)
			return setSheet({ kind: 'spaces', target });
		router.replace(`/space/${spaceId}/product/${target.product.id}`);
	}

	function openTarget(container: LabelledPlace, target: LabelTarget) {
		if (target.kind !== 'place')
			return setMessage({ text: t('label.targetMissing') });
		const { place } = target;
		const problem = moveProblem(container, place);
		if (problem)
			return setMessage({
				text: t(`label.move.${problem}`, {
					name: container.name,
					target: place.name,
				}),
			});
		setSheet({ kind: 'move', container, target: place });
	}

	function openCode(found: Resolved, code: string) {
		if (found.kind === 'product')
			return router.replace({
				pathname: '/space/[id]/product/[productId]',
				params: {
					id: spaceId,
					productId: found.product.id,
					// The code of a pack: the sheets start with its unit.
					...(found.unit && { unitId: found.unit.id }),
				},
			});
		const notice = scanNotice(found, space);
		if (notice) return setMessage({ ...notice, text: t(notice.text) });
		router.replace({
			pathname: '/new-product',
			params: {
				spaceId,
				code,
				...(found.kind === 'suggestion' && {
					name: found.wcpd.name,
					wcpdProductId: found.wcpd.wcpdProductId,
				}),
			},
		});
	}

	function onCamera(code: string) {
		// The guard first: it has to see every report.
		if (!guard(code) || working.current || sheet) return;
		Vibration.vibrate(60);
		void lookup(code);
	}

	const close = () => setSheet(undefined);
	return (
		// Full screen without a stack header: the padding lifts the code entry
		// exactly above the keyboard.
		<KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
			<PageHeader
				title={t(moving ? 'label.moveTitle' : 'scan.title')}
				subtitle={space?.name}
				actions={
					!moving &&
					canCreate(space) && (
						<Button
							variant="outline"
							className="min-h-11"
							onPress={() =>
								router.replace({
									pathname: '/scan-mode',
									params: { spaceId },
								})
							}
						>
							{waiting
								? `${t('scanMode.title')} (${waiting})`
								: t('scanMode.title')}
						</Button>
					)
				}
			/>
			<Scanner onCode={onCamera} />
			{(message || moving) && (
				<View className="gap-2 px-4 pb-3">
					{message && (
						<Alert
							status={message.done ? 'success' : 'warn'}
							title={message.title && t(message.title)}
							actions={
								message.toStock &&
								!moving && (
									<Button
										variant="outline"
										className="min-h-11 self-start"
										onPress={() =>
											router.dismissTo(
												`/space/${spaceId}`
											)
										}
									>
										{t('scan.toStock')}
									</Button>
								)
							}
						>
							{message.text}
						</Alert>
					)}
					{moving && (
						<Alert
							status="info"
							actions={
								<Button
									variant="outline"
									className="min-h-11 self-start"
									onPress={() => {
										setMoving(undefined);
										setMessage(undefined);
									}}
								>
									{t('settings.unsentCancel')}
								</Button>
							}
						>
							{t('label.scanTarget', { name: moving.name })}
						</Alert>
					)}
				</View>
			)}
			<View
				className="rounded-t-[20px] border-t border-line-2 bg-card px-4 pt-5"
				style={{ paddingBottom: bottom + 20 }}
			>
				<CodeEntry busy={busy} onCode={(code) => void lookup(code)} />
			</View>
			{sheet?.kind === 'place' && (
				<PlaceSheet
					place={sheet.place}
					switched={sheet.switched}
					onMove={() => {
						setMoving(sheet.place);
						close();
					}}
					onClose={close}
				/>
			)}
			{sheet?.kind === 'spaces' && (
				<ProductSpaces target={sheet.target} onClose={close} />
			)}
			{sheet?.kind === 'move' && (
				<MoveSheet
					container={sheet.container}
					target={sheet.target}
					onMoved={() => {
						setMoving(undefined);
						setMessage({
							done: true,
							text: t('label.moved', {
								name: sheet.container.name,
								target: placeText(sheet.target),
							}),
						});
						close();
					}}
					onOther={close}
					onClose={close}
				/>
			)}
		</KeyboardAvoidingView>
	);
}
