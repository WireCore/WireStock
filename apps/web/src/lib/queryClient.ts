import { QueryClient } from '@tanstack/vue-query';

// Shared, so the user state can be cleared outside components.
export const queryClient = new QueryClient();
