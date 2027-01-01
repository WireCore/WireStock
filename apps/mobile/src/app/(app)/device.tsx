import {
	Alert,
	Badge,
	Button,
	EmptyState,
	Spinner,
	Text,
} from '@wirecore/wirelayer-native';
import { router, useLocalSearchParams } from 'expo-router';
import { HandHelping, ScanBarcode } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BookingSheet } from '../../components/booking/BookingSheet';
import { QueueStatus } from '../../components/booking/QueueStatus';
import { IssueSheet } from '../../components/device/IssueSheet';
import { ReturnSheet } from '../../components/device/ReturnSheet';
import { ImageTile } from '../../components/ui/ListRow';
import { PageHeader } from '../../components/ui/PageHeader';
import { t, useLocale } from '../../i18n';
import { todayIn, type Row } from '../../lib/booking';
import { dueOf, useDevice, type ShownAssignment } from '../../lib/devices';
import { isOff } from '../../lib/more';
import { locationPath } from '../../lib/nav';
import { useOnline } from '../../lib/network';
import { canCreate } from '../../lib/products';
import { projectText } from '../../lib/projects';
import { errorText } from '../../lib/resolveCode';
import { useLocations, useSpace } from '../../lib/spaces';
import { dateText } from '../../lib/stock';

const BADGE = {
	available: 'success',
	issued: 'info',
	elsewhere: 'soft',
	gone: 'soft',
} as const;

/// What was there when a button was pressed: a sync must not close the sheet.
type Open =
	| { kind: 'issue' | 'receive' }
	| { kind: 'move'; row: Row }
	| { kind: 'return'; assignment: ShownAssignment };

/// One device: where it is or who has it, and what can be done with it.
export default function DeviceScreen() {
	const locale = useLocale();
	const { spaceId, lotId } = useLocalSearchParams<{
		spaceId: string;
		lotId: string;
	}>();
	const online = useOnline();
	const { bottom } = useSafeAreaInsets();
	const space = useSpace(spaceId).data;
	const locations = useLocations(spaceId).data ?? [];
	const { device, last, there, issuedIn, isPending, error } = useDevice(
		spaceId,
		lotId
	);
	const [sheet, setSheet] = useState<Open>();
	const close = () => setSheet(undefined);
	const writable = canCreate(space);
	const day = (iso: string) =>
		dateText(todayIn(space?.timezone, new Date(iso)), locale);

	const assignment = device?.assignment;
	const row = device?.row;
	const due = dueOf(assignment?.dueOn ?? null, space?.timezone, locale);
	const facts: [string, string | null | undefined | false][] = row
		? [
				[
					t('device.place'),
					locationPath(locations, row.location.id) ??
						row.location.name,
				],
				[t('device.lastWith'), last?.name],
				[t('device.backSince'), last && day(last.at)],
			]
		: assignment
			? [
					[t('device.with'), assignment.person.name],
					[t('device.since'), day(assignment.issuedAt)],
					[
						t('device.due'),
						assignment.dueOn
							? dateText(assignment.dueOn, locale)
							: t('device.noDue'),
					],
					[
						t('project.one'),
						assignment.project && projectText(assignment.project),
					],
					[t('device.note'), assignment.note],
				]
			: [];
	/// Where somebody has to go on.
	const other = there?.spaceId ?? issuedIn?.spaceId;
	const away =
		device?.status === 'elsewhere'
			? t('device.elsewhereText')
			: device?.status === 'issued' && !assignment
				? issuedIn
					? t('device.issuedThere', { name: issuedIn.person.name })
					: t('device.issuedHidden')
				: undefined;

	return (
		<View className="flex-1">
			<PageHeader title={t('device.one')} subtitle={space?.name} />
			<ScrollView
				contentContainerClassName="grow gap-5 px-4 pt-2"
				contentContainerStyle={{ paddingBottom: bottom + 16 }}
			>
				{device && (
					<Pressable
						accessibilityRole="button"
						onPress={() =>
							router.push(
								`/space/${spaceId}/product/${device.product.id}`
							)
						}
						className="flex-row items-center gap-4 active:opacity-60"
					>
						<ImageTile imageUrl={device.product.imageUrl} large />
						<View className="flex-1 items-start gap-1.5">
							<Text
								variant="title"
								className="text-[22px] leading-[26px]"
							>
								{device.product.name}
							</Text>
							<Text className="font-mono text-sm">
								{t('device.serial', { code: device.lot.code })}
							</Text>
							<Badge variant={BADGE[device.status]}>
								{t(`device.${device.status}`)}
							</Badge>
							{due.late && (
								<Badge variant="danger">{due.text}</Badge>
							)}
						</View>
					</Pressable>
				)}
				<QueueStatus spaceId={spaceId} />
				{device?.waiting && (
					<Alert status="info">{t('device.waiting')}</Alert>
				)}
				{facts.some(([, value]) => value) && (
					<View className="rounded-[14px] border border-line px-4">
						{facts.map(
							([label, value], i) =>
								!!value && (
									<View
										key={label}
										accessible
										className={`min-h-12 flex-row flex-wrap items-center justify-between gap-x-4 py-2 ${i ? 'border-t border-line' : ''}`}
									>
										<Text variant="muted">{label}</Text>
										<Text className="shrink">{value}</Text>
									</View>
								)
						)}
					</View>
				)}
				{row && writable && (
					<View className="flex-row gap-2">
						{!isOff(space, 'assignments') && (
							<Button
								size="lg"
								className="flex-1"
								leadingIcon={HandHelping}
								onPress={() => setSheet({ kind: 'issue' })}
							>
								{t('device.issue')}
							</Button>
						)}
						<Button
							variant="outline"
							size="lg"
							className="flex-1"
							onPress={() => setSheet({ kind: 'move', row })}
						>
							{t('booking.move')}
						</Button>
					</View>
				)}
				{assignment && writable && (
					<Button
						size="lg"
						block
						onPress={() => setSheet({ kind: 'return', assignment })}
					>
						{t('device.return')}
					</Button>
				)}
				{away && (
					<Alert
						status="info"
						actions={
							other && (
								<Button
									variant="outline"
									className="min-h-11 self-start"
									onPress={() =>
										router.replace({
											pathname: '/device',
											params: {
												spaceId: other,
												lotId: device!.lot.id,
											},
										})
									}
								>
									{t('device.openThere')}
								</Button>
							)
						}
					>
						{away}
					</Alert>
				)}
				{device?.status === 'gone' && (
					<Alert
						status="warn"
						actions={
							writable &&
							!device.waiting && (
								<Button
									variant="outline"
									className="min-h-11 self-start"
									onPress={() =>
										setSheet({ kind: 'receive' })
									}
								>
									{t('device.receiveAgain')}
								</Button>
							)
						}
					>
						{[
							t('device.goneText'),
							!online && t('device.goneOffline'),
						]
							.filter(Boolean)
							.join(' ')}
					</Alert>
				)}
				{!device &&
					(isPending ? (
						<Spinner />
					) : error ? (
						<Alert status="danger" title={t('device.error')}>
							{errorText(error)}
						</Alert>
					) : (
						<EmptyState
							className="flex-1 justify-center"
							icon={ScanBarcode}
							headingLevel={2}
							title={t(online ? 'device.unknown' : 'net.offline')}
							description={t(
								online
									? 'device.unknownText'
									: 'net.neverLoaded'
							)}
						/>
					))}
			</ScrollView>
			{sheet?.kind === 'issue' && device && (
				<IssueSheet spaceId={spaceId} device={device} onClose={close} />
			)}
			{sheet?.kind === 'return' && (
				<ReturnSheet
					spaceId={spaceId}
					assignment={sheet.assignment}
					onClose={close}
				/>
			)}
			{device &&
				(sheet?.kind === 'move' || sheet?.kind === 'receive') && (
					<BookingSheet
						spaceId={spaceId}
						kind={sheet.kind}
						product={device.product}
						{...(sheet.kind === 'move'
							? {
									row: sheet.row,
									device: {
										id: device.lot.id,
										code: device.lot.code,
									},
								}
							: { serials: [device.lot.code] })}
						locations={locations}
						onClose={close}
					/>
				)}
		</View>
	);
}
