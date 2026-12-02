import { loginSchema } from '@vitalspulse/shared';

export const sharedResolves: boolean = loginSchema.safeParse({}).success === false;
