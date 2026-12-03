import { UserService } from './user.service'

describe('UserService', () => {
  it('searches UID and name with an escaped fuzzy query and paginates', async () => {
    const query = {
      select: jest.fn().mockReturnThis(),
      sort: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      limit: jest
        .fn()
        .mockResolvedValue([{ userId: 'alice-1', profile: { name: 'Alice' } }]),
    }
    const userModel = {
      find: jest.fn(() => query),
      countDocuments: jest.fn().mockResolvedValue(41),
    }
    const service = new UserService(userModel as any)

    await expect(service.searchPublicUsers('alice.+', 2, 20)).resolves.toEqual({
      users: [{ userId: 'alice-1', profile: { name: 'Alice' } }],
      total: 41,
    })
    expect(userModel.find).toHaveBeenCalledWith({
      $or: [
        { userId: { $regex: 'alice\\.\\+', $options: 'i' } },
        { 'profile.name': { $regex: 'alice\\.\\+', $options: 'i' } },
      ],
    })
    expect(query.skip).toHaveBeenCalledWith(20)
    expect(query.limit).toHaveBeenCalledWith(20)
  })

  it('can limit search to granted users', async () => {
    const query = {
      select: jest.fn().mockReturnThis(),
      sort: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      limit: jest.fn().mockResolvedValue([]),
    }
    const userModel = {
      find: jest.fn(() => query),
      countDocuments: jest.fn().mockResolvedValue(0),
    }
    const service = new UserService(userModel as any)

    await service.searchPublicUsers('ali', 1, 20, {
      includeUserIds: ['user-1'],
    })

    expect(userModel.find).toHaveBeenCalledWith({
      $and: [
        {
          $or: [
            { userId: { $regex: 'ali', $options: 'i' } },
            { 'profile.name': { $regex: 'ali', $options: 'i' } },
          ],
        },
        { userId: { $in: ['user-1'] } },
      ],
    })
  })

  it('findPublicProfileById returns only sanitized public profile fields', async () => {
    const lean = jest.fn().mockResolvedValue({
      _id: 'mongo-id',
      userId: 'user-1',
      authData: { local: { email: 'secret@example.com' } },
      passkeys: [{ id: 'pk-1' }],
      profile: {
        name: 'Hong',
        avatar: 'https://example.com/a.png',
        bio: 'Hello',
        gender: 'male',
        birthday: 855590400000,
        metadata: { internalFlag: true },
        _id: 'profile-id',
      },
    })
    const select = jest.fn(() => ({ lean }))
    const userModel = {
      findOne: jest.fn(() => ({ select })),
    }
    const service = new UserService(userModel as any)

    await expect(service.findPublicProfileById('  user-1  ')).resolves.toEqual({
      userId: 'user-1',
      profile: {
        name: 'Hong',
        avatar: 'https://example.com/a.png',
        bio: 'Hello',
        gender: 'male',
        birthday: 855590400000,
      },
    })
    expect(userModel.findOne).toHaveBeenCalledWith({ userId: 'user-1' })
    expect(select).toHaveBeenCalledWith({ userId: 1, profile: 1 })
  })

  it('findPublicProfileById omits undefined optional fields and rejects missing or invalid ids', async () => {
    const lean = jest
      .fn()
      .mockResolvedValueOnce({
        userId: 'user-2',
        profile: { name: 'Minimal' },
      })
      .mockResolvedValueOnce(null)
    const select = jest.fn(() => ({ lean }))
    const userModel = {
      findOne: jest.fn(() => ({ select })),
    }
    const service = new UserService(userModel as any)

    const minimal = await service.findPublicProfileById('user-2')
    expect(minimal).toEqual({
      userId: 'user-2',
      profile: { name: 'Minimal' },
    })
    expect(Object.keys(minimal!.profile)).toEqual(['name'])

    await expect(service.findPublicProfileById('missing')).resolves.toBeNull()
    await expect(service.findPublicProfileById('   ')).resolves.toBeNull()
    await expect(
      service.findPublicProfileById('a'.repeat(129)),
    ).resolves.toBeNull()
    expect(userModel.findOne).toHaveBeenCalledTimes(2)
  })
})
