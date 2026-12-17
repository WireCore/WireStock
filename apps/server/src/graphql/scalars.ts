import { GraphQLScalarType, Kind, type ValueNode } from 'graphql';

export const DateTime = new GraphQLScalarType({
	name: 'DateTime',
	description: 'ISO 8601 date and time',
	serialize: (value) =>
		value instanceof Date ? value.toISOString() : String(value),
	parseValue: (value) => new Date(String(value)),
	parseLiteral: (ast) =>
		ast.kind === Kind.STRING ? new Date(ast.value) : null,
});

function literal(ast: ValueNode): unknown {
	switch (ast.kind) {
		case Kind.OBJECT:
			return Object.fromEntries(
				ast.fields.map((f) => [f.name.value, literal(f.value)])
			);
		case Kind.LIST:
			return ast.values.map(literal);
		case Kind.INT:
		case Kind.FLOAT:
			return Number(ast.value);
		case Kind.NULL:
			return null;
		case Kind.VARIABLE:
			return undefined;
		default:
			return 'value' in ast ? ast.value : undefined;
	}
}

export const JSONScalar = new GraphQLScalarType({
	name: 'JSON',
	description: 'Any JSON value',
	serialize: (value) => value,
	parseValue: (value) => value,
	parseLiteral: literal,
});
