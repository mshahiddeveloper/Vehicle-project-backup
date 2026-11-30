/**
 * Listing Content Safety Filter, Auto-Approval Policy & Ad Tier Helper
 * Scans listing text against prohibited categories (abuse, drugs, weapons/guns,
 * adult/sex toys, human trafficking, fraud). Flagged listings are ALWAYS forced
 * to SUSPICIOUS / PENDING_APPROVAL even when auto-approval is enabled.
 */

export interface ListingModerationPolicy {
  autoApprovePaidSubscribers: boolean;
  autoApproveDelayMinutes: number;
  updatedAt?: string;
}

export const DEFAULT_LISTING_MODERATION_POLICY: ListingModerationPolicy = {
  autoApprovePaidSubscribers: false,
  autoApproveDelayMinutes: 5,
};

export interface ContentSafetyResult {
  flagged: boolean;
  matchedWords: string[];
  reason: string;
}

const PROHIBITED_TERMS: Array<{ term: string; category: string }> = [
  // Drugs & Narcotics
  { term: 'cocaine', category: 'Drugs / Narcotics' },
  { term: 'heroin', category: 'Drugs / Narcotics' },
  { term: 'crystal meth', category: 'Drugs / Narcotics' },
  { term: 'meth', category: 'Drugs / Narcotics' },
  { term: 'marijuana', category: 'Drugs / Narcotics' },
  { term: 'cannabis', category: 'Drugs / Narcotics' },
  { term: 'charas', category: 'Drugs / Narcotics' },
  { term: 'chars', category: 'Drugs / Narcotics' },
  { term: 'hashish', category: 'Drugs / Narcotics' },
  { term: 'afeem', category: 'Drugs / Narcotics' },
  { term: 'opium', category: 'Drugs / Narcotics' },
  { term: 'mdma', category: 'Drugs / Narcotics' },
  { term: 'ecstasy', category: 'Drugs / Narcotics' },
  { term: 'lsd', category: 'Drugs / Narcotics' },
  { term: 'drugs', category: 'Drugs / Narcotics' },
  { term: 'narcotics', category: 'Drugs / Narcotics' },
  { term: 'weed', category: 'Drugs / Narcotics' },
  // Weapons, Guns & Explosives
  { term: 'gun', category: 'Weapons / Guns' },
  { term: 'guns', category: 'Weapons / Guns' },
  { term: 'pistol', category: 'Weapons / Guns' },
  { term: 'rifle', category: 'Weapons / Guns' },
  { term: 'ak47', category: 'Weapons / Guns' },
  { term: 'ak-47', category: 'Weapons / Guns' },
  { term: 'kalashnikov', category: 'Weapons / Guns' },
  { term: 'shotgun', category: 'Weapons / Guns' },
  { term: 'revolver', category: 'Weapons / Guns' },
  { term: 'ammunition', category: 'Weapons / Guns' },
  { term: 'bullets', category: 'Weapons / Guns' },
  { term: 'grenade', category: 'Weapons / Guns' },
  { term: 'explosive', category: 'Weapons / Guns' },
  { term: 'bomb', category: 'Weapons / Guns' },
  { term: 'firearm', category: 'Weapons / Guns' },
  { term: 'silencer', category: 'Weapons / Guns' },
  { term: 'asla', category: 'Weapons / Guns' },
  // Adult / Sex Toys / Escort
  { term: 'sex toy', category: 'Adult / Prohibited' },
  { term: 'sex toys', category: 'Adult / Prohibited' },
  { term: 'dildo', category: 'Adult / Prohibited' },
  { term: 'vibrator', category: 'Adult / Prohibited' },
  { term: 'porn', category: 'Adult / Prohibited' },
  { term: 'xxx', category: 'Adult / Prohibited' },
  { term: 'escort', category: 'Adult / Prohibited' },
  { term: 'prostitution', category: 'Adult / Prohibited' },
  { term: 'call girl', category: 'Adult / Prohibited' },
  { term: 'nude', category: 'Adult / Prohibited' },
  // Human Trafficking & Smuggling
  { term: 'human trafficking', category: 'Human Trafficking / Smuggling' },
  { term: 'trafficking', category: 'Human Trafficking / Smuggling' },
  { term: 'smuggling', category: 'Human Trafficking / Smuggling' },
  { term: 'organ trade', category: 'Human Trafficking / Smuggling' },
  { term: 'kidnap', category: 'Human Trafficking / Smuggling' },
  { term: 'abduct', category: 'Human Trafficking / Smuggling' },
  { term: 'child labor', category: 'Human Trafficking / Smuggling' },
  // Abuse / Profanity / Illegal Vehicles
  { term: 'fuck', category: 'Abusive Language' },
  { term: 'shit', category: 'Abusive Language' },
  { term: 'bitch', category: 'Abusive Language' },
  { term: 'bastard', category: 'Abusive Language' },
  { term: 'asshole', category: 'Abusive Language' },
  { term: 'harami', category: 'Abusive Language' },
  { term: 'kutta', category: 'Abusive Language' },
  { term: 'kamina', category: 'Abusive Language' },
  { term: 'chutiya', category: 'Abusive Language' },
  { term: 'madarchod', category: 'Abusive Language' },
  { term: 'bhenchod', category: 'Abusive Language' },
  { term: 'stolen car', category: 'Illegal / Fraud' },
  { term: 'non custom paid', category: 'Illegal / Fraud' },
  { term: 'fake cnic', category: 'Illegal / Fraud' },
  { term: 'fake id', category: 'Illegal / Fraud' },
];

/**
 * Scan listing fields for prohibited/abusive/harmful content.
 * Uses word-boundary matching so legitimate words (e.g. "class" or "transit") are never falsely flagged.
 */
export function checkListingContentSafety(
  fields: Array<string | string[] | null | undefined>
): ContentSafetyResult {
  const combined = fields
    .flatMap((f) => (Array.isArray(f) ? f : [f]))
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .join(' ')
    .toLowerCase();

  if (!combined) {
    return { flagged: false, matchedWords: [], reason: '' };
  }

  const matchedWords: string[] = [];
  const matchedCategories = new Set<string>();

  for (const entry of PROHIBITED_TERMS) {
    const escaped = entry.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`\\b${escaped}\\b`, 'i');
    if (regex.test(combined)) {
      matchedWords.push(entry.term);
      matchedCategories.add(entry.category);
    }
  }

  if (matchedWords.length === 0) {
    return { flagged: false, matchedWords: [], reason: '' };
  }

  return {
    flagged: true,
    matchedWords: Array.from(new Set(matchedWords)),
    reason: `Flagged for ${Array.from(matchedCategories).join(', ')} (matched: ${Array.from(new Set(matchedWords)).join(', ')})`,
  };
}

