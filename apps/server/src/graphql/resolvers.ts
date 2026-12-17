import type { IResolvers } from 'mercurius';
import { locationResolvers } from './resolvers/location.resolver.js';
import { meResolvers } from './resolvers/me.resolver.js';
import { spaceResolvers } from './resolvers/space.resolver.js';
import { DateScalar, DateTime, Decimal, JSONScalar } from './scalars.js';

export const resolvers = {
	DateTime,
	Date: DateScalar,
	Decimal,
	JSON: JSONScalar,
	...meResolvers,
	...spaceResolvers,
	...locationResolvers,
	Query: {
		...meResolvers.Query,
		...spaceResolvers.Query,
		...locationResolvers.Query,
	},
	Mutation: {
		...(meResolvers as { Mutation?: object }).Mutation,
		...spaceResolvers.Mutation,
		...locationResolvers.Mutation,
	},
} as unknown as IResolvers;
