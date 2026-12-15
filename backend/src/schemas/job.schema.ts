import { z } from 'zod';
import { strictNumber } from './common.schema.js';

export const jobIdParamSchema = z.object({
  id: strictNumber(z.number().int().positive()),
}).strict();

