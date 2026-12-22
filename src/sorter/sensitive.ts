const CREDENTIAL_WORDS =
  /\b(?:access keys?|api keys?|passwords?|passwds?|secrets?|tokens?|credentials?|jwts?|pws?)\b/i;
const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;

function looksLikeToken(text: string): boolean {
  const stripped = text.replace(/\bhttps?:\/\/\S+/gi, " ");
  for (const match of stripped.matchAll(/[A-Za-z0-9_-]{20,}/g)) {
    const token = match[0];
    if (/[a-z]/.test(token) && /[A-Z]/.test(token) && /\d/.test(token)) return true;
  }
  return false;
}

export function sensitiveWarnings(text: string): string[] {
  const warnings: string[] = [];
  if (looksLikeToken(text)) warnings.push("looks like a key or token");
  if (CREDENTIAL_WORDS.test(text)) warnings.push("mentions a credential");
  if (PRIVATE_KEY.test(text)) warnings.push("contains a private key");
  return warnings;
}
