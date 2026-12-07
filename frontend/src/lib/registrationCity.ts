export const OTHER_CITY = '__OTHER__';

/**
 * Resolves the city actually selected in the registration form. This is form
 * validation only; it is not an authorization or city-availability decision.
 */
export function resolveRegistrationCity(
  selection: string,
  customCity: string,
  isCustomer: boolean,
  availableCities: readonly string[]
): string | null {
  if (selection === OTHER_CITY) {
    return isCustomer ? customCity.trim() || null : null;
  }
  return availableCities.includes(selection) ? selection : null;
}
