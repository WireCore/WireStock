import { graphql } from '@wirestock/api-types';

export const meDocument = graphql(`
	query Me {
		me {
			id
			name
			email
			image
			isInstanceAdmin
			twoFactorEnabled
			privateAccess
			locale
			organizations {
				role
				organization {
					id
					name
					slug
				}
			}
		}
	}
`);
