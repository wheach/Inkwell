const ALLOWED_EXTERNAL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

export interface UrlValidationResult {
  valid: boolean;
  normalized?: string;
  reason?: string;
}

export type ClassifiedLinkTarget =
  | { kind: 'external'; url: string }
  | { kind: 'anchor'; anchor: string }
  | { kind: 'local'; rawPath: string; anchor?: string }
  | { kind: 'invalid'; reason: string };

/**
 * Validates that a link is safe to launch in the OS external browser/client.
 * Strictly allows only http:, https:, and mailto: URLs.
 */
export function validateExternalUrl(raw: string): UrlValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false, reason: '链接地址为空' };
  }
  if (/[\u0000-\u001F\u007F]/.test(trimmed)) {
    return { valid: false, reason: '链接包含非法控制字符' };
  }

  let candidate = trimmed;
  if (/^www\.[^\s]+$/i.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  try {
    const parsed = new URL(candidate);
    if (!ALLOWED_EXTERNAL_PROTOCOLS.has(parsed.protocol.toLowerCase())) {
      return {
        valid: false,
        reason: `安全策略已拦截不支持的协议 (${parsed.protocol})`,
      };
    }
    return { valid: true, normalized: parsed.toString() };
  } catch {
    return { valid: false, reason: '无效的外部 URL 格式' };
  }
}

/**
 * Classifies a Markdown link href into external web URL, in-document #anchor, local file path, or invalid/blocked.
 */
export function classifyLinkTarget(rawHref: string): ClassifiedLinkTarget {
  const trimmed = rawHref.trim();
  if (!trimmed) {
    return { kind: 'invalid', reason: '链接地址为空' };
  }
  if (/[\u0000-\u001F\u007F]/.test(trimmed)) {
    return { kind: 'invalid', reason: '链接包含非法控制字符' };
  }

  // In-document heading anchor (#section)
  if (trimmed.startsWith('#')) {
    const rawAnchor = trimmed.slice(1);
    let anchor = rawAnchor;
    try {
      anchor = decodeURIComponent(rawAnchor);
    } catch {
      // Keep raw if malformed percent-encoding
    }
    return { kind: 'anchor', anchor };
  }

  const lower = trimmed.toLowerCase();
  // Dangerous script/data protocols
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('data:')
  ) {
    return { kind: 'invalid', reason: '出于安全策略，已拦截危险链接协议' };
  }

  // External http / https / mailto / www.
  if (
    lower.startsWith('http://') ||
    lower.startsWith('https://') ||
    lower.startsWith('mailto:') ||
    /^www\.[^\s]+$/i.test(trimmed)
  ) {
    const checked = validateExternalUrl(trimmed);
    if (!checked.valid || !checked.normalized) {
      return { kind: 'invalid', reason: checked.reason || '无效的外部 URL' };
    }
    return { kind: 'external', url: checked.normalized };
  }

  // file:// URL -> convert to local path
  if (lower.startsWith('file://')) {
    let localPart = trimmed.replace(/^file:\/+/i, '');
    // On Windows: file:///C:/foo -> C:/foo; on POSIX: file:///home/foo -> /home/foo
    if (!/^[a-zA-Z]:[\\/]/.test(localPart)) {
      localPart = `/${localPart}`;
    }
    const [pathOnly, anchorPart] = localPart.split('#');
    let decodedPath = pathOnly;
    try {
      decodedPath = decodeURIComponent(pathOnly);
    } catch {
      // Keep raw
    }
    return {
      kind: 'local',
      rawPath: decodedPath,
      anchor: anchorPart ? safeDecode(anchorPart) : undefined,
    };
  }

  // Reject other unknown URI schemes (e.g. custom-app://), except Windows drive letters like C:\foo
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) && !/^[a-zA-Z]:[\\/]/.test(trimmed)) {
    return { kind: 'invalid', reason: `不支持的链接协议: ${trimmed.split(':')[0]}:` };
  }

  // Relative or absolute local file path (may carry optional #anchor)
  const hashIdx = trimmed.indexOf('#');
  const rawFilePart = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;
  const rawAnchorPart = hashIdx >= 0 ? trimmed.slice(hashIdx + 1) : undefined;
  return {
    kind: 'local',
    rawPath: safeDecode(rawFilePart),
    anchor: rawAnchorPart ? safeDecode(rawAnchorPart) : undefined,
  };
}

function safeDecode(input: string): string {
  try {
    return decodeURIComponent(input);
  } catch {
    return input;
  }
}

/**
 * Generates a Typora/GitHub-compatible anchor slug for heading jump matching.
 */
export function slugifyHeading(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s+/g, '-');
}

/**
 * Returns true if the given string looks like a full external web URL (useful for paste-on-selection).
 */
export function isHttpUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!/^https?:\/\/[^\s]+$/i.test(trimmed)) {
    return false;
  }
  return validateExternalUrl(trimmed).valid;
}

/**
 * Normalizes a user-typed href in the link bubble (allows relative paths and anchors while rejecting dangerous schemes).
 */
export function sanitizeLinkHref(raw: string): UrlValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false, reason: '链接地址不能为空' };
  }
  if (/[\u0000-\u001F\u007F]/.test(trimmed)) {
    return { valid: false, reason: '链接地址包含非法字符' };
  }
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('data:')
  ) {
    return { valid: false, reason: '出于安全限制，不允许使用该链接协议' };
  }
  if (/^www\.[^\s]+$/i.test(trimmed)) {
    return { valid: true, normalized: `https://${trimmed}` };
  }
  return { valid: true, normalized: trimmed };
}
