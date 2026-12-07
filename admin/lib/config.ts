import 'server-only';
import { z } from 'zod';

/** Server-side configuration, validated once. Missing values fail loudly at first use. */
const schema = z.object({
  SCALIVO_API_URL: z.string().url(),
});

let cached: z.infer<typeof schema> | null = null;

export function config() {
  cached ??= schema.parse({ SCALIVO_API_URL: process.env.SCALIVO_API_URL });
  return cached;
}
