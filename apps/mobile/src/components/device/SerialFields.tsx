import {
	Alert,
	Button,
	Field,
	IconButton,
	Input,
	Switch,
	Text,
} from '@wirecore/wirelayer-native';
import { X } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { t } from '../../i18n';
import { useCopy, type CopyProduct } from '../../lib/copy';
import { syncSpace } from '../../lib/copySync';
import { addSerials, splitCodes, takenSerials } from '../../lib/devices';
import { useEntry } from '../../lib/entry';
import { readSerial, typedSerials, type Source } from '../../lib/labels';
import { asksSerials } from '../../lib/lots';
import { useQueue } from '../../lib/queue';
import { useSpace } from '../../lib/spaces';
import { ScanView } from '../scan/ScanView';

type Product = {
	id: string;
	name?: string;
	tracking?: CopyProduct['tracking'];
	/// With those of its packs: none of them is a serial number.
	codes?: string[];
};

/// The serial numbers of a receipt, one for each device. What was entered stays
/// when the module goes off meanwhile. `initial`: an empty list where they are
/// asked for, null when somebody chose to go without.
export function useSerials(
	spaceId: string,
	product: Product | null | undefined,
	initial: string[] | null = []
) {
	const space = useSpace(spaceId).data;
	const version = useCopy(spaceId)?.version;
	const queue = useQueue();
	const [codes, setCodes] = useState(initial ?? []);
	// The camera may report two codes before the list is drawn anew.
	const now = useRef(codes);
	const keep = (list: string[]) => {
		now.current = list;
		setCodes(list);
	};
	const entry = useEntry();
	const { text } = entry;
	const [without, setWithout] = useState(initial === null);
	/// Why the last one was not taken.
	const [note, setNote] = useState<string>();
	const on = !!product && asksSerials(space, product);
	const asked = !!product && (on || codes.length > 0);
	const productId = product?.id;
	const taken = useMemo(
		() => takenSerials(spaceId, productId ?? '', codes),
		// eslint-disable-next-line react-hooks/exhaustive-deps -- read anew when the copy or what waits changed
		[spaceId, productId, codes, version, queue]
	);
	// The copy may be old: then it corrects itself.
	const refused = [...taken.inStock, ...taken.issued].join('\n');
	useEffect(() => {
		if (refused) void syncSpace(spaceId);
	}, [refused, spaceId]);
	const problemOf = (
		list: string[],
		{ inStock, issued }: ReturnType<typeof takenSerials>
	) =>
		inStock.length
			? t('serials.inStock', { codes: inStock.join(', ') })
			: issued.length
				? t('serials.issued', { codes: issued.join(', ') })
				: list.length
					? undefined
					: t('serials.missing');
	function add(more: string[]) {
		const added = addSerials(now.current, more);
		keep(added.list);
		setNote(added.problem);
		return added;
	}
	/// What was typed, also by a hand scanner. A paste without room stays; a single
	/// one does not, as the next scan would join it.
	function enter(typed: string) {
		const { codes, problem } = typedSerials(
			spaceId,
			typed,
			product ?? undefined
		);
		const added = add(codes);
		if (added.full && splitCodes(typed).length > 1) entry.giveBack(typed);
		if (added.problem || !problem) return added;
		setNote(problem);
		return { ...added, problem };
	}
	return {
		taken,
		/// Whether closing would lose a number.
		changed:
			asked &&
			(!!text.trim() || codes.join('\n') !== (initial ?? []).join('\n')),
		/// One scan is one number. Says why it is not taken, or cannot stay.
		scan: (raw: string, source: Source): string | undefined => {
			const read = readSerial(spaceId, raw, source, product ?? undefined);
			if (read.problem !== undefined) return read.problem;
			return (
				add([read.code]).problem ??
				problemOf(
					[read.code],
					takenSerials(spaceId, productId!, [read.code])
				)
			);
		},
		/// Whether the product has numbers here.
		asked,
		off: asked && !!space && !on,
		without,
		setWithout,
		/// Whether the list is the amount.
		active: asked && !without,
		codes,
		field: entry,
		note,
		enter,
		remove: (code: string) => {
			setNote(undefined);
			keep(now.current.filter((c) => c !== code));
		},
		/// Why it cannot be booked like this.
		problem: note ?? problemOf(codes, taken),
		/// The list with what is still in the field; undefined when it cannot be
		/// booked. `some`: an empty one will do for now.
		take: (some = false): string[] | undefined => {
			const { list, problem } = enter(entry.take());
			if (problem) return undefined;
			return (some && !list.length) ||
				!problemOf(list, takenSerials(spaceId, productId!, list))
				? list
				: undefined;
		},
	};
}

/// Scans or types the numbers one after the other.
export function SerialFields({
	serials: {
		off,
		without,
		setWithout,
		codes,
		field,
		note,
		taken,
		enter,
		scan,
		remove,
	},
	onRead,
}: {
	serials: ReturnType<typeof useSerials>;
	/// A code that the camera read, whatever became of it.
	onRead?: (code: string) => void;
}) {
	const [scanning, setScanning] = useState(false);
	const count =
		codes.length === 1
			? t('serials.countOne')
			: t('serials.count', { count: String(codes.length) });
	return (
		<>
			{!without && (
				<View className="gap-3">
					<View className="flex-row justify-between gap-3">
						<Text variant="label" role="heading">
							{t('serials.title')}
						</Text>
						<Text variant="muted" accessibilityLiveRegion="polite">
							{count}
						</Text>
					</View>
					{off && <Alert status="warn">{t('serials.off')}</Alert>}
					{scanning && (
						<ScanView
							title={t('serials.title')}
							status={count}
							onCode={(raw, source) => {
								onRead?.(raw);
								return scan(raw, source);
							}}
							onClose={() => setScanning(false)}
						/>
					)}
					<Button
						variant="outline"
						className="min-h-11 self-start"
						onPress={() => setScanning(true)}
					>
						{t('serials.scan')}
					</Button>
					<Field
						label={t('serials.type')}
						helperText={t('serials.help')}
					>
						<Input
							value={field.value}
							onChangeText={field.change}
							autoCapitalize="none"
							autoCorrect={false}
							submitBehavior="submit"
							// Also when it is not taken the field is emptied, which the
							// note says with the number: the next one comes right
							// behind it.
							onSubmitEditing={({ nativeEvent }) => {
								const typed = field.submit(nativeEvent.text);
								if (typed.trim()) enter(typed);
							}}
							size="lg"
							mono
						/>
					</Field>
					<Button
						variant="outline"
						className="min-h-11 self-start"
						disabled={!field.text.trim()}
						onPress={() => enter(field.take())}
					>
						{t('serials.add')}
					</Button>
					{!!note && <Alert status="warn">{note}</Alert>}
					{/* The last one on top, where it is in sight. */}
					{[...codes].reverse().map((code) => (
						<View
							key={code}
							className="min-h-12 flex-row items-center gap-3 border-b border-line"
						>
							<View className="flex-1">
								<Text className="font-mono">{code}</Text>
								{(taken.inStock.includes(code) ||
									taken.issued.includes(code)) && (
									<Text className="text-[13px] text-danger">
										{t(
											taken.issued.includes(code)
												? 'serials.isIssued'
												: 'serials.isInStock'
										)}
									</Text>
								)}
							</View>
							<IconButton
								icon={X}
								label={t('serials.remove', { code })}
								variant="text"
								size="lg"
								onPress={() => remove(code)}
							/>
						</View>
					))}
				</View>
			)}
			<Switch
				checked={without}
				onCheckedChange={setWithout}
				description={t('serials.withoutText')}
			>
				{t('serials.without')}
			</Switch>
		</>
	);
}
