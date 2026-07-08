/**
 * NarraDeepMind Phase 1 recommender: rule-based v0 (pure, deterministic, explainable).
 *
 * Ranks the relationship taxonomy down to the few most likely for a given pair, from signals the
 * substrates already hold. See docs/NarraDeepMind_Phase1_Recommender_Scope_v1.md.
 *
 * This is the ENGINE only (pure logic, no I/O). A thin narradeepmind-api service maps substrate data
 * (NarraGraph provenance + profile + edges, NarraLanguage de-identified register buckets) into
 * RecommendInputs and calls this. Building the engine does not stand up that service, so it respects
 * the "substrates solid in prod first" gate in the scope.
 *
 * Scope of v0: the relationship shortlist. The address register (Em / Chi / Co ...) is computed by the
 * existing register layer (NarraLanguage + the address routes), not duplicated here.
 *
 * Privacy: this reasons over de-identified buckets and coarse profile facts only (R3). It never reads
 * any private "Interested" marker (R9): interest is owner-only and must not influence what the OTHER
 * person is shown. The caller must not pass interest signals into RecommendInputs.
 */
import type { RelationshipGroup } from './relationship-choices';

export type Gender = 'female' | 'male' | 'nonbinary' | 'unknown';
export type RegisterBucket =
  | 'formal'
  | 'professional'
  | 'warm'
  | 'dating'
  | 'family'
  | 'neutral'
  | 'unknown';
export type RelativeAge = 'older' | 'younger' | 'same' | 'unknown';

export interface RecommendInputs {
  /** Is there a confirmed edge, a proposal, or an invite between us? If false we decline to guess. */
  connected: boolean;
  /** The other person's gender from their profile, if known. Drops impossible gendered types. */
  otherGender?: Gender;
  /** The other person's age relative to me, if known. Orders generational family types. */
  relativeAge?: RelativeAge;
  /** De-identified pragmatic register bucket from NarraLanguage. Never raw text. */
  registerBucket?: RegisterBucket;
  /** Graph signals from NarraGraph. */
  sharedEmployer?: boolean;
  sharedWeddingContext?: boolean;
  mutualFriends?: number;
}

export interface RecommendedType {
  type: string;
  group: RelationshipGroup;
  /** 0..1, relative to the top candidate. */
  confidence: number;
  rationale: string[];
}

export interface RelationshipRecommendation {
  /** Top candidates, ranked. Empty when we decline to guess. */
  shortlist: RecommendedType[];
  /** True when there is no connection at all, so the picker just shows the manual list. */
  abstained: boolean;
}

type GenderFit = 'female' | 'male' | 'any';
interface Candidate {
  type: string;
  group: RelationshipGroup;
  gender: GenderFit;
  /** For generational family types, the relative age they imply. */
  agePref?: 'older' | 'younger';
}

/**
 * The curated set the recommender ranks. The full ~52-type taxonomy stays one tap away under "More" in
 * the picker; the recommender only floats a smart few. Keep `type` strings in sync with the NarraGraph
 * whitelist / RELATIONSHIP_CHOICES.
 */
const CANDIDATES: Candidate[] = [
  // romantic
  { type: 'girlfriend', group: 'romantic', gender: 'female' },
  { type: 'boyfriend', group: 'romantic', gender: 'male' },
  { type: 'wife', group: 'romantic', gender: 'female' },
  { type: 'husband', group: 'romantic', gender: 'male' },
  { type: 'partner', group: 'romantic', gender: 'any' },
  // family
  { type: 'mother', group: 'family', gender: 'female', agePref: 'older' },
  { type: 'father', group: 'family', gender: 'male', agePref: 'older' },
  { type: 'older_sister', group: 'family', gender: 'female', agePref: 'older' },
  { type: 'younger_sister', group: 'family', gender: 'female', agePref: 'younger' },
  { type: 'older_brother', group: 'family', gender: 'male', agePref: 'older' },
  { type: 'younger_brother', group: 'family', gender: 'male', agePref: 'younger' },
  { type: 'aunt', group: 'family', gender: 'female', agePref: 'older' },
  { type: 'uncle', group: 'family', gender: 'male', agePref: 'older' },
  { type: 'cousin', group: 'family', gender: 'any' },
  // social
  { type: 'friend', group: 'social', gender: 'any' },
  { type: 'close_friend', group: 'social', gender: 'any' },
  { type: 'best_friend', group: 'social', gender: 'any' },
  { type: 'acquaintance', group: 'social', gender: 'any' },
  // professional
  { type: 'coworker', group: 'professional', gender: 'any' },
  { type: 'manager', group: 'professional', gender: 'any' },
  { type: 'client', group: 'professional', gender: 'any' },
  { type: 'mentor', group: 'professional', gender: 'any' },
  // community
  { type: 'wedding_crew', group: 'community', gender: 'any' },
  { type: 'teammate', group: 'community', gender: 'any' },
];

const ALL_GROUPS: RelationshipGroup[] = ['romantic', 'family', 'social', 'professional', 'community'];

export function recommendRelationship(
  inputs: RecommendInputs,
  limit = 5,
): RelationshipRecommendation {
  // Provenance gate: no connection at all -> do not guess, let the user pick manually.
  if (!inputs.connected) return { shortlist: [], abstained: true };

  const groupScore = {} as Record<RelationshipGroup, number>;
  const groupReason = {} as Record<RelationshipGroup, string[]>;
  for (const g of ALL_GROUPS) {
    groupScore[g] = 0;
    groupReason[g] = [];
  }
  // Connected with no other signal still implies at least a social tie.
  groupScore.social = 1;
  groupReason.social.push('you are connected');

  const reg = inputs.registerBucket ?? 'unknown';
  if (reg === 'professional' || reg === 'formal') {
    groupScore.professional += 3;
    groupReason.professional.push('formal register');
  } else if (reg === 'dating') {
    groupScore.romantic += 3;
    groupReason.romantic.push('dating register');
  } else if (reg === 'warm') {
    groupScore.romantic += 1;
    groupScore.social += 1;
    groupReason.romantic.push('warm register');
  } else if (reg === 'family') {
    groupScore.family += 3;
    groupReason.family.push('family address terms');
  }

  if (inputs.sharedEmployer) {
    groupScore.professional += 2;
    groupReason.professional.push('shared employer');
  }
  if (inputs.sharedWeddingContext) {
    groupScore.community += 2;
    groupReason.community.push('shared wedding context');
  }
  if ((inputs.mutualFriends ?? 0) > 0) {
    groupScore.social += 1;
    groupReason.social.push('mutual friends');
  }

  const gender = inputs.otherGender ?? 'unknown';
  const age = inputs.relativeAge ?? 'unknown';

  const scored: RecommendedType[] = [];
  for (const c of CANDIDATES) {
    // Gender filter: drop impossible gendered types when gender is known.
    if (gender === 'female' && c.gender === 'male') continue;
    if (gender === 'male' && c.gender === 'female') continue;

    let score = groupScore[c.group];
    const rationale = [...groupReason[c.group]];

    if (c.agePref && age !== 'unknown') {
      if (c.agePref === age) {
        score += 0.5;
        rationale.push(`${age} than you`);
      } else {
        score -= 0.5;
      }
    }

    if (score <= 0) continue;
    scored.push({ type: c.type, group: c.group, confidence: score, rationale });
  }

  scored.sort((a, b) => b.confidence - a.confidence);
  const max = scored.length > 0 ? scored[0]!.confidence : 1;
  const shortlist = scored.slice(0, limit).map((s) => ({
    ...s,
    confidence: Math.round((s.confidence / max) * 100) / 100,
  }));

  return { shortlist, abstained: false };
}
