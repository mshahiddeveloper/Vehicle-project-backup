const ACCOUNT_FIELDS = [
  'bankTitle', 'bankName', 'accountNumber', 'iban', 'easypaisaTitle',
  'easypaisaNumber', 'jazzcashTitle', 'jazzcashNumber', 'raastId',
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function publicPaymentMethods(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) return {};

  const result: Record<string, unknown> = {};
  for (const key of ACCOUNT_FIELDS) {
    if (typeof value[key] === 'string') result[key] = value[key];
  }
  if (Array.isArray(value.customMethods)) {
    result.customMethods = value.customMethods.filter(isRecord).map((method) => {
      const clean: Record<string, unknown> = {};
      for (const key of ['id', 'label', 'accountTitle', 'accountNumber', 'instructions']) {
        if (typeof method[key] === 'string') clean[key] = method[key];
      }
      if (typeof method.isActive === 'boolean') clean.isActive = method.isActive;
      return clean;
    });
  }
  return result;
}

export function isManualPaymentMethodsInput(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const allowedFields = new Set<string>([...ACCOUNT_FIELDS, 'customMethods']);
  if (Object.keys(value).some((key) => !allowedFields.has(key))) return false;
  if (ACCOUNT_FIELDS.some((key) => value[key] !== undefined && (typeof value[key] !== 'string' || value[key].length > 150))) return false;
  if (value.customMethods === undefined) return true;
  if (!Array.isArray(value.customMethods) || value.customMethods.length > 50) return false;
  const customFields = new Set(['id', 'label', 'accountTitle', 'accountNumber', 'instructions', 'isActive']);
  return value.customMethods.every((method: unknown) =>
    isRecord(method) &&
    Object.keys(method).every((key) => customFields.has(key)) &&
    ['id', 'label', 'accountTitle', 'accountNumber', 'instructions'].every(
      (key) => method[key] === undefined || (typeof method[key] === 'string' && method[key].length <= 1000)
    ) &&
    (method.isActive === undefined || typeof method.isActive === 'boolean')
  );
}
