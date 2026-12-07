export function getPaymentSlipError(file: Pick<File, 'size' | 'type'>): string | null {
  if (
    file.size <= 0 ||
    file.size > 5 * 1024 * 1024 ||
    !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)
  ) {
    return 'Please select a non-empty JPG, PNG or WebP image no larger than 5MB.';
  }
  return null;
}
