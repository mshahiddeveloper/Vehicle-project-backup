import {
  registerDecorator,
  ValidationOptions,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';

const HTML_OR_SCRIPT_PATTERN = /<[^>]*>|javascript:|on\w+\s*=/i;

@ValidatorConstraint({ name: 'noHtmlTags', async: false })
export class NoHtmlTagsConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (value === undefined || value === null) return true;
    if (typeof value !== 'string') return false;
    return !HTML_OR_SCRIPT_PATTERN.test(value);
  }

  defaultMessage(): string {
    return '$property must not contain HTML tags or script payloads';
  }
}

export function NoHtmlTags(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      target: object.constructor,
      propertyName,
      options: validationOptions,
      constraints: [],
      validator: NoHtmlTagsConstraint,
    });
  };
}
