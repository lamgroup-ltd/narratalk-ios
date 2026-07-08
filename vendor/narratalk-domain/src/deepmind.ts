/**
 * NarraDeepMind user-facing settings vocabulary (shared web + mobile).
 *
 * The intelligence and coaching layer is still being built (docs/NarraDeepMind_Plan_v1.txt). These are
 * the user controls that live in app settings (the global default) and per conversation (the override),
 * per guardrail R8 (per-conversation control). Stored client-side for now; they feed NarraDeepMind
 * server-side once it ships.
 */

export interface PreferredTone {
  key: 'myself' | 'friendly' | 'professional' | 'casual';
  label: string;
  hint: string;
}

/** How a user wants their suggestions and outgoing wording to lean. "Myself" = keep their natural voice. */
export const PREFERRED_TONES: PreferredTone[] = [
  { key: 'myself', label: 'Myself', hint: 'Keep my natural voice' },
  { key: 'friendly', label: 'Friendly', hint: 'Warm and approachable' },
  { key: 'professional', label: 'Professional', hint: 'Polished and clear' },
  { key: 'casual', label: 'Casual', hint: 'Relaxed and easygoing' },
];

export const DEFAULT_PREFERRED_TONE: PreferredTone['key'] = 'myself';
