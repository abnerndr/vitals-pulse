import { z } from 'zod';

const nameSchema = z.string().trim().min(2).max(80);
const descriptionSchema = z.string().trim().max(500);

export const createProjectSchema = z.object({
  name: nameSchema,
  description: descriptionSchema.optional(),
});
export type CreateProjectInput = z.infer<typeof createProjectSchema>;

export const updateProjectSchema = z
  .object({
    name: nameSchema.optional(),
    description: descriptionSchema.nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field is required' });
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
