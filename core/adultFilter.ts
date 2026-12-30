const ADULT_PATTERN =
  /\b(xxx|porn|porno|adult|adults|erotic|erotica|nsfw|18\+|for adults|adult only|hentai|sex|brazzers|playboy|hustler|redlight)\b/i;

export function isAdultLabel(text: string | undefined | null): boolean {
  if (!text) return false;
  return ADULT_PATTERN.test(text) || text.toLowerCase().includes('18+');
}
