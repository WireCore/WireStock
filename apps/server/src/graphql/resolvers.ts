import type { IResolvers } from 'mercurius';
import { meResolvers } from './resolvers/me.resolver.js';
import { DateTime, JSONScalar } from './scalars.js';

export const resolvers = {
	DateTime,
	JSON: JSONScalar,
	...meResolvers,
} as unknown as IResolvers;
