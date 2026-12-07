import { describe, expect, it } from 'vitest';
import { OTHER_CITY, resolveRegistrationCity } from '../src/lib/registrationCity';

describe('registration city selection', () => {
  const cities = ['Karachi', 'Lahore'];

  it('uses the exact selected city without silently replacing it', () => {
    expect(resolveRegistrationCity('Lahore', '', false, cities)).toBe('Lahore');
    expect(resolveRegistrationCity('Lahor', '', false, cities)).toBeNull();
    expect(resolveRegistrationCity('lahore', '', false, cities)).toBeNull();
  });

  it('does not submit a hidden or unavailable city after a role or policy change', () => {
    expect(resolveRegistrationCity('Lahore', '', false, ['Karachi'])).toBeNull();
    expect(resolveRegistrationCity('', '', false, [])).toBeNull();
    expect(resolveRegistrationCity(OTHER_CITY, 'Sukkur', false, cities)).toBeNull();
  });

  it('allows customers to enter a city and rejects an empty manual value', () => {
    expect(resolveRegistrationCity(OTHER_CITY, '  Sukkur  ', true, cities)).toBe('Sukkur');
    expect(resolveRegistrationCity(OTHER_CITY, '   ', true, cities)).toBeNull();
  });
});
