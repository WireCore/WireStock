import type { IResolvers } from 'mercurius';
import { assignmentResolvers } from './resolvers/assignment.resolver.js';
import { auditResolvers } from './resolvers/audit.resolver.js';
import { countResolvers } from './resolvers/count.resolver.js';
import { customFieldResolvers } from './resolvers/customField.resolver.js';
import { importResolvers } from './resolvers/import.resolver.js';
import { labelResolvers } from './resolvers/label.resolver.js';
import { locationResolvers } from './resolvers/location.resolver.js';
import { lookupResolvers } from './resolvers/lookup.resolver.js';
import { lotResolvers } from './resolvers/lot.resolver.js';
import { meResolvers } from './resolvers/me.resolver.js';
import { orderResolvers } from './resolvers/order.resolver.js';
import { productResolvers } from './resolvers/product.resolver.js';
import { projectResolvers } from './resolvers/project.resolver.js';
import { pushResolvers } from './resolvers/push.resolver.js';
import { shoppingResolvers } from './resolvers/shopping.resolver.js';
import { settingsResolvers } from './resolvers/settings.resolver.js';
import { spaceResolvers } from './resolvers/space.resolver.js';
import { stockResolvers } from './resolvers/stock.resolver.js';
import { supplierResolvers } from './resolvers/supplier.resolver.js';
import { valuationResolvers } from './resolvers/valuation.resolver.js';
import { DateScalar, DateTime, Decimal, JSONScalar, Price } from './scalars.js';

export const resolvers = {
	DateTime,
	Date: DateScalar,
	Decimal,
	Price,
	JSON: JSONScalar,
	...meResolvers,
	...spaceResolvers,
	...locationResolvers,
	...productResolvers,
	...stockResolvers,
	...shoppingResolvers,
	...countResolvers,
	...auditResolvers,
	...assignmentResolvers,
	...supplierResolvers,
	...orderResolvers,
	...projectResolvers,
	...valuationResolvers,
	...customFieldResolvers,
	...settingsResolvers,
	Space: {
		...spaceResolvers.Space,
		...supplierResolvers.Space,
		...orderResolvers.Space,
		...projectResolvers.Space,
	},
	Query: {
		...meResolvers.Query,
		...spaceResolvers.Query,
		...locationResolvers.Query,
		...productResolvers.Query,
		...lookupResolvers.Query,
		...lotResolvers.Query,
		...stockResolvers.Query,
		...shoppingResolvers.Query,
		...settingsResolvers.Query,
		...pushResolvers.Query,
		...importResolvers.Query,
		...labelResolvers.Query,
		...countResolvers.Query,
		...auditResolvers.Query,
		...assignmentResolvers.Query,
		...supplierResolvers.Query,
		...orderResolvers.Query,
		...projectResolvers.Query,
		...valuationResolvers.Query,
		...customFieldResolvers.Query,
	},
	Mutation: {
		...(meResolvers as { Mutation?: object }).Mutation,
		...spaceResolvers.Mutation,
		...locationResolvers.Mutation,
		...productResolvers.Mutation,
		...stockResolvers.Mutation,
		...shoppingResolvers.Mutation,
		...settingsResolvers.Mutation,
		...pushResolvers.Mutation,
		...importResolvers.Mutation,
		...labelResolvers.Mutation,
		...countResolvers.Mutation,
		...lotResolvers.Mutation,
		...assignmentResolvers.Mutation,
		...supplierResolvers.Mutation,
		...orderResolvers.Mutation,
		...projectResolvers.Mutation,
		...valuationResolvers.Mutation,
		...customFieldResolvers.Mutation,
	},
} as unknown as IResolvers;
