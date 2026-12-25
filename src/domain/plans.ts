/** Prices and trial length from the client's brief. Stripe holds the amounts that are actually charged, so keep the two in step. */
export const PLANS = { single: 259, multi: 230 } as const;
export const TRIAL_DAYS = 30;
export const CONTACT = "contact@rotaguard.io";
