export type OrgMember = {
	userId: string;
	user: { name: string; email: string; image?: string | null };
};
