const LINK_PATTERN =
  /(https?:\/\/|www\.|\bwa\.me\b|\b[a-z0-9-]+\.(com|pk|net|org|io|co|app|xyz|info|me|shop|online|site|biz|edu|gov)\b)/i;

const MARKUP_PATTERN = /<[^>]*>|javascript:|\bon[a-z]{2,20}\s*=|\beval\s*\(|\bdocument\.|\bwindow\.|\bsrcdoc\b|data:text\/html/i;

export const CHAT_SUSPENSION_HOURS = 24;

export function containsLink(text: string): boolean {
  return LINK_PATTERN.test(text);
}

export function containsMarkup(text: string): boolean {
  return MARKUP_PATTERN.test(text);
}
