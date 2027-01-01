import { Button } from '@wirecore/wirelayer-native';
import { useState } from 'react';
import { View } from 'react-native';
import { t } from '../../i18n';
import type { ProjectName } from '../../lib/booking';
import { rememberProject } from '../../lib/projects';
import { flush, retryAs, type QueueEntry } from '../../lib/queue';
import { bookingOf, withPatch, withPlace } from '../../lib/refusals';
import { useLocations } from '../../lib/spaces';
import { ProjectField } from '../project/ProjectField';
import { Sheet } from '../ui/Sheet';
import { LotFields, useLot } from './LotFields';
import { PlaceField, usePlace } from './PlaceField';

/// Another batch, date, project or place for a refused booking; its amount and
/// time stay.
export function ChangeSheet({
	spaceId,
	entry,
	edit,
	onClose,
}: {
	spaceId: string;
	entry: QueueEntry;
	edit: 'lot' | 'project' | 'place';
	onClose: () => void;
}) {
	const b = bookingOf(entry);
	const product = entry.names?.product;
	const lot = useLot(spaceId, product, {
		code: b?.lotCode ?? '',
		expiresOn: b?.expiresOn ?? null,
	});
	const [project, setProject] = useState<ProjectName | undefined>(
		entry.names?.project
	);

	const locations = useLocations(spaceId).data ?? [];
	const receiving = usePlace(spaceId, locations, undefined);
	const { place } = receiving;

	const [touched, setTouched] = useState(false);
	const problem = !touched
		? undefined
		: edit === 'lot'
			? lot.conflictText
			: edit === 'place' && !place
				? t('booking.locationMissing')
				: undefined;

	function submit() {
		setTouched(true);
		if (edit === 'lot' && lot.conflict) return;
		if (edit === 'place' && !place) return;
		retryAs(entry.id, (e) =>
			edit === 'lot'
				? withPatch(
						e,
						{
							lotCode: lot.input.lotCode,
							expiresOn: lot.entry.expiresOn ?? undefined,
						},
						{ lot: undefined }
					)
				: edit === 'place'
					? withPlace(e, { id: place!.id, name: place!.name })
					: withPatch(e, { projectId: project?.id }, { project })
		);
		if (edit === 'project' && project) rememberProject(spaceId, project);
		void flush();
		onClose();
	}

	return (
		<Sheet
			open
			onOpenChange={(open) => !open && onClose()}
			title={t('refused.change')}
			description={entry.label}
			closeLabel={t('booking.close')}
			notice={problem ? { status: 'danger', text: problem } : undefined}
			footer={
				<Button size="lg" className="flex-1" onPress={submit}>
					{t('booking.retry')}
				</Button>
			}
		>
			{/* Lines the fields up with the description, see BookingSheet. */}
			<View className="gap-4 px-3 py-2">
				{edit === 'lot' ? (
					<LotFields lot={lot} description={product?.name ?? ''} />
				) : edit === 'place' ? (
					<PlaceField
						spaceId={spaceId}
						locations={locations}
						entry={receiving}
						missing={touched}
						label={t('device.backTo')}
					/>
				) : (
					<ProjectField
						spaceId={spaceId}
						value={project}
						onChange={setProject}
					/>
				)}
			</View>
		</Sheet>
	);
}
