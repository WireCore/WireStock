import { useQuery } from '@tanstack/react-query';
import { graphql } from '@wirestock/api-types';
import { gql } from './api';

export const meDocument = graphql(`
	query AppMe {
		me {
			id
			name
			email
			locale
			organizations {
				organization {
					id
					name
				}
			}
		}
	}
`);

/// The signed-in account (name, language); only with a token.
export function useMe(enabled = true) {
	return useQuery({
		queryKey: ['me'],
		queryFn: async () => (await gql(meDocument)).me,
		enabled,
	});
}
