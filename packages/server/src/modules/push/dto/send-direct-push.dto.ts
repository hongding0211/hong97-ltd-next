import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator'
import type { ApnsInterruptionLevel } from '../types'

const INTERRUPTION_LEVELS: ApnsInterruptionLevel[] = [
  'passive',
  'active',
  'time-sensitive',
  'critical',
]

export class SendDirectPushDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(512)
  token: string

  @IsOptional()
  @IsString()
  @MaxLength(256)
  title?: string

  @IsOptional()
  @IsString()
  @MaxLength(256)
  subtitle?: string

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  body?: string

  @IsOptional()
  @IsString()
  @MaxLength(128)
  group?: string

  @IsOptional()
  @IsString()
  @MaxLength(1024)
  url?: string

  @IsOptional()
  @IsString()
  @MaxLength(1024)
  icon?: string

  @IsOptional()
  @IsString()
  @MaxLength(1024)
  image?: string

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  copy?: string

  @IsOptional()
  @IsString()
  @MaxLength(128)
  sound?: string

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(99999)
  badge?: number

  @IsOptional()
  @IsString()
  @IsIn(INTERRUPTION_LEVELS)
  level?: ApnsInterruptionLevel

  @IsOptional()
  @IsString()
  @MaxLength(64)
  collapseId?: string

  @IsOptional()
  @IsBoolean()
  mutableContent?: boolean

  @IsOptional()
  @IsObject()
  extra?: Record<string, unknown>
}
