import { newMovementId } from '@wirestock/client';
import { Button, Field } from '@wirecore/wirelayer-native';
import { useState } from 'react';
import { View } from 'react-native';
import { t } from '../../i18n';
import { todayIn, type ProjectName } from '../../lib/booking';
import {
	duePast,
	issueDevice,
	MAX_NAME,
	personItems,
	personOf,
	sameMember,
	useAssignees,
	type Person,
	type ShownDevice,
} from '../../lib/devices';
import { isOff } from '../../lib/more';
import { rememberProject } from '../../lib/projects';
import { useSpace } from '../../lib/spaces';
import { DateField } from '../booking/DateField';
import { ProjectField } from '../project/ProjectField';
import { Picker } from '../ui/Picker';
import { Sheet } from '../ui/Sheet';

/// Hands a device out to a member or a free name. Mounted once per opening: the
/// id belongs to that one hand-out. `device`: as it is now.
export function IssueSheet({
	spaceId,
	device,
	onClose,
}: {
	spaceId: string;
	device: ShownDevice;
	onClose: () => void;
}) {
	const [id] = useState(newMovementId);
	const space = useSpace(spaceId).data;
	// Undefined: never loaded, and offline only a free name is left.
	const known = useAssignees(spaceId);
	const members = known ?? [];
	const [person, setPerson] = useState<Person>();
	const [dueOn, setDueOn] = useState<string | null>(null);
	const [project, setProject] = useState<ProjectName>();
	const [touched, setTouched] = useState(false);
	const [failed, setFailed] = useState(false);

	const today = todayIn(space?.timezone);
	const { code } = device.lot;
	const problem = failed
		? t('errors.generic')
		: !touched
			? undefined
			: !device.row
				? // Somebody else was faster.
					t('refused.serialNotInStock', { codes: code })
				: isOff(space, 'assignments')
					? t('device.issueOff')
					: !person
						? t('device.personMissing')
						: duePast(dueOn, space?.timezone)
							? t('device.duePast')
							: undefined;
	/// A free name that is also one of a member: only the person knows.
	const member = sameMember(members, person);
	const asking = touched && !problem && !!member;

	function submit(to = person) {
		setTouched(true);
		if (
			!to ||
			!device.row ||
			isOff(space, 'assignments') ||
			duePast(dueOn, space?.timezone)
		)
			return;
		try {
			issueDevice({ id, spaceId, device, person: to, dueOn, project });
			if (project) rememberProject(spaceId, project);
			onClose();
		} catch {
			setFailed(true);
		}
	}

	return (
		<Sheet
			open
			onOpenChange={(open) => !open && onClose()}
			title={t('device.issueTitle')}
			description={`${device.product.name}, ${t('device.serial', { code })}`}
			closeLabel={t('booking.close')}
			notice={
				problem
					? { status: 'danger', text: problem }
					: asking
						? {
								status: 'warn',
								text: t('device.isMember', {
									name: member.name,
								}),
							}
						: undefined
			}
			footer={
				<View className="flex-1 gap-2">
					{asking && (
						<>
							<Button
								size="lg"
								block
								className="h-auto min-h-12 py-2"
								onPress={() => submit(member)}
							>
								{t('device.asMember')}
							</Button>
							<Button
								variant="outline"
								size="lg"
								block
								className="h-auto min-h-12 py-2"
								onPress={() => submit()}
							>
								{t('device.asName')}
							</Button>
						</>
					)}
					{/* Stays in its place: a double tap is no answer. */}
					<Button
						size="lg"
						block
						disabled={asking}
						onPress={() => {
							if (member) setTouched(true);
							else submit();
						}}
					>
						{t('device.issue')}
					</Button>
				</View>
			}
		>
			{/* Lines the fields up with the description, see BookingSheet. */}
			<View className="gap-4 px-3 py-2">
				<Picker
					label={t('device.person')}
					helperText={t(
						person && !person.userId
							? 'device.personFree'
							: known
								? 'device.personHint'
								: 'device.membersMissing'
					)}
					error={
						touched && !person
							? t('device.personMissing')
							: undefined
					}
					items={(search) => personItems(members, search)}
					value={person?.name ?? null}
					placeholder={t('device.personChoose')}
					emptyText={t('device.typeName')}
					maxLength={MAX_NAME}
					onChange={(value) => setPerson(personOf(members, value))}
					onTyped={(name) => setPerson({ userId: null, name })}
				/>
				<Field label={t('device.due')} optional>
					<DateField
						label={t('device.due')}
						description={device.product.name}
						value={dueOn}
						onChange={setDueOn}
						min={today}
					/>
				</Field>
				{(project || space?.modules.includes('projects')) && (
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
