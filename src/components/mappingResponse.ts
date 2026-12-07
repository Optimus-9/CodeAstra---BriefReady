import { z } from 'zod';
import {
  semanticMappingSchema,
  type SemanticMappingCandidatePayload,
} from '../shared/mappingSchema';

export { semanticMappingSchema, type SemanticMappingCandidatePayload };

export const responseSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    mapping: semanticMappingSchema,
  }).strict(),
  z.object({
    ok: z.literal(false),
    errorCode: z.string(),
    message: z.string(),
    fallbackAvailable: z.literal(true),
  }).strict(),
]);
