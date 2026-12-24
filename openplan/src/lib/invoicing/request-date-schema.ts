import { z } from "zod";

// The application records date-only values. PostgreSQL has no year zero.
export const requestDate = z.string().date().refine((date) => !date.startsWith("0000-"));

// Older forms send an empty string for an optional field.
export const optionalRequestDate = z.string().trim().pipe(requestDate.or(z.literal(""))).optional();
