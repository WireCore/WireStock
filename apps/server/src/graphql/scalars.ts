import { GraphQLScalarType, Kind, type ValueNode } from 'graphql';
import { ErrorCodes } from '../utils/ErrorCodes.js';
import { gqlError } from './errors.js';

const invalid = (what: string) =>
	gqlError(ErrorCodes.VALIDATION, `Invalid ${what}`);

function toDateTime(value: unknown): Date {
	const date = typeof value === 'string' ? new Date(value) : null;
	if (!date || Number.isNaN(date.getTime())) throw invalid('DateTime');
	return date;
}

export const DateTime = new GraphQLScalarType({
	name: 'DateTime',
	description: 'ISO 8601 date and time',
	serialize: (value) =>
		value instanceof Date ? value.toISOString() : String(value),
	parseValue: toDateTime,
	parseLiteral: (ast) =>
		toDateTime(ast.kind === Kind.STRING ? ast.value : null),
});

/// A calendar date as UTC midnight, so no time zone shifts it.
function toDate(value: unknown): Date {
	const m =
		typeof value === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
	const date = m ? new Date(`${value}T00:00:00Z`) : null;
	if (
		!m ||
		!date ||
		Number.isNaN(date.getTime()) ||
		date.toISOString().slice(0, 10) !== value
	) {
		throw invalid('Date (YYYY-MM-DD)');
	}
	return date;
}

export const DateScalar = new GraphQLScalarType({
	name: 'Date',
	description: 'Calendar date, YYYY-MM-DD',
	serialize: (value) =>
		value instanceof Date
			? value.toISOString().slice(0, 10)
			: String(value),
	parseValue: toDate,
	parseLiteral: (ast) => toDate(ast.kind === Kind.STRING ? ast.value : null),
});

function toDecimal(value: unknown): string {
	if (typeof value !== 'string' || !/^-?\d{1,15}(\.\d{1,3})?$/.test(value)) {
		throw invalid('Decimal');
	}
	return value;
}

export const Decimal = new GraphQLScalarType({
	name: 'Decimal',
	description:
		'Decimal number as a string: up to 15 integer and 3 fraction digits',
	serialize: (value) => String(value),
	parseValue: toDecimal,
	parseLiteral: (ast) =>
		toDecimal(ast.kind === Kind.STRING ? ast.value : null),
});

function toPrice(value: unknown): string {
	if (
		typeof value !== 'string' ||
		!/^\d{1,14}$|^\d{1,14}\.\d{1,4}$/.test(value)
	) {
		throw invalid('Price');
	}
	return value;
}

export const Price = new GraphQLScalarType({
	name: 'Price',
	description:
		'Net price in EUR for one base unit as a string: 0 or more, up to 14 integer and 4 fraction digits',
	serialize: (value) => String(value),
	parseValue: toPrice,
	parseLiteral: (ast) => toPrice(ast.kind === Kind.STRING ? ast.value : null),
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
