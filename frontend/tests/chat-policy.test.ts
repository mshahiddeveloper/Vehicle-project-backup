import { describe, expect, it } from 'vitest';
import { containsLink, containsMarkup } from '../src/lib/chatPolicy';

describe('chat message policy', () => {
  it.each(['check https://evil.example', 'visit www.shop.pk', 'my site safar-deals.com', 'wa.me/923001234567'])(
    'blocks links: %s',
    (text) => expect(containsLink(text)).toBe(true)
  );

  it.each([
    'Is the car available tomorrow?',
    'Pickup at 10 am from DHA phase 5',
    'Price for 3 days is Rs 12,000.',
  ])('allows normal text: %s', (text) => {
    expect(containsLink(text)).toBe(false);
    expect(containsMarkup(text)).toBe(false);
  });

  it.each(['<script>alert(1)</script>', '<img src=x onerror=alert(1)>', 'javascript:alert(1)', 'eval(atob("x"))', 'document.cookie'])(
    'detects scripts and markup: %s',
    (text) => expect(containsMarkup(text)).toBe(true)
  );
});
