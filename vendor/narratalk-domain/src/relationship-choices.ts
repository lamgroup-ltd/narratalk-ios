/**
 * Relationship choices for the "Set relationship" picker (web + mobile, in lockstep).
 *
 * Tan, 2026-06-15: offer specific named relationships (not a generic "partner") plus a private
 * "Interested". Expanded 2026-06-17 (NarraDeepMind Path A, Phase 0) to the full taxonomy, grouped
 * for the picker. The NarraGraph whitelist (packages/narragraph RelationshipType) carries the same
 * type strings, so for a mutual choice `key` IS the backend relationship type string. The private
 * "Interested" choice maps to the owner-only interest action (key 'interested').
 *
 * Two kinds:
 *   - mutual:  proposes a relationship the OTHER person confirms (NarraGraph propose -> confirm).
 *   - private: a one-sided, owner-only record. The other person NEVER sees it.
 *
 * Phase 0 shows the full grouped list. The inferred shortlist ("you two are probably ...") is the
 * NarraDeepMind recommender's job and lands in Phase 1; this file stays the manual fallback.
 */

export type RelationshipChoiceKind = 'mutual' | 'private';

/** Picker sections, shown as grouped headers in the UI. */
export type RelationshipGroup = 'romantic' | 'family' | 'social' | 'professional' | 'community';

export interface RelationshipChoice {
  /** Stable UI key. For a mutual choice this is the exact NarraGraph relationship type string;
   *  for the private choice it is 'interested' (the owner-only interest action). */
  key: string;
  label: string;
  emoji: string;
  kind: RelationshipChoiceKind;
  group: RelationshipGroup;
}

/** Display order of the groups in the picker. */
export const RELATIONSHIP_GROUP_ORDER: RelationshipGroup[] = [
  'romantic',
  'family',
  'social',
  'professional',
  'community',
];

/** Section headers per group (source strings; run through t() at the call site). */
export const RELATIONSHIP_GROUP_LABELS: Record<RelationshipGroup, string> = {
  romantic: 'Romantic',
  family: 'Family',
  social: 'Friends and social',
  professional: 'Work and professional',
  community: 'Community',
};

export const RELATIONSHIP_CHOICES: RelationshipChoice[] = [
  // Romantic
  { key: 'husband', label: 'Husband', emoji: '💍', kind: 'mutual', group: 'romantic' },
  { key: 'wife', label: 'Wife', emoji: '💍', kind: 'mutual', group: 'romantic' },
  { key: 'boyfriend', label: 'Boyfriend', emoji: '❤️', kind: 'mutual', group: 'romantic' },
  { key: 'girlfriend', label: 'Girlfriend', emoji: '❤️', kind: 'mutual', group: 'romantic' },
  { key: 'fiance', label: 'Fiancé', emoji: '💍', kind: 'mutual', group: 'romantic' },
  { key: 'fiancee', label: 'Fiancée', emoji: '💍', kind: 'mutual', group: 'romantic' },
  { key: 'partner', label: 'Partner', emoji: '💞', kind: 'mutual', group: 'romantic' },
  { key: 'interested', label: 'Interested', emoji: '✨', kind: 'private', group: 'romantic' },
  // Family
  { key: 'mother', label: 'Mother', emoji: '👩', kind: 'mutual', group: 'family' },
  { key: 'father', label: 'Father', emoji: '👨', kind: 'mutual', group: 'family' },
  { key: 'son', label: 'Son', emoji: '👦', kind: 'mutual', group: 'family' },
  { key: 'daughter', label: 'Daughter', emoji: '👧', kind: 'mutual', group: 'family' },
  { key: 'older_brother', label: 'Older brother', emoji: '👦', kind: 'mutual', group: 'family' },
  { key: 'younger_brother', label: 'Younger brother', emoji: '👦', kind: 'mutual', group: 'family' },
  { key: 'older_sister', label: 'Older sister', emoji: '👧', kind: 'mutual', group: 'family' },
  { key: 'younger_sister', label: 'Younger sister', emoji: '👧', kind: 'mutual', group: 'family' },
  { key: 'grandfather', label: 'Grandfather', emoji: '👴', kind: 'mutual', group: 'family' },
  { key: 'grandmother', label: 'Grandmother', emoji: '👵', kind: 'mutual', group: 'family' },
  { key: 'grandson', label: 'Grandson', emoji: '👦', kind: 'mutual', group: 'family' },
  { key: 'granddaughter', label: 'Granddaughter', emoji: '👧', kind: 'mutual', group: 'family' },
  { key: 'uncle', label: 'Uncle', emoji: '👨', kind: 'mutual', group: 'family' },
  { key: 'aunt', label: 'Aunt', emoji: '👩', kind: 'mutual', group: 'family' },
  { key: 'nephew', label: 'Nephew', emoji: '👦', kind: 'mutual', group: 'family' },
  { key: 'niece', label: 'Niece', emoji: '👧', kind: 'mutual', group: 'family' },
  { key: 'cousin', label: 'Cousin', emoji: '🧑', kind: 'mutual', group: 'family' },
  { key: 'parent_in_law', label: 'Parent-in-law', emoji: '👪', kind: 'mutual', group: 'family' },
  { key: 'sibling_in_law', label: 'Sibling-in-law', emoji: '🧑', kind: 'mutual', group: 'family' },
  { key: 'child_in_law', label: 'Child-in-law', emoji: '🧑', kind: 'mutual', group: 'family' },
  { key: 'stepparent', label: 'Stepparent', emoji: '👪', kind: 'mutual', group: 'family' },
  { key: 'stepsibling', label: 'Stepsibling', emoji: '🧑', kind: 'mutual', group: 'family' },
  { key: 'godparent', label: 'Godparent', emoji: '🙏', kind: 'mutual', group: 'family' },
  { key: 'godchild', label: 'Godchild', emoji: '🧒', kind: 'mutual', group: 'family' },
  // Friends and social
  { key: 'friend', label: 'Friend', emoji: '🙂', kind: 'mutual', group: 'social' },
  { key: 'close_friend', label: 'Close friend', emoji: '😊', kind: 'mutual', group: 'social' },
  { key: 'best_friend', label: 'Best friend', emoji: '🤝', kind: 'mutual', group: 'social' },
  { key: 'friend_of_friend', label: 'Friend of a friend', emoji: '👋', kind: 'mutual', group: 'social' },
  { key: 'acquaintance', label: 'Acquaintance', emoji: '🙋', kind: 'mutual', group: 'social' },
  { key: 'neighbor', label: 'Neighbor', emoji: '🏠', kind: 'mutual', group: 'social' },
  { key: 'roommate', label: 'Roommate', emoji: '🛏️', kind: 'mutual', group: 'social' },
  // Work and professional
  { key: 'coworker', label: 'Co-worker', emoji: '💼', kind: 'mutual', group: 'professional' },
  { key: 'manager', label: 'Manager', emoji: '📊', kind: 'mutual', group: 'professional' },
  { key: 'direct_report', label: 'Direct report', emoji: '📋', kind: 'mutual', group: 'professional' },
  { key: 'business_partner', label: 'Business partner', emoji: '🤝', kind: 'mutual', group: 'professional' },
  { key: 'client', label: 'Client', emoji: '🧾', kind: 'mutual', group: 'professional' },
  { key: 'vendor', label: 'Vendor', emoji: '📦', kind: 'mutual', group: 'professional' },
  { key: 'mentor', label: 'Mentor', emoji: '🎓', kind: 'mutual', group: 'professional' },
  { key: 'mentee', label: 'Mentee', emoji: '📚', kind: 'mutual', group: 'professional' },
  { key: 'classmate', label: 'Classmate', emoji: '🎒', kind: 'mutual', group: 'professional' },
  { key: 'teacher', label: 'Teacher', emoji: '🍎', kind: 'mutual', group: 'professional' },
  { key: 'student', label: 'Student', emoji: '📖', kind: 'mutual', group: 'professional' },
  // Community
  { key: 'wedding_crew', label: 'Wedding crew', emoji: '💒', kind: 'mutual', group: 'community' },
  { key: 'teammate', label: 'Teammate', emoji: '⚽', kind: 'mutual', group: 'community' },
  { key: 'fellow_member', label: 'Fellow member', emoji: '🎗️', kind: 'mutual', group: 'community' },
];

/**
 * Feature gate for the "Set relationship" UI. The NarraGraph relationship contract has shipped
 * (the four named types + the private interest store). The picker renders the full taxonomy; wiring
 * the selection to the real propose/interest endpoints is the remaining seam in lib/relationships.ts.
 */
export const RELATIONSHIP_PICKER_ENABLED = true;
