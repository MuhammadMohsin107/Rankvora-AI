
import { z } from 'zod';

/**
 * Rows with a typed route of their own, which validates what it stores (services/altText.service.ts
 * ALT_TEXT_SETTINGS_SLUG). The generic route accepts any JSON object, so it must not reach them.
 */
const TYPED_SETTINGS_SLUGS = new Set(['image-alt-text.template']);

export const pageSettingsSlugSchema = z.object({
  // `sys:` names are written by the server only (services/store-document.service.ts).
  // The names the screens use are lower-case words joined by dashes; a name is a database key, so no
  // whitespace or control characters.
  slug: z.string().trim().min(1).max(200).regex(/^[a-z0-9][a-z0-9._:-]*$/i, 'Invalid name').refine(
    (slug) => !slug.toLowerCase().startsWith('sys:') && !TYPED_SETTINGS_SLUGS.has(slug.toLowerCase()),
    'This name is reserved',
  ),
});

/**
 * The two-segment form, `/:pillar/:subPillar`.
 *
 * Both segments are bounded and restricted to the slug alphabet the routes actually use. The
 * joined value becomes a database key, so this is the boundary where a path segment stops being
 * arbitrary request input.
 */
export const pageSettingsPathSchema = z.object({
  pillar: z.string().trim().min(1).max(64).regex(/^[a-z0-9-]+$/i),
  subPillar: z.string().trim().min(1).max(134).regex(/^[a-z0-9-]+$/i),
});

export const upsertPageSettingsSchema = z.object({
  values: z.record(z.string(), z.any()).default({}),
}).strict();

export type UpsertPageSettingsInput = z.infer<typeof upsertPageSettingsSchema>;
