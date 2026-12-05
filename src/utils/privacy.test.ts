import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import App from '../App';
import {
  CONSENT_CHECKBOX_LABEL,
  GEMINI_TERMS_URL,
  PROVIDER_DISCLOSURE_PARAGRAPHS,
} from './privacy';

describe('privacy disclosure and consent controls', () => {
  it('exposes the exact required Google Gemini disclosure copy, terms URL, and consent checkbox wording', () => {
    const joined = PROVIDER_DISCLOSURE_PARAGRAPHS.join('\n\n');
    expect(joined).toContain(
      "BriefReady sends your request to Google's Gemini free-tier API for AI-assisted requirement extraction."
    );
    expect(joined).toContain(
      'Google uses submitted content and generated responses to improve and develop its services. Human reviewers may also process this content.'
    );
    expect(joined).toContain(
      'Use synthetic or appropriately redacted requests only. Do not submit personal information, confidential client data, credentials or sensitive business information.'
    );
    expect(joined).toContain(
      'Manual Mode processes your requirements locally without sending your project request to Gemini.'
    );
    expect(GEMINI_TERMS_URL).toBe('https://ai.google.dev/gemini-api/terms');
    expect(CONSENT_CHECKBOX_LABEL).toBe(
      'I understand the above and consent to sending this request to Google Gemini for analysis.'
    );
  });

  it('renders disclosure, terms link, unchecked consent, and fail-closed state on Project Intake', () => {
    const html = renderToStaticMarkup(createElement(App));
    expect(html).toContain('https://ai.google.dev/gemini-api/terms');
    expect(html).toContain(CONSENT_CHECKBOX_LABEL);
    expect(html).toContain('Use Manual Mode');
    expect(html).toContain('Run Offline Demo (sample only)');
    expect(html).toContain('Live AI unavailable:');
    // Consent checkbox must never be checked by default
    expect(html).not.toMatch(/<input[^>]*type="checkbox"[^>]*checked/);
  });
});
