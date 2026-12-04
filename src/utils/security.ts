/**
 * Security utilities to protect against Formula Injection / CSV Injection (CWE-1236),
 * unsafe URL schemes (XSS via javascript:), and untrusted data URLs.
 */

const SAFE_IMAGE_DATA_URL_REGEX = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX_SIGNATURE_DATA_URL_LENGTH = 300_000;

/**
 * Sanitizes a cell value before writing to Google Sheets, Excel (.xlsx), or CSV.
 * Prefixes strings starting with formula trigger characters (=, +, -, @, \t, \r, \n)
 * — including when preceded by leading whitespace — with a single apostrophe (')
 * so spreadsheet software treats them as plain text.
 */
export function sanitizeCellValue(val: unknown): string {
  if (val === null || val === undefined) return '';
  const str = String(val);
  const trimmed = str.trim();

  // Standalone hyphen or strictly numeric values (e.g. "-", "-12", "100.5") remain untouched
  if (trimmed === '' || trimmed === '-' || /^-?\d+([.,]\d+)?$/.test(trimmed)) {
    return str;
  }

  // Block formula trigger characters at start or after leading whitespace/control chars
  if (/^[\s]*[=+\-@\t\r\n]/.test(str)) {
    return `'${str}`;
  }

  return str;
}

/**
 * Validates that an external URL uses HTTPS and (optionally) matches an allowlisted host.
 * Prevents XSS via javascript:/data: URIs and open-redirect/phishing links.
 */
export function sanitizeExternalUrl(url?: string | null, allowedHosts?: string[]): string | null {
  if (!url || typeof url !== 'string') return null;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== 'https:') return null;
    if (allowedHosts && allowedHosts.length > 0) {
      const host = parsed.hostname.toLowerCase();
      if (!allowedHosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`))) {
        return null;
      }
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Validates that a signature image is strictly a bounded base64 raster image data URL.
 * Rejects SVG (potential script execution), external URLs (tracking/SSRF), or oversized payloads.
 */
export function sanitizeImageDataUrl(url?: string | null): string | null {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_SIGNATURE_DATA_URL_LENGTH) {
    return null;
  }
  return SAFE_IMAGE_DATA_URL_REGEX.test(trimmed) ? trimmed : null;
}
