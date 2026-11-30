import {
  registerDecorator,
  ValidationArguments,
  ValidationOptions,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';

export interface SafeUrlOptions {
  allowDataImage?: boolean;
  allowImageObject?: boolean;
}

const SAFE_RELATIVE_PATH_REGEX = /^\/(?![/\\])[^\s<>"]*$/;
const SAFE_DATA_IMAGE_REGEX = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i;

function hasControlCharacters(str: string): boolean {
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 32 || code === 127) {
      return true;
    }
  }
  return false;
}

export function isSafeUrlString(value: unknown, options: SafeUrlOptions = {}): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value !== 'string') return false;
  if (hasControlCharacters(value)) return false;

  const trimmed = value.trim();
  if (!trimmed) return true;
  if (/[<>]/.test(trimmed)) return false;

  if (trimmed.startsWith('/')) {
    return SAFE_RELATIVE_PATH_REGEX.test(trimmed);
  }

  if (/^data:/i.test(trimmed)) {
    if (options.allowDataImage === false) {
      return false;
    }
    return SAFE_DATA_IMAGE_REGEX.test(trimmed);
  }

  if (/^https?:\/\//i.test(trimmed)) {
    if (/\s/.test(trimmed)) return false;
    try {
      const parsed = new URL(trimmed);
      return (
        (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
        Boolean(parsed.hostname)
      );
    } catch {
      return false;
    }
  }

  return false;
}

@ValidatorConstraint({ name: 'isSafeUrl', async: false })
export class IsSafeUrlConstraint implements ValidatorConstraintInterface {
  validate(value: unknown, args: ValidationArguments): boolean {
    if (value === undefined || value === null) return true;
    const options = (args.constraints?.[0] as SafeUrlOptions | undefined) || {};

    if (options.allowImageObject && typeof value === 'object' && !Array.isArray(value)) {
      const obj = value as Record<string, unknown>;
      const hasUrl = typeof obj.url === 'string' && obj.url.trim().length > 0;
      const hasOriginalUrl =
        typeof obj.originalUrl === 'string' && obj.originalUrl.trim().length > 0;
      if (!hasUrl && !hasOriginalUrl) return false;
      if (obj.url !== undefined && !isSafeUrlString(obj.url, options)) return false;
      if (obj.originalUrl !== undefined && !isSafeUrlString(obj.originalUrl, options)) {
        return false;
      }
      return true;
    }

    return isSafeUrlString(value, options);
  }

  defaultMessage(): string {
    return '$property must be a valid http(s) URL, relative path, or safe image data URI';
  }
}

export function IsSafeUrl(
  options?: SafeUrlOptions & ValidationOptions,
) {
  const { allowDataImage, allowImageObject, ...validationOptions } = options || {};
  const constraintOptions: SafeUrlOptions = { allowDataImage, allowImageObject };

  return function (object: object, propertyName: string) {
    registerDecorator({
      target: object.constructor,
      propertyName,
      options: validationOptions,
      constraints: [constraintOptions],
      validator: IsSafeUrlConstraint,
    });
  };
}
