import { IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { NoHtmlTags } from '../../../common/validators/no-html.validator.js';
import { IsSafeUrl } from '../../../common/validators/safe-url.validator.js';

export class CreateConversationDto {
  @IsOptional()
  @IsString()
  @MaxLength(60)
  bookingRef?: string;

  @IsOptional()
  @IsString()
  listingId?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  customerPhone!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  @NoHtmlTags()
  customerName!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  listerPhone!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  @NoHtmlTags()
  listerName!: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  @NoHtmlTags()
  initialMessage?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  @NoHtmlTags()
  about?: string;
}

export class SendChatMessageDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  @NoHtmlTags()
  senderName?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(4000)
  @NoHtmlTags()
  text!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  @IsSafeUrl()
  attachments?: string;
}

export class MarkChatReadDto {
  @IsOptional()
  @IsString()
  @IsIn(['CUSTOMER', 'LISTER', 'DRIVER', 'PROVIDER', 'AGENT', 'ADMIN'])
  role?: string;
}
