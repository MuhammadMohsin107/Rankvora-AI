import { z } from 'zod';

export const updateUserSchema = z.object({
  fullName: z.string().trim().min(1).max(120).optional(),
  // Accepted only as the address the account already has (services/user.service.ts): it is Shopify's, not editable.
  email: z.string().trim().email().max(254).optional(),
  jobTitle: z.string().trim().max(120).nullable().optional(),
  notifyAnalysisComplete: z.boolean().optional(),
  notifyCriticalIssues: z.boolean().optional(),
  notifyScoreChanges: z.boolean().optional(),
  notifyWeeklySummary: z.boolean().optional(),
  notifyIntegrationAlerts: z.boolean().optional(),
  notifyProductUpdates: z.boolean().optional(),
  density: z.enum(['Comfortable', 'Compact']).optional(),
  reduceMotion: z.boolean().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, 'Send at least one field to change.');

export type UpdateUserInput = z.infer<typeof updateUserSchema>;
