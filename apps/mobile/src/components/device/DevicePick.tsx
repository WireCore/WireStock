import { useState } from 'react';
import { t, useLocale } from '../../i18n';
import type { Device, Row } from '../../lib/booking';
import { foldCode } from '../../lib/copy';
import { MAX_SERIALS } from '../../lib/devices';
import { byCode } from '../../lib/lots';
import { useStock } from '../../lib/shownStock';
import { dateText, expiryOf } from '../../lib/stock';
import { Ticks } from '../ui/Ticks';

/// The devices a withdrawal or a move takes: those of the product at the place
/// of `row`, the tapped one first. Null when the row is no device.
export function useDevicePick(spaceId: string, row: Row | undefined) {
	const stock = useStock(spaceId, {
		locationId: null,
		search: '',
		expiringWithinDays: null,
		productId: row?.product.id ?? '',
	}).data;
	const own = row?.lot?.kind === 'serial' ? foldCode(row.lot.code) : null;
	// By the number: one that only waited here gets another id once it is sent.
	const [ticked, setTicked] = useState<ReadonlyMap<string, string>>(
		() => new Map(own === null ? [] : [[own, row!.lot!.code]])
	);
	const [problem, setProblem] = useState<string>();
	if (!row || own === null) return null;
	const devices = (stock ?? [row])
		.filter(
			(r) =>
				r.product.id === row.product.id &&
				r.location.id === row.location.id &&
				r.lot?.kind === 'serial' &&
				Number(r.quantity) > 0
		)
		.map((r) => ({
			key: foldCode(r.lot!.code),
			id: r.lotId!,
			code: r.lot!.code,
			expiresOn: expiryOf(r),
		}))
		.sort(
			(a, b) =>
				Number(b.key === own) - Number(a.key === own) || byCode(a, b)
		);
	return {
		devices,
		ticked,
		count: ticked.size,
		problem,
		toggle: (key: string) => {
			setProblem(undefined);
			const next = new Map(ticked);
			if (!next.delete(key))
				next.set(key, devices.find((d) => d.key === key)!.code);
			setTicked(next);
		},
		/// The ticked ones with the ids they have now; undefined, and `problem`
		/// says why, when they cannot be booked as they were ticked.
		take: (): Device[] | undefined => {
			const taken = devices.filter((d) => ticked.has(d.key));
			const gone = [...ticked].filter(
				([key]) => !taken.some((d) => d.key === key)
			);
			if (gone.length) {
				setTicked(new Map(taken.map((d) => [d.key, d.code])));
				setProblem(
					t('devices.gone', {
						codes: gone.map(([, code]) => code).join(', '),
					})
				);
			} else if (!taken.length) setProblem(t('devices.none'));
			else if (taken.length > MAX_SERIALS)
				setProblem(t('serials.tooMany', { max: String(MAX_SERIALS) }));
			else return taken.map(({ id, code }) => ({ id, code }));
			return undefined;
		},
	};
}

export function DevicePick({
	pick: { devices, ticked, toggle },
}: {
	pick: NonNullable<ReturnType<typeof useDevicePick>>;
}) {
	const locale = useLocale();
	return (
		<Ticks
			items={devices.map(({ key, code, expiresOn }) => ({
				key,
				label: code,
				detail: expiresOn
					? t('stock.bestBefore', {
							date: dateText(expiresOn, locale),
						})
					: undefined,
			}))}
			ticked={new Set(ticked.keys())}
			onToggle={toggle}
		/>
	);
}
