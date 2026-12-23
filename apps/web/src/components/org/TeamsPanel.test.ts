import { flushPromises, mount } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { expect, it, vi } from 'vitest';
import { i18n } from '../../i18n';
import TeamsPanel from './TeamsPanel.vue';

const org = vi.hoisted(() => {
	const done = (data: unknown) => Promise.resolve({ data, error: null });
	return {
		listTeams: vi.fn(() => done([{ id: 't1', name: 'Crew' }])),
		listTeamMembers: vi.fn(() => done([{ userId: 'u2' }])),
		createTeam: vi.fn(() => done({})),
		addTeamMember: vi.fn(() => done({})),
		removeTeamMember: vi.fn(() => done({})),
		removeTeam: vi.fn(() => done({})),
	};
});
vi.mock('../../lib/authClient', () => ({ authClient: { organization: org } }));
const state = vi.hoisted(() => ({ confirmed: true }));
vi.mock('@wirecore/wirelayer-vue', async (importOriginal) => ({
	...(await importOriginal<typeof import('@wirecore/wirelayer-vue')>()),
	confirm: vi.fn(() => Promise.resolve(state.confirmed)),
}));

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

it('a team is a panel with its members and named icon actions', async () => {
	const wrapper = await mountPanel();
	const team = wrapper.get('[data-testid="team"]');
	expect(team.get('h3').text()).toBe('Crew');
	expect(team.text()).toContain('Bob');
	await team.get('[aria-label="Remove Bob"]').trigger('click');
	await flushPromises();
	expect(org.removeTeamMember).toHaveBeenCalledWith({
		teamId: 't1',
		userId: 'u2',
	});
	await team.get('[aria-label="Delete team Crew"]').trigger('click');
	await flushPromises();
	const { confirm } = await import('@wirecore/wirelayer-vue');
	expect(confirm).toHaveBeenCalledWith(
		expect.objectContaining({
			title: 'Delete team Crew?',
			description: 'Members lose access to spaces shared with the team.',
			status: 'danger',
		})
	);
	expect(org.removeTeam).toHaveBeenCalledWith({
		teamId: 't1',
		organizationId: 'o1',
	});
});

it('cancelling the team delete confirm keeps the team', async () => {
	org.removeTeam.mockClear();
	state.confirmed = false;
	const wrapper = await mountPanel();
	await wrapper.get('[aria-label="Delete team Crew"]').trigger('click');
	await flushPromises();
	expect(org.removeTeam).not.toHaveBeenCalled();
	state.confirmed = true;
});

it('a team whose members the caller may not see still shows, with a note', async () => {
	org.listTeams.mockImplementationOnce(() =>
		Promise.resolve({
			data: [
				{ id: 't1', name: 'Crew' },
				{ id: 't2', name: 'Fitters' },
			],
			error: null,
		})
	);
	org.listTeamMembers.mockImplementation(((v: {
		query: { teamId: string };
	}) =>
		Promise.resolve(
			v.query.teamId === 't2'
				? {
						data: null,
						error: { code: 'USER_IS_NOT_A_MEMBER_OF_THE_TEAM' },
					}
				: { data: [{ userId: 'u2' }], error: null }
		)) as never);
	const wrapper = await mountPanel();
	const [crew, fitters] = wrapper.findAll('[data-testid="team"]');
	expect(crew!.text()).toContain('Bob');
	expect(fitters!.get('h3').text()).toBe('Fitters');
	expect(fitters!.text()).toContain(
		'Members are visible to team members only'
	);
	expect(wrapper.text()).not.toContain(i18n.global.t('errors.generic'));
	org.listTeamMembers.mockImplementation(() =>
		Promise.resolve({ data: [{ userId: 'u2' }], error: null })
	);
});

it('a failing team list shows an error', async () => {
	org.listTeams.mockImplementationOnce(
		() =>
			Promise.resolve({
				data: null,
				error: { code: 'FORBIDDEN' },
			}) as never
	);
	const wrapper = mount(TeamsPanel, {
		props: { organizationId: 'o1', canManage: true, members: [] },
		global: {
			plugins: [
				[
					VueQueryPlugin,
					{
						queryClient: new QueryClient({
							defaultOptions: { queries: { retry: false } },
						}),
					},
				],
				i18n,
			],
		},
	});
	await flushPromises();
	expect(wrapper.text()).toContain(i18n.global.t('errors.generic'));
	expect(wrapper.find('[data-testid="team"]').exists()).toBe(false);
});
