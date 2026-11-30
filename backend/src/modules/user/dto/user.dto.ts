import { IsBoolean, IsNotEmpty, IsString } from 'class-validator';

export class ToggleDriverAvailabilityDto {
  @IsBoolean()
  isAvailable!: boolean;
}

export class ToggleSavedVehicleDto {
  @IsString()
  @IsNotEmpty()
  listingId!: string;
}
