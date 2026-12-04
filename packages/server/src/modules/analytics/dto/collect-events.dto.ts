import { Type } from 'class-transformer'
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator'

export const ALLOWED_ANALYTICS_EVENT_TYPES = ['pv', 'click', 'imp'] as const
export type AnalyticsEventType = (typeof ALLOWED_ANALYTICS_EVENT_TYPES)[number]

export class AnalyticsEventItemDto {
  @IsString()
  @MaxLength(64)
  id: string

  @IsString()
  @IsIn(ALLOWED_ANALYTICS_EVENT_TYPES)
  t: AnalyticsEventType

  @IsOptional()
  @IsNumber()
  ts?: number

  @IsString()
  @MaxLength(256)
  path: string

  @IsOptional()
  @IsString()
  @MaxLength(128)
  target?: string

  @IsOptional()
  @IsObject()
  props?: Record<string, unknown>
}

export class CollectEventsDto {
  @IsOptional()
  @IsString()
  @MaxLength(64)
  site?: string

  @IsOptional()
  @IsString()
  @MaxLength(64)
  vid?: string

  @IsOptional()
  @IsString()
  @MaxLength(64)
  sid?: string

  @IsOptional()
  @IsString()
  @MaxLength(16)
  locale?: string

  @IsOptional()
  @IsString()
  @MaxLength(512)
  referrer?: string

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => AnalyticsEventItemDto)
  events: AnalyticsEventItemDto[]
}
