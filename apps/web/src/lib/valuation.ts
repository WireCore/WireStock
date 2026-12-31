import type { ResultOf } from '@graphql-typed-document-node/core';
import { graphql } from '@wirestock/api-types';

export const stockValueQuery = graphql(`
	query StockValue(
		$spaceId: ID!
		$day: Date
		$locationId: ID
		$category: String
		$unpriced: Boolean
		$take: Int
		$skip: Int
	) {
		stockValue(
			spaceId: $spaceId
			day: $day
			locationId: $locationId
			category: $category
			unpriced: $unpriced
			take: $take
			skip: $skip
		) {
			day
			today
			total
			articles
			unpriced
			byCategory {
				category
				articles
				value
			}
			categories
			lines {
				productId
				name
				baseUnit
				category
				quantity
				averagePrice
				value
			}
			hasMore
		}
	}
`);
type StockValue = ResultOf<typeof stockValueQuery>['stockValue'];
export type ValueLine = StockValue['lines'][number];
export type ValueCategory = StockValue['byCategory'][number];

export const productPricesQuery = graphql(`
	query ProductPrices(
		$spaceId: ID!
		$productId: ID!
		$take: Int
		$skip: Int
	) {
		productPrices(
			spaceId: $spaceId
			productId: $productId
			take: $take
			skip: $skip
		) {
			gone
			keptName
			averagePrice
			stock
			lastPurchase {
				price
				at
				order {
					id
					number
				}
			}
			steps {
				id
				kind
				at
				user {
					id
					name
				}
				quantity
				price
				averagePrice
				stock
				order {
					id
					number
				}
				project {
					id
					name
					number
				}
				note
				mergedName
			}
			hasMore
		}
	}
`);
export type PriceStep = ResultOf<
	typeof productPricesQuery
>['productPrices']['steps'][number];

export const setStartingPriceMutation = graphql(`
	mutation SetStartingPrice($spaceId: ID!, $productId: ID!, $price: Price!) {
		setStartingPrice(
			spaceId: $spaceId
			productId: $productId
			price: $price
		) {
			averagePrice
		}
	}
`);

export const correctPriceMutation = graphql(`
	mutation CorrectPrice(
		$spaceId: ID!
		$productId: ID!
		$price: Price!
		$averagePrice: Price!
		$note: String!
	) {
		correctPrice(
			spaceId: $spaceId
			productId: $productId
			price: $price
			averagePrice: $averagePrice
			note: $note
		) {
			averagePrice
		}
	}
`);

/// Under the bookings, so one refreshes it.
export const pricesKey = (spaceId: string, productId: string) => [
	'movements',
	spaceId,
	'prices',
	productId,
];
