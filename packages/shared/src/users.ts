import { z } from 'zod';
import { emailSchema } from './common.js';
import { roleSchema } from './enums.js';

const nameSchema = z.string().trim().min(2).max(120);
export const passwordSchema = z.string().min(8).max(200);

export const createUserSchema = z.object({
  name: nameSchema,
  email: emailSchema,
  password: passwordSchema,
  role: roleSchema.default('MEMBER'),
});
export type CreateUserInput = z.infer<typeof createUserSchema>;

/** Direct account: the person is created already inside the caller's organization. */
export const createInvitationSchema = z.object({
  email: emailSchema,
  /** When false, accepting the invite creates a new organization instead of joining the caller's. */
  joinOrganization: z.boolean().default(true),
});
export type CreateInvitationInput = z.infer<typeof createInvitationSchema>;

export const acceptInvitationSchema = z.object({
  token: z.string().trim().min(20).max(300),
  name: nameSchema,
  password: passwordSchema,
  organizationName: z.string().trim().min(2).max(80).optional(),
});
export type AcceptInvitationInput = z.infer<typeof acceptInvitationSchema>;

export const updateUserSchema = z
  .object({
    name: nameSchema,
    email: emailSchema,
    password: passwordSchema,
    role: roleSchema,
    isActive: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field is required' });
export type UpdateUserInput = z.infer<typeof updateUserSchema>;
