/**
 * Frontend service seam for "Set relationship" (mobile).
 *
 * The NarraGraph relationship contract has shipped (the named types plus the full taxonomy whitelist,
 * and the private-interest store). This calls the narratalk-api BFF, which proxies to NarraGraph
 * acting as the user. Mirrors the web seam in apps/narratalk-web/src/lib/relationships.ts.
 *
 *   mutual  -> proposeRelationship; the edge is 'pending' until the other person confirms.
 *   private -> addInterest; owner-only, never visible to them, so 'saved' immediately.
 */
import { api } from './api';
import type { RelationshipChoice } from '@narratalk/domain';

/** What the UI should reflect: a mutual choice is 'pending' (awaiting their confirm); a private one
 *  is 'saved' (owner-only, done). */
export type RelationshipApplyState = 'pending' | 'saved';

export async function applyRelationshipChoice(
  bearer: string,
  otherIdentityId: string,
  choice: RelationshipChoice,
): Promise<RelationshipApplyState> {
  if (choice.kind === 'private') {
    await api.addInterest(bearer, otherIdentityId);
    return 'saved';
  }
  // choice.key is the exact NarraGraph relationship type string (see relationship-choices.ts).
  await api.proposeRelationship(bearer, otherIdentityId, choice.key);
  return 'pending';
}
