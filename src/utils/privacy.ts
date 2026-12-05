export const GEMINI_TERMS_URL = 'https://ai.google.dev/gemini-api/terms';

export const PROVIDER_DISCLOSURE_PARAGRAPHS = [
  "BriefReady sends your request to Google's Gemini free-tier API for AI-assisted requirement extraction. Google uses submitted content and generated responses to improve and develop its services. Human reviewers may also process this content.",
  'Use synthetic or appropriately redacted requests only. Do not submit personal information, confidential client data, credentials or sensitive business information.',
  'Manual Mode processes your requirements locally without sending your project request to Gemini.',
] as const;

export const CONSENT_CHECKBOX_LABEL =
  'I understand the above and consent to sending this request to Google Gemini for analysis.';

export const ELIGIBILITY_NOTICE =
  'The free-tier AI demo is intended for eligible adults in supported regions (including India) and is not intended for users in the EEA, Switzerland, or the UK.';

export function getProviderDisclosureConfig(): string {
  const env = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env;
  return env?.VITE_BRIEFREADY_PROVIDER_DISCLOSURE?.trim() ?? '';
}
