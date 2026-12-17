import { flushPromises, mount } from '@vue/test-utils';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { expect, it, vi } from 'vitest';
import { i18n } from '../../i18n';
import TeamsPanel from './TeamsPanel.vue';

const org = vi.hoisted(() => {
	const done = (data: unknown) => Promise.resolve({ data, error: null });
	return {
		listTeams: vi.fn(() => done([{ id: 't1', name: 'Crew' }])),
		listTeamMembers: vi.fn(() => done([])),
		createTeam: vi.fn(() => done({})),
		addTeamMember: vi.fn(() => done({})),
	};
});
vi.mock('../../lib/authClient', () => ({ authClient: { organization: org } }));

async function mountPanel() {
	const wrapper = mount(TeamsPanel, {
		props: {
			organizationId: 'o1',
			canManage: true,
			members: [
				{
					userId: 'u2',
					user: { name: 'Bob', email: 'bob@example.org' },
				},
			],
		},
		global: { plugins: [VueQueryPlugin, i18n] },
	});
	await flushPromises();
	return wrapper;
}

it('creating a team calls createTeam', async () => {
	const wrapper = await mountPanel();
	await wrapper.find('form input').setValue('Ops');
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	expect(org.createTeam).toHaveBeenCalledWith({
		name: 'Ops',
		organizationId: 'o1',
	});
});

it('add to team works without touching the select', async () => {
	const wrapper = await mountPanel();
	const add = wrapper
		.findAll('button')
		.find((b) => b.text() === 'Add to team');
	await add!.trigger('click');
	await flushPromises();
	expect(org.addTeamMember).toHaveBeenCalledWith({
		teamId: 't1',
		userId: 'u2',
	});
});
