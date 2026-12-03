import { Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Model } from 'mongoose'
import { UserResponseDto } from './dto/user.response.dto'
import { User, UserDocument } from './schema/user.schema'

@Injectable()
export class UserService {
  constructor(@InjectModel(User.name) private userModel: Model<UserDocument>) {}

  mapUserToResponse(user: UserDocument): UserResponseDto {
    return {
      userId: user.userId,
      profile: user.profile,
    }
  }

  async findUsersByIds(userIds: string[]): Promise<UserResponseDto[]> {
    const users = await this.userModel.find({ userId: { $in: userIds } })
    return users.map((user) => this.mapUserToResponse(user))
  }

  async findUserById(userId: string): Promise<UserResponseDto> {
    const users = await this.findUsersByIds([userId])
    if (!users.length) {
      throw new Error('User not found')
    }
    return users[0]
  }

  async findPublicUsersByIds(userIds: string[]): Promise<UserResponseDto[]> {
    if (!userIds.length) {
      return []
    }
    return this.findUsersByIds([...new Set(userIds)])
  }

  async findPublicProfileById(userId: string): Promise<UserResponseDto | null> {
    const trimmedUserId = typeof userId === 'string' ? userId.trim() : ''
    if (!trimmedUserId || trimmedUserId.length > 128) {
      return null
    }

    const user = await this.userModel
      .findOne({ userId: trimmedUserId })
      .select({ userId: 1, profile: 1 })
      .lean()

    if (!user || !user.profile) {
      return null
    }

    const profile: UserResponseDto['profile'] = {
      name: user.profile.name ?? '',
    }

    if (user.profile.avatar !== undefined) {
      profile.avatar = user.profile.avatar
    }
    if (user.profile.bio !== undefined) {
      profile.bio = user.profile.bio
    }
    if (user.profile.gender !== undefined) {
      profile.gender = user.profile.gender
    }
    if (user.profile.birthday !== undefined) {
      profile.birthday = user.profile.birthday
    }

    return {
      userId: user.userId,
      profile,
    }
  }

  async searchPublicUsersByName(
    name: string,
    limit = 10,
  ): Promise<UserResponseDto[]> {
    const trimmedName = name.trim()
    if (!trimmedName) {
      return []
    }

    const users = await this.userModel
      .find({
        'profile.name': {
          $regex: trimmedName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
          $options: 'i',
        },
      })
      .limit(limit)
    return users.map((user) => this.mapUserToResponse(user))
  }

  async listPublicUsers(limit = 100): Promise<UserResponseDto[]> {
    const users = await this.userModel
      .find()
      .select({ userId: 1, profile: 1 })
      .sort({ 'profile.name': 1 })
      .limit(limit)
    return users.map((user) => this.mapUserToResponse(user))
  }

  async searchPublicUsers(
    search: string | undefined,
    page: number,
    pageSize: number,
    options?: {
      includeUserIds?: string[]
      excludeUserIds?: string[]
    },
  ): Promise<{ users: UserResponseDto[]; total: number }> {
    const trimmedSearch = search?.trim()
    const escapedSearch = trimmedSearch?.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const filters: Record<string, unknown>[] = []

    if (escapedSearch) {
      filters.push({
        $or: [
          { userId: { $regex: escapedSearch, $options: 'i' } },
          { 'profile.name': { $regex: escapedSearch, $options: 'i' } },
        ],
      })
    }
    if (options?.includeUserIds) {
      filters.push({ userId: { $in: options.includeUserIds } })
    }
    if (options?.excludeUserIds?.length) {
      filters.push({ userId: { $nin: options.excludeUserIds } })
    }

    const filter = filters.length > 1 ? { $and: filters } : filters[0] ?? {}

    const [users, total] = await Promise.all([
      this.userModel
        .find(filter)
        .select({ userId: 1, profile: 1 })
        .sort({ 'profile.name': 1, userId: 1 })
        .skip((page - 1) * pageSize)
        .limit(pageSize),
      this.userModel.countDocuments(filter),
    ])

    return {
      users: users.map((user) => this.mapUserToResponse(user)),
      total,
    }
  }
}
