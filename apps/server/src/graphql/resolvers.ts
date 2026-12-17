import type { IResolvers } from 'mercurius';
import { meResolvers } from './resolvers/me.resolver.js';
import { spaceResolvers } from './resolvers/space.resolver.js';
import { DateTime, JSONScalar } from './scalars.js';

export const resolvers = {
	DateTime,
	JSON: JSONScalar,
	...meResolvers,
	...spaceResolvers,
	Query: { ...meResolvers.Query, ...spaceResolvers.Query },
} as unknown as IResolvers;
