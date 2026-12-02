import { z } from 'zod';
import { idSchema } from './common.js';

export const createTokenSchema = z.object({
  projectId: idSchema,
  name: z.string().trim().min(1).max(120),
  expiresAt: z.iso
    .datetime({ offset: true })
    .refine((v) => Date.parse(v) > Date.now(), { message: 'expiresAt must be in the future' })
    .optional(),
});
export type CreateTokenInput = z.infer<typeof createTokenSchema>;
