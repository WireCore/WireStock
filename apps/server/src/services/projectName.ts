import type { Prisma } from '../generated/prisma/client.js';

/// What a booking or a device says of its project.
export const projectName = {
	select: { id: true, name: true, number: true },
} satisfies Prisma.ProjectDefaultArgs;
export type ProjectName = Prisma.ProjectGetPayload<typeof projectName>;

/// "Neubau Lindenhof, P-118", as the pages and files name it.
export const projectText = ({ name, number }: ProjectName) =>
	[name, number].filter(Boolean).join(', ');
