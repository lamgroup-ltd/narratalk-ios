/**
 * Kinship / address map for the relationship question card.
 *
 * Q1 asks "who is this person to you" (language-agnostic roles). Q2 asks "how do you address
 * them" with options specific to the language (Vietnamese seed here). Picking an option yields
 * the addressee term (2nd person) and self term (1st person) that get stored in NarraGraph and,
 * via the register, fed to NarraLanguage so translations use the right pronouns.
 *
 * This is a UI seed. Per the spec it graduates to NarraLanguage GET /v1/address_options so the
 * whole ecosystem shares one canonical map (docs/NarraNetwork_Relationship_Aware_Address_Spec.txt,
 * Phase 4). Languages without relational address simply have no entry and skip Q2.
 */

export interface RoleOption {
  key: string; // normalized role group
  label: string; // shown in Q1
}

export interface AddressChoice {
  addresseeTerm: string; // how I address them (2nd person), e.g. 'Cô'
  selfTerm: string; // how I refer to myself (1st person), e.g. 'cháu'
  role: string; // normalized role stored alongside the terms
  gloss?: string; // one-line disambiguation shown in Q2
}

// Q1 roles. Free text maps to the nearest of these on the consumer side if needed.
export const RELATIONSHIP_ROLES: RoleOption[] = [
  { key: 'mother', label: 'Mom' },
  { key: 'father', label: 'Dad' },
  { key: 'older_brother', label: 'Older brother' },
  { key: 'younger_brother', label: 'Younger brother' },
  { key: 'older_sister', label: 'Older sister' },
  { key: 'younger_sister', label: 'Younger sister' },
  { key: 'aunt', label: 'Aunt' },
  { key: 'uncle', label: 'Uncle' },
  { key: 'grandmother', label: 'Grandma' },
  { key: 'grandfather', label: 'Grandpa' },
  { key: 'friend', label: 'Friend' },
  { key: 'partner', label: 'Partner' },
  { key: 'staff', label: 'Staff / coworker' },
  { key: 'boss', label: 'Boss' },
];

// Vietnamese. addresseeTerm = how you address them, selfTerm = how you refer to yourself.
const VI: Record<string, AddressChoice[]> = {
  mother: [
    { addresseeTerm: 'Mẹ', selfTerm: 'con', role: 'mother', gloss: 'North' },
    { addresseeTerm: 'Má', selfTerm: 'con', role: 'mother', gloss: 'South' },
  ],
  father: [
    { addresseeTerm: 'Bố', selfTerm: 'con', role: 'father', gloss: 'North' },
    { addresseeTerm: 'Ba', selfTerm: 'con', role: 'father', gloss: 'South' },
  ],
  older_brother: [{ addresseeTerm: 'Anh', selfTerm: 'em', role: 'older_brother' }],
  younger_brother: [
    { addresseeTerm: 'Em', selfTerm: 'anh', role: 'younger_brother', gloss: 'you are his older brother' },
    { addresseeTerm: 'Em', selfTerm: 'chị', role: 'younger_brother', gloss: 'you are his older sister' },
  ],
  older_sister: [{ addresseeTerm: 'Chị', selfTerm: 'em', role: 'older_sister' }],
  younger_sister: [
    { addresseeTerm: 'Em', selfTerm: 'anh', role: 'younger_sister', gloss: 'you are her older brother' },
    { addresseeTerm: 'Em', selfTerm: 'chị', role: 'younger_sister', gloss: 'you are her older sister' },
  ],
  aunt: [
    { addresseeTerm: 'Cô', selfTerm: 'cháu', role: 'paternal_aunt', gloss: "father's younger sister" },
    { addresseeTerm: 'Dì', selfTerm: 'cháu', role: 'maternal_aunt', gloss: "mother's sister" },
    { addresseeTerm: 'Bác', selfTerm: 'cháu', role: 'elder_aunt', gloss: 'older sibling of a parent' },
    { addresseeTerm: 'Thím', selfTerm: 'cháu', role: 'aunt_in_law_paternal', gloss: "wife of father's younger brother" },
    { addresseeTerm: 'Mợ', selfTerm: 'cháu', role: 'aunt_in_law_maternal', gloss: "wife of mother's brother" },
  ],
  uncle: [
    { addresseeTerm: 'Chú', selfTerm: 'cháu', role: 'paternal_uncle', gloss: "father's younger brother" },
    { addresseeTerm: 'Cậu', selfTerm: 'cháu', role: 'maternal_uncle', gloss: "mother's brother" },
    { addresseeTerm: 'Bác', selfTerm: 'cháu', role: 'elder_uncle', gloss: 'older sibling of a parent' },
  ],
  grandmother: [{ addresseeTerm: 'Bà', selfTerm: 'cháu', role: 'grandmother' }],
  grandfather: [{ addresseeTerm: 'Ông', selfTerm: 'cháu', role: 'grandfather' }],
  friend: [
    { addresseeTerm: 'Bạn', selfTerm: 'mình', role: 'friend', gloss: 'same age, casual' },
    { addresseeTerm: 'Anh', selfTerm: 'em', role: 'friend_older_m', gloss: 'an older male friend' },
    { addresseeTerm: 'Chị', selfTerm: 'em', role: 'friend_older_f', gloss: 'an older female friend' },
    { addresseeTerm: 'Em', selfTerm: 'anh', role: 'friend_younger_m', gloss: 'a younger friend, you are male' },
    { addresseeTerm: 'Em', selfTerm: 'chị', role: 'friend_younger_f', gloss: 'a younger friend, you are female' },
  ],
  partner: [
    { addresseeTerm: 'Em', selfTerm: 'anh', role: 'partner', gloss: 'you are the man' },
    { addresseeTerm: 'Anh', selfTerm: 'em', role: 'partner', gloss: 'you are the woman' },
  ],
  staff: [
    { addresseeTerm: 'Em', selfTerm: 'anh', role: 'staff_younger_m', gloss: 'they are younger, you are male' },
    { addresseeTerm: 'Em', selfTerm: 'chị', role: 'staff_younger_f', gloss: 'they are younger, you are female' },
    { addresseeTerm: 'Anh', selfTerm: 'em', role: 'staff_older_m', gloss: 'they are an older man' },
    { addresseeTerm: 'Chị', selfTerm: 'em', role: 'staff_older_f', gloss: 'they are an older woman' },
  ],
  boss: [
    { addresseeTerm: 'Sếp', selfTerm: 'em', role: 'boss' },
    { addresseeTerm: 'Anh', selfTerm: 'em', role: 'boss_m', gloss: 'older man' },
    { addresseeTerm: 'Chị', selfTerm: 'em', role: 'boss_f', gloss: 'older woman' },
  ],
};

const BY_LANGUAGE: Record<string, Record<string, AddressChoice[]>> = { vi: VI };

/** Base language tag, e.g. 'vi-North' -> 'vi'. */
function baseLang(language: string): string {
  return (language.split('-')[0] || language).toLowerCase();
}

/** Does this language use relational address terms (so Q2 is worth asking)? */
export function languageHasRelationalAddress(language: string): boolean {
  return Boolean(BY_LANGUAGE[baseLang(language)]);
}

/** Address choices for a role in a language. Empty when the language has no relational address. */
export function addressChoices(language: string, roleKey: string): AddressChoice[] {
  return BY_LANGUAGE[baseLang(language)]?.[roleKey] ?? [];
}
