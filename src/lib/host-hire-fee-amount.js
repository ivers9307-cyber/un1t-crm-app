// HIREFEE.1 — what a venue hire fee amount may be, in whole cents: 0 (no fee)
// or from Stripe's smallest card charge (50 cents) up to the cap. A fee from 1
// to 49 cents would be refused by Stripe and read to the host as a declined
// card. Zod only, no aliases: the event save schemas import it too.
import { z } from 'zod'

export const MIN_HIRE_FEE_CENTS = 50
export const MAX_HIRE_FEE_CENTS = 1000000
export const HIRE_FEE_MIN_MESSAGE = 'A venue hire fee must be 0 (no fee) or at least €0.50, the smallest card charge Stripe takes.'

export const hireFeeCentsSchema = z.number().int().min(0).max(MAX_HIRE_FEE_CENTS)
  .refine((v) => v === 0 || v >= MIN_HIRE_FEE_CENTS, { message: HIRE_FEE_MIN_MESSAGE })
