import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export const ALLOWED_ANALYTICS_EVENTS = [
  'listing_view',
  'unique_listing_view',
  'phone_click',
  'whatsapp_click',
  'chat_initiated',
  'booking_form_opened',
  'booking_request_submitted',
  'booking_confirmed',
  'booking_cancelled',
  'listing_shared',
  'profile_view',
] as const;

export class TrackAnalyticsDto {
  @IsString()
  @IsIn(ALLOWED_ANALYTICS_EVENTS)
  eventType!: string;

  @IsOptional()
  @IsString()
  listingId?: string;

  @IsOptional()
  @IsString()
  listerId?: string;

  @IsOptional()
  @IsString()
  visitorId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  countryCode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  serviceType?: string;

  @IsOptional()
  @IsIn(['WEB', 'MOBILE', 'DESKTOP', 'TABLET'])
  deviceType?: string;

  @IsOptional()
  metadata?: Record<string, any> | string;
}
