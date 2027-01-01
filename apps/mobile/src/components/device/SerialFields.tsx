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
import { useMemo, useRef, useState } from 'react';
import { Vibration, View } from 'react-native';
import { t } from '../../i18n';
import { useCopy, type CopyProduct } from '../../lib/copy';
import { addSerials, takenSerials } from '../../lib/devices';
import { readSerial, type Source } from '../../lib/labels';
import { asksSerials } from '../../lib/lots';
import { useQueue } from '../../lib/queue';
import { codeGuard } from '../../lib/resolveCode';
import { useSpace } from '../../lib/spaces';
import { Scanner } from '../scan/Scanner';

type Product = { id: string; tracking?: CopyProduct['tracking'] };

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
	const [text, setText] = useState('');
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
	function add(more: string) {
		const { list, problem } = addSerials(now.current, more);
		keep(list);
		setNote(problem);
		return { list, problem };
	}
	return {
		spaceId,
		/// Whether the product has numbers here.
		asked,
		off: asked && !!space && !on,
		without,
		setWithout,
		/// Whether the list is the amount.
		active: asked && !without,
		codes,
		text,
		setText,
		note,
		setNote,
		add,
		remove: (code: string) => {
			setNote(undefined);
			keep(now.current.filter((c) => c !== code));
		},
		/// Why it cannot be booked like this.
		problem: note ?? problemOf(codes, taken),
		/// The list with what is still in the field; undefined when it cannot be
		/// booked. `some`: an empty one will do for now.
		take: (some = false): string[] | undefined => {
			const { list, problem } = add(text);
			if (problem) return undefined;
			setText('');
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
		spaceId,
		off,
		without,
		setWithout,
		codes,
		text,
		setText,
		note,
		setNote,
		add,
		remove,
	},
}: {
	serials: ReturnType<typeof useSerials>;
}) {
	const [scanning, setScanning] = useState(false);
	const guard = useRef(codeGuard()).current;
	function onCamera(raw: string, source: Source) {
		if (!guard(raw)) return;
		const read = readSerial(spaceId, raw, source);
		const problem =
			read.problem === undefined ? add(read.code).problem : read.problem;
		setNote(problem);
		// As in the scan mode: a refused one feels different.
		Vibration.vibrate(problem ? [0, 60, 80, 60] : 60);
	}
	function enter() {
		if (!text.trim()) return;
		const { list, problem } = add(text);
		// Left to be corrected when nothing of it was taken.
		if (!problem || list !== codes) setText('');
	}
	return (
		<>
			{!without && (
				<View className="gap-3">
					<View className="flex-row justify-between gap-3">
						<Text variant="label" role="heading">
							{t('serials.title')}
						</Text>
						<Text variant="muted" accessibilityLiveRegion="polite">
							{codes.length === 1
								? t('serials.countOne')
								: t('serials.count', {
										count: String(codes.length),
									})}
						</Text>
					</View>
					{off && <Alert status="warn">{t('serials.off')}</Alert>}
					{scanning && <Scanner compact onCode={onCamera} />}
					<Button
						variant="outline"
						className="min-h-11 self-start"
						onPress={() => setScanning(!scanning)}
					>
						{t(scanning ? 'serials.stop' : 'serials.scan')}
					</Button>
					<Field
						label={t('serials.type')}
						helperText={t('serials.help')}
					>
						<Input
							value={text}
							onChangeText={setText}
							autoCapitalize="none"
							autoCorrect={false}
							submitBehavior="submit"
							onSubmitEditing={enter}
							size="lg"
							mono
						/>
					</Field>
					<Button
						variant="outline"
						className="min-h-11 self-start"
						disabled={!text.trim()}
						onPress={enter}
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
							<Text className="flex-1 font-mono">{code}</Text>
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
