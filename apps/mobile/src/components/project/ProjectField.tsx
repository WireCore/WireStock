import { Button } from '@wirecore/wirelayer-native';
import { View } from 'react-native';
import { t } from '../../i18n';
import type { ProjectName } from '../../lib/booking';
import { findItems } from '../../lib/lots';
import { lastProject, projectText, useProjects } from '../../lib/projects';
import { useSpace } from '../../lib/spaces';
import { Picker } from '../ui/Picker';

/// The project a withdrawal is for. Nothing is chosen by itself: the last one is
/// a tap away.
export function ProjectField({
	spaceId,
	value,
	onChange,
}: {
	spaceId: string;
	value: ProjectName | undefined;
	onChange: (project: ProjectName | undefined) => void;
}) {
	const space = useSpace(spaceId).data;
	const on = !!space?.modules.includes('projects');
	const open = useProjects(spaceId, '', on).data ?? [];
	const last = lastProject(spaceId, open);
	const items: ProjectName[] =
		value && !open.some((p) => p.id === value.id) ? [value, ...open] : open;
	const choose = (id: string) => {
		const found = items.find((p) => p.id === id);
		onChange(
			found && { id: found.id, name: found.name, number: found.number }
		);
	};
	return (
		<View className="gap-2">
			<Picker
				label={t('project.one')}
				optional
				// It went off while the sheet was open.
				error={space && !on ? t('refused.projectsOff') : undefined}
				items={(search) =>
					findItems(
						items.map((p) => ({
							value: p.id,
							label: projectText(p),
						})),
						search
					)
				}
				value={value ? projectText(value) : null}
				placeholder={t('project.choose')}
				emptyText={t('project.none')}
				onChange={choose}
			/>
			{value ? (
				<Button
					variant="outline"
					className="min-h-11 self-start"
					onPress={() => onChange(undefined)}
				>
					{t('project.remove')}
				</Button>
			) : (
				last && (
					<Button
						variant="outline"
						className="min-h-11 self-start"
						onPress={() => choose(last.id)}
					>
						{t('project.lastUsed', { name: projectText(last) })}
					</Button>
				)
			)}
		</View>
	);
}
