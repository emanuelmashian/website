import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';

const essays = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/essays' }),
  schema: z.object({
    title: z.string(),
    date: z.coerce.date(),
    description: z.string().optional(),
    status: z.string().optional(),
    sample: z.boolean().optional(),
    poem: z.boolean().optional(),
    robai: z.string().optional(),
    robaiCredit: z.string().optional(),
    author: z.string().optional(),
    subtitle: z.string().optional(),
    lang: z.string().optional(),
    dir: z.enum(['ltr', 'rtl']).optional(),
    creditNote: z.string().optional(),
    creditNoteFa: z.string().optional(),
    afterNote: z.string().optional(),
    companionSlug: z.string().optional(),
    companionTitle: z.string().optional(),
    companionLang: z.string().optional(),
  }),
});

export const collections = { essays };
