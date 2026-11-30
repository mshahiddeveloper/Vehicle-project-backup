import { Type } from 'class-transformer';
import { IsNotEmpty, IsNumber, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { NoHtmlTags } from '../../../common/validators/no-html.validator.js';
import { IsSafeUrl } from '../../../common/validators/safe-url.validator.js';

export class SubmitPaymentProofDto {
  @IsOptional()
  @IsString()
  planId?: string;

  @IsOptional()
  @IsString()
  subscriptionId?: string;

  @IsString()
  @IsNotEmpty()
  paymentMethodId!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  @NoHtmlTags()
  transactionRef!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  @IsSafeUrl()
  proofUrl?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  amount?: number;
}
