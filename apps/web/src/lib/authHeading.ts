import type { InjectionKey, Ref } from 'vue';

// The auth layout shows this instead of its own heading, e.g. for the 2FA step.
export type AuthHeading = { title: string; subtitle: string };
export const authHeadingKey: InjectionKey<Ref<AuthHeading | null>> =
	Symbol('authHeading');
