const CONTACT_LENGTH = 11;
const CONTACT_PATTERN = /^03\d{9}$/;
const CONTACT_ERROR = 'Phone must be 11 digits and start with 03';

export function digitsOnly(value: unknown): string {
  return String(value ?? '').replace(/\D/g, '');
}

export function parseContact(
  value: unknown,
  { required = false }: { required?: boolean } = {},
): { ok: true; value: string | null } | { ok: false; error: string } {
  const digits = digitsOnly(value);
  if (!digits) {
    if (required) {
      return { ok: false, error: 'Phone is required' };
    }
    return { ok: true, value: null };
  }
  if (!CONTACT_PATTERN.test(digits)) {
    return { ok: false, error: CONTACT_ERROR };
  }
  return { ok: true, value: digits };
}

export { CONTACT_ERROR, CONTACT_LENGTH };
