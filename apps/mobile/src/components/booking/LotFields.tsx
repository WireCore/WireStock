import { Button, Combobox, Field } from '@wirecore/wirelayer-native';
import { useMemo, useState } from 'react';
import { t, useLocale } from '../../i18n';
import { copyLots, useCopy, type CopyProduct } from '../../lib/copy';
import {
	asksLot,
	codeItems,
	dateConflict,
	lotByCode,
	withCode,
	withDate,
	type LotEntry,
} from '../../lib/lots';
import { useSpace } from '../../lib/spaces';
import { dateText } from '../../lib/stock';
import { DateField } from './DateField';

/// As the server takes a code.
const MAX_CODE = 64;

/// The batch and the best-before date of a receipt. The batch is asked for a
/// product tracked by batch while the module is on; one typed before it went off
/// stays in sight.
export function useLot(
	spaceId: string,
	product:
		{ id: string; tracking?: CopyProduct['tracking'] } | null | undefined,
	initial: LotEntry
) {
	const [entry, setEntry] = useState(initial);
	const [held, setHeld] = useState(!!initial.code);
	const locale = useLocale();
	const space = useSpace(spaceId).data;
	const copied = useCopy(spaceId)?.version;
	const id = product?.id;
	const lots = useMemo(
		() =>
			id && copied !== undefined
				? copyLots(spaceId, { productId: id }).filter(
						(l) => l.kind === 'batch'
					)
				: [],
		[copied, spaceId, id]
	);
	const code = entry.code.trim();
	const on = !!product && asksLot(space, product);
	const conflict = dateConflict(entry, lots);
	return {
		asked: on || held,
		/// Asked before, while the module was on.
		off: !!space && !on,
		lots,
		entry,
		setEntry: (next: LotEntry) => {
			setEntry(next);
			if (next.code) setHeld(true);
		},
		/// The batch has another date: the server would refuse it.
		conflict,
		conflictText:
			conflict &&
			t('lot.dateDiffers', {
				code: conflict.code,
				date: dateText(conflict.expiresOn!, locale),
			}),
		/// Of the booking.
		input: {
			expiresOn: entry.expiresOn,
			...(code && { lotCode: code }),
		},
	};
}

export function LotFields({
	lot: { asked, off, lots, entry, setEntry, conflict, conflictText },
	suggested,
	description,
}: {
	lot: ReturnType<typeof useLot>;
	/// The date from the product's shelf life.
	suggested?: string | null;
	/// Under the calendar's title.
	description: string;
}) {
	const locale = useLocale();
	const [search, setSearch] = useState('');
	const known = lotByCode(lots, entry.code);
	const date = known?.expiresOn && dateText(known.expiresOn, locale);
	return (
		<>
			{asked && (
				<Field
					label={t('lot.code')}
					helperText={t(
						off
							? 'refused.lotsOff'
							: entry.code.trim()
								? 'lot.codeHint'
								: 'lot.codeNone'
					)}
				>
					{/* In a sheet of its own: suggestions below a field would
					lie behind the button and the keyboard. */}
					<Combobox
						items={codeItems(lots, search, entry.code)}
						manualFilter
						onFilterChange={(text) =>
							setSearch(text.slice(0, MAX_CODE))
						}
						value={entry.code || null}
						onValueChange={(code) =>
							setEntry(withCode(entry, code ?? '', lots))
						}
						title={t('lot.code')}
						placeholder={t('lot.choosePlaceholder')}
						emptyText={t('lot.typeCode')}
						clearable
						size="lg"
					/>
				</Field>
			)}
			<Field
				label={t('booking.bestBefore')}
				error={conflictText}
				helperText={
					date
						? t('lot.dateTaken', { code: known.code, date })
						: suggested && entry.expiresOn === suggested
							? t('booking.suggested')
							: undefined
				}
			>
				<DateField
					label={t('booking.bestBefore')}
					description={description}
					value={entry.expiresOn}
					onChange={(next) => setEntry(withDate(entry, next))}
				/>
			</Field>
			{conflict && date && (
				<Button
					variant="outline"
					className="min-h-11 self-start"
					onPress={() =>
						setEntry(withCode(entry, conflict.code, lots))
					}
				>
					{t('lot.dateTake', { date })}
				</Button>
			)}
		</>
	);
}
