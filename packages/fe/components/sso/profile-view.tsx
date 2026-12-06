import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { Input } from '@/components/ui/input'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import AppLayout from '@components/app-layout/AppLayout'
import Avatar from '@components/common/Avatar'
import ImageCrop from '@components/common/image-crop/ImageCrop'
import { useGeneralContext } from '@components/hoc/general-context/GeneralContext'
import ModifyPassword from '@components/sso/modify-password'
import { PasskeySettings } from '@components/sso/passkey-settings'
import { useProfilePasskeys } from '@hooks/useProfilePasskeys'
import type { UserResponseDto } from '@server/modules/user/dto/user.response.dto'
import { http } from '@services/http'
import {
  ProfileAutosaveQueue,
  notifyNativeProfileAutosave,
} from '@services/sso/profile-autosave'
import {
  readSsoSourceQuery,
  resolveSsoSourceConfig,
} from '@services/sso/source-config'
import { useAppStore } from '@stores/general'
import { uploadImage } from '@utils/oss'
import {
  normalizeBirthdayTimestamp,
  resolveSelectedBirthdayTimestamp,
  toValidBirthdayDate,
} from '@utils/profile-birthday'
import { resolveProfileViewState } from '@utils/public-profile'
import { time } from '@utils/time'
import { toast } from '@utils/toast'
import { enUS, zhCN } from 'date-fns/locale'
import { CheckCircle, Loader2, Pencil } from 'lucide-react'
import { useTranslation } from 'next-i18next'
import Head from 'next/head'
import { useRouter } from 'next/router'
import React, {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'

const ProfileItem: React.FC<{
  label: string
  value?: string
}> = ({ label, value }) => (
  <div className="flex flex-col gap-y-1.5">
    <span className="text-sm font-semibold text-neutral-500">{label}</span>
    <span className="text-base">{value || '-'}</span>
  </div>
)

const ProfileEditItem: React.FC<{
  label: string
  value?: string
  children: React.ReactNode
  badge?: string
}> = ({ label, children, badge }) => {
  return (
    <div className="flex flex-col gap-y-2.5">
      <div className="flex gap-x-1.5 items-center">
        <span className="text-sm font-semibold text-neutral-500">{label}</span>
        {badge && (
          <Badge className="relative px-1.5 py-0.5 text-[0.6rem]">
            {badge}
          </Badge>
        )}
      </div>
      {children}
    </div>
  )
}

export interface IProfileProps {
  canModifyPassword: boolean
  targetProfile?: UserResponseDto | null
}

const AccountDeletedState: React.FC<{ onClose: () => void }> = ({
  onClose,
}) => {
  const { t } = useTranslation('profile')

  return (
    <div className="mx-auto flex min-h-[70vh] w-full max-w-[360px] flex-col items-center justify-center text-center">
      <div className="mb-5 flex h-14 w-14 items-center justify-center rounded-full bg-neutral-100 text-neutral-900 dark:bg-neutral-900 dark:text-neutral-50">
        <CheckCircle className="h-7 w-7" />
      </div>
      <h1 className="text-2xl font-semibold">{t('accountDeletedTitle')}</h1>
      <p className="mt-3 text-sm leading-6 text-neutral-500 dark:text-neutral-400">
        {t('accountDeletedDescription')}
      </p>
      <Button className="mt-8 w-full" onClick={onClose}>
        {t('closePage')}
      </Button>
      <p className="mt-3 text-xs leading-5 text-neutral-400 dark:text-neutral-500">
        {t('accountDeletedCloseHint')}
      </p>
    </div>
  )
}

export const ProfileView: React.FC<IProfileProps> = (props) => {
  const { canModifyPassword, targetProfile } = props

  const [uploadLoading, setUploadLoading] = useState(false)
  const [profileApplying, setProfileApplying] = useState(false)

  const [profileEditing, setProfileEditing] = useState(false)
  const [autoSaveReadyUserId, setAutoSaveReadyUserId] = useState<string>()
  const autoSaveQueue = useRef<{
    userId: string
    queue: ProfileAutosaveQueue
  } | null>(null)

  const [showModifyPassword, setShowModifyPassword] = useState(false)
  const [showPasskeys, setShowPasskeys] = useState(false)
  const [showImageCrop, setShowImageCrop] = useState(false)
  const [showDeleteAccount, setShowDeleteAccount] = useState(false)
  const [deleteAccountLoading, setDeleteAccountLoading] = useState(false)
  const [accountDeleted, setAccountDeleted] = useState(false)

  const [name, setName] = useState('')
  const [gender, setGender] = useState('')
  const [birthday, setBirthday] = useState<number | undefined>()
  const [bio, setBio] = useState('')

  const imgFile = useRef<File | null>(null)
  const croppedImgFile = useRef<File | null>(null)

  const router = useRouter()
  const { locale } = router
  const sourceConfig = useMemo(() => {
    return resolveSsoSourceConfig(readSsoSourceQuery(router.query.source))
  }, [router.query.source])

  const { t } = useTranslation('profile')
  const { t: tPasskeys } = useTranslation('passkeys')

  const uid = useId()

  const { user } = useGeneralContext()
  const { isPublicUidRoute, canEdit, displayedUser, shouldRedirectToLogin } =
    resolveProfileViewState({
      currentUser: user,
      targetProfile,
    })

  const autoSaveProfile = Boolean(sourceConfig.autoSaveProfile && canEdit)
  const showEditableFields = canEdit && (profileEditing || autoSaveProfile)

  const {
    passkeys,
    busy: passkeyBusy,
    create: createProfilePasskey,
    revoke: revokeProfilePasskey,
  } = useProfilePasskeys(canEdit ? user?.userId : undefined)
  const hasPasskey = Boolean(canEdit && passkeys?.length)

  const { isLoading, cleanUp, refresh, logout } = useAppStore((state) => ({
    isLoading: state.isLoading,
    cleanUp: state.cleanUp,
    refresh: state.refresh,
    logout: state.logout,
  }))

  const uploadAvatar = async () => {
    if (!canEdit || !croppedImgFile.current) {
      return
    }

    setUploadLoading(true)
    try {
      const avatar = await uploadImage(croppedImgFile.current, 'sso', 'avatar')

      if (!avatar) {
        return
      }

      const response = await http.patch('PatchProfile', { avatar })
      if (response.isSuccess) {
        toast('updateAvatarSuccess', {
          type: 'success',
        })
        refresh()
      } else {
        toast(response.msg)
      }
    } catch {
      // The HTTP and upload helpers already surface request failures.
    } finally {
      setUploadLoading(false)
    }
  }

  const handleSelectAvatar = () => {
    if (!canEdit) {
      return
    }
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/*'
    input.id = uid
    input.onchange = () => {
      const file = input.files?.[0]
      if (!file) {
        return
      }
      imgFile.current = file
      setShowImageCrop(true)
    }
    document.body.appendChild(input)
    input.click()
    document.body.removeChild(input)
  }

  const handleLogout = () => {
    if (!canEdit) {
      return
    }
    logout(locale)
  }

  const handleDeleteAccount = async () => {
    if (!canEdit || deleteAccountLoading) {
      return
    }

    setDeleteAccountLoading(true)
    try {
      const response = await http.delete('DeleteAccount')
      if (!response.isSuccess) {
        toast('deleteAccountFailed', {
          type: 'error',
        })
        return
      }

      toast('deleteAccountSuccess', {
        type: 'success',
      })
      setShowDeleteAccount(false)
      if (sourceConfig.stayOnAccountDeleted) {
        setAccountDeleted(true)
        cleanUp()
        return
      }
      cleanUp()
      window.location.href = `/${locale ?? 'en'}/about`
    } catch {
      toast('deleteAccountFailed', {
        type: 'error',
      })
    } finally {
      setDeleteAccountLoading(false)
    }
  }

  const handleApplyEditing = () => {
    if (!canEdit) {
      return
    }
    const _name = name.trim()
    if (!_name) {
      toast('nameRequired', {
        type: 'error',
      })
      return
    }
    setProfileApplying(true)
    http
      .patch('PatchProfile', {
        name: _name,
        gender,
        birthday: normalizeBirthdayTimestamp(birthday),
        bio: bio.trim() || '',
      })
      .then((v) => {
        if (v.isSuccess) {
          toast('updateProfileSuccess', {
            type: 'success',
          })
          setProfileEditing(false)
          refresh()
        } else {
          toast(v.msg, {
            type: 'error',
          })
        }
      })
      .finally(setProfileApplying.bind(null, false))
  }

  const editableUser = canEdit ? user : null
  const syncProfileEditingFields = useCallback(() => {
    setName(editableUser?.profile.name || '')
    setGender(editableUser?.profile.gender || '')
    setBirthday(normalizeBirthdayTimestamp(editableUser?.profile.birthday))
    setBio(editableUser?.profile.bio || '')
  }, [editableUser])

  const selectedBirthday = useMemo(
    () => toValidBirthdayDate(birthday),
    [birthday],
  )
  const savedBirthday = useMemo(
    () =>
      toValidBirthdayDate(
        normalizeBirthdayTimestamp(displayedUser?.profile?.birthday),
      ),
    [displayedUser?.profile?.birthday],
  )

  const handleSelectBirthday = useCallback((value: Date | undefined) => {
    setBirthday((prev) => resolveSelectedBirthdayTimestamp(value, prev))
  }, [])

  const handleCancelEditing = () => {
    setProfileEditing(false)
    syncProfileEditingFields()
  }

  const handleCopyUserId = () => {
    if (displayedUser?.userId) {
      navigator.clipboard.writeText(displayedUser.userId)
      toast('copyUserIdSuccess', {
        type: 'success',
      })
    }
  }

  const renderBirthdayEditor = () => (
    <ProfileEditItem label={t('birthday')}>
      <Popover>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant={'outline'}
            className={cn(
              'w-full justify-start text-left font-normal',
              !selectedBirthday && 'text-muted-foreground',
            )}
          >
            {selectedBirthday ? (
              time.format(selectedBirthday)
            ) : (
              <span>{t('birthday')}</span>
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent
          avoidCollisions={false}
          className="flex w-auto flex-col space-y-2 p-2"
        >
          <div className="rounded-md border">
            <Calendar
              mode="single"
              required
              selected={selectedBirthday}
              defaultMonth={selectedBirthday}
              onSelect={handleSelectBirthday}
              locale={locale === 'cn' ? zhCN : enUS}
            />
          </div>
        </PopoverContent>
      </Popover>
    </ProfileEditItem>
  )

  const renderProfileAvatar = (width: number, buttonPosition: string) => (
    <div className="relative mb-8" style={{ width, height: width }}>
      <Avatar
        user={displayedUser ?? undefined}
        width={width}
        disableProfileCard
        previewOnClick
      />
      {canEdit && (
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className={cn(
            'absolute h-8 w-8 rounded-full bg-neutral-900 p-0 text-white shadow-sm hover:bg-neutral-700 hover:text-white dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-300 dark:hover:text-neutral-900',
            buttonPosition,
          )}
          onClick={handleSelectAvatar}
          disabled={uploadLoading || profileEditing}
          aria-label={t('updateAvatar')}
          title={t('updateAvatar')}
        >
          {uploadLoading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Pencil className="h-3.5 w-3.5" />
          )}
        </Button>
      )}
    </div>
  )

  const editProfileButton = (
    <Button
      size="sm"
      variant="outline"
      className="w-full"
      onClick={() => setProfileEditing(true)}
      disabled={uploadLoading || profileEditing}
    >
      {t('editProfile')}
    </Button>
  )

  const changePasswordButton = canModifyPassword ? (
    <Button
      size="sm"
      variant="outline"
      className="w-full"
      onClick={setShowModifyPassword.bind(null, true)}
      disabled={uploadLoading || profileEditing}
    >
      {t('changePassword')}
    </Button>
  ) : null

  const passkeyButton = passkeys ? (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="w-full"
      onClick={() => {
        if (hasPasskey) setShowPasskeys(true)
        else void createProfilePasskey()
      }}
      disabled={uploadLoading || profileEditing || passkeyBusy}
    >
      {passkeyBusy && !hasPasskey && (
        <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
      )}
      {tPasskeys(hasPasskey ? 'title' : 'create')}
    </Button>
  ) : null

  const logoutButton = (
    <Button
      size="sm"
      variant="destructive"
      className="w-full"
      onClick={handleLogout}
      disabled={uploadLoading || profileEditing || deleteAccountLoading}
    >
      {t('logout')}
    </Button>
  )

  const deleteAccountButton = (
    <Button
      size="sm"
      variant="outline"
      className="w-full border-red-200 text-red-600 hover:bg-red-50 hover:text-red-700 dark:border-red-950 dark:text-red-400 dark:hover:bg-red-950/40 dark:hover:text-red-300"
      onClick={() => setShowDeleteAccount(true)}
      disabled={uploadLoading || profileEditing || deleteAccountLoading}
    >
      {t('deleteAccount')}
    </Button>
  )

  const applyEditingButton = (
    <Button
      size="sm"
      className="w-full"
      onClick={handleApplyEditing}
      disabled={profileApplying}
    >
      {profileApplying && <Loader2 className="w-4 h-4 animate-spin" />}
      {t('apply')}
    </Button>
  )

  const cancelEditingButton = (
    <Button
      size="sm"
      className="w-full"
      variant="outline"
      onClick={handleCancelEditing}
      disabled={profileApplying}
    >
      {t('cancel')}
    </Button>
  )

  useEffect(() => {
    if (!canEdit) {
      setProfileEditing(false)
      setShowModifyPassword(false)
      setShowPasskeys(false)
      setShowImageCrop(false)
      setShowDeleteAccount(false)
    }
  }, [canEdit])

  useEffect(() => {
    if (accountDeleted || !shouldRedirectToLogin) {
      return
    }
    if (!isLoading && !user) {
      router.replace(
        `/sso/login?redirect=${encodeURIComponent(window.location.href)}`,
      )
    }
  }, [accountDeleted, isLoading, router, shouldRedirectToLogin, user])

  useEffect(() => {
    if (!autoSaveProfile || !editableUser) {
      autoSaveQueue.current?.queue.dispose()
      autoSaveQueue.current = null
      setAutoSaveReadyUserId(undefined)
      syncProfileEditingFields()
      return
    }
    if (autoSaveQueue.current?.userId === editableUser.userId) return
    autoSaveQueue.current?.queue.dispose()
    const queue = new ProfileAutosaveQueue(
      {
        name: editableUser.profile.name || '',
        gender: editableUser.profile.gender || '',
        birthday: normalizeBirthdayTimestamp(editableUser.profile.birthday),
        bio: editableUser.profile.bio || '',
      },
      async (patch) => {
        const response = await http.patch('PatchProfile', patch)
        if (!response.isSuccess) throw new Error(response.msg)
        refresh()
      },
      notifyNativeProfileAutosave,
      (error) =>
        toast(error instanceof Error ? error.message : String(error), {
          type: 'error',
        }),
    )
    autoSaveQueue.current = { userId: editableUser.userId, queue }
    syncProfileEditingFields()
    setAutoSaveReadyUserId(editableUser.userId)
  }, [autoSaveProfile, editableUser, refresh, syncProfileEditingFields])

  useEffect(() => {
    if (!autoSaveProfile || autoSaveReadyUserId !== editableUser?.userId) return
    autoSaveQueue.current?.queue.update({ name, gender, birthday, bio })
  }, [
    autoSaveProfile,
    autoSaveReadyUserId,
    editableUser?.userId,
    name,
    gender,
    birthday,
    bio,
  ])

  useEffect(() => {
    if (!autoSaveProfile) return
    const flush = () => autoSaveQueue.current?.queue.flush()
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flush()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('pagehide', flush)
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('pagehide', flush)
      autoSaveQueue.current?.queue.dispose()
      autoSaveQueue.current = null
    }
  }, [autoSaveProfile])

  const pageTitle =
    isPublicUidRoute && displayedUser?.profile?.name
      ? `${displayedUser.profile.name} · ${t('title')}`
      : t('title')

  if (accountDeleted) {
    return (
      <>
        <Head>
          <title>{t('accountDeletedTitle')}</title>
          <meta
            name="viewport"
            content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no"
          />
        </Head>
        <AppLayout hideNavBar={sourceConfig.hideNavBar}>
          <AccountDeletedState onClose={() => window.close()} />
        </AppLayout>
      </>
    )
  }

  return (
    <>
      <Head>
        <title>{pageTitle}</title>
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no"
        />
      </Head>
      <AppLayout hideNavBar={sourceConfig.hideNavBar}>
        {/* 桌面端 */}
        <div className="max-w-[600px] mx-auto justify-between hidden md:flex mt-[40px]">
          <div className="flex flex-col items-center">
            {renderProfileAvatar(240, 'bottom-5 right-5')}
            <div className="text-2xl font-semibold">
              @{displayedUser?.profile.name}
            </div>
            <div
              onClick={handleCopyUserId}
              className="text-[0.7rem] mt-1.5 text-neutral-500 text-nowrap text-ellipsis overflow-hidden max-w-[240px] cursor-pointer"
            >
              #{displayedUser?.userId}
            </div>
            {canEdit && (
              <div className="flex flex-col w-full gap-y-4 mt-8">
                {!autoSaveProfile && editProfileButton}
                {changePasswordButton}
                {passkeyButton}
                {deleteAccountButton}
                {!sourceConfig.hideLogout && logoutButton}
              </div>
            )}
          </div>
          <div className="flex flex-col gap-y-6 ml-24 lg:ml-32 mt-4 w-full">
            {showEditableFields ? (
              <>
                <div className="w-[320px]">
                  <ProfileEditItem label={t('name')} badge={t('required')}>
                    <Input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      onBlur={() => autoSaveQueue.current?.queue.flush()}
                      placeholder={t('name')}
                    />
                  </ProfileEditItem>
                </div>
                <div className="w-[320px]">
                  <ProfileEditItem
                    label={t('gender')}
                    value={displayedUser?.profile.gender}
                  >
                    <Select value={gender} onValueChange={setGender}>
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder={t('gender')} />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectItem value="male">
                            {t('genderEnum.male')}
                          </SelectItem>
                          <SelectItem value="female">
                            {t('genderEnum.female')}
                          </SelectItem>
                          <SelectItem value="other">
                            {t('genderEnum.other')}
                          </SelectItem>
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </ProfileEditItem>
                </div>
                <div className="w-[320px]">{renderBirthdayEditor()}</div>
                <div className="w-[320px]">
                  <ProfileEditItem label={t('bio')}>
                    <Textarea
                      value={bio}
                      onChange={(e) => setBio(e.target.value)}
                      onBlur={() => autoSaveQueue.current?.queue.flush()}
                      className="resize-none w-full text-sm"
                      placeholder={t('emptyBio')}
                      rows={6}
                    />
                  </ProfileEditItem>
                </div>
                {!autoSaveProfile && (
                  <div className="flex flex-col gap-y-2.5">
                    {applyEditingButton}
                    {cancelEditingButton}
                  </div>
                )}
              </>
            ) : (
              <>
                <ProfileItem
                  label={t('gender')}
                  value={
                    displayedUser?.profile.gender
                      ? t(`genderEnum.${displayedUser.profile.gender}`)
                      : ''
                  }
                />
                <ProfileItem
                  label={t('birthday')}
                  value={savedBirthday ? time.format(savedBirthday) : ''}
                />
                <ProfileItem
                  label={t('bio')}
                  value={displayedUser?.profile.bio}
                />
              </>
            )}
          </div>
        </div>

        {/* 移动端 */}
        <div className="flex mx-8 mt-8 flex-col items-center md:hidden">
          {renderProfileAvatar(180, 'bottom-2.5 right-2.5')}
          <div className="text-2xl font-semibold">
            @{displayedUser?.profile.name}
          </div>
          <div
            onClick={handleCopyUserId}
            className="text-[0.7rem] mt-1.5 truncate text-neutral-500 text-nowrap text-ellipsis overflow-hidden max-w-[240px] cursor-pointer"
          >
            #{displayedUser?.userId}
          </div>
          <div className="flex flex-col w-full gap-y-6 mt-12">
            <div className="grid grid-cols-2 gap-4">
              {showEditableFields ? (
                <>
                  <div className="col-span-2">
                    <ProfileEditItem label={t('name')} badge={t('required')}>
                      <Input
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        onBlur={() => autoSaveQueue.current?.queue.flush()}
                        placeholder={t('name')}
                      />
                    </ProfileEditItem>
                  </div>
                  <div className="col-span-2">
                    <ProfileEditItem
                      label={t('gender')}
                      value={displayedUser?.profile.gender}
                    >
                      <Select value={gender} onValueChange={setGender}>
                        <SelectTrigger className="w-full">
                          <SelectValue placeholder={t('gender')} />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            <SelectItem value="male">
                              {t('genderEnum.male')}
                            </SelectItem>
                            <SelectItem value="female">
                              {t('genderEnum.female')}
                            </SelectItem>
                            <SelectItem value="other">
                              {t('genderEnum.other')}
                            </SelectItem>
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </ProfileEditItem>
                  </div>
                  <div className="col-span-2">{renderBirthdayEditor()}</div>
                  <div className="col-span-2">
                    <ProfileEditItem label={t('bio')}>
                      <Textarea
                        value={bio}
                        onChange={(e) => setBio(e.target.value)}
                        onBlur={() => autoSaveQueue.current?.queue.flush()}
                        className="resize-none w-full text-sm"
                        placeholder={t('emptyBio')}
                      />
                    </ProfileEditItem>
                  </div>
                </>
              ) : (
                <>
                  <ProfileItem
                    label={t('gender')}
                    value={
                      displayedUser?.profile.gender
                        ? t(`genderEnum.${displayedUser.profile.gender}`)
                        : ''
                    }
                  />
                  <ProfileItem
                    label={t('birthday')}
                    value={savedBirthday ? time.format(savedBirthday) : ''}
                  />
                  <div className="col-span-2">
                    <ProfileItem
                      label={t('bio')}
                      value={displayedUser?.profile.bio}
                    />
                  </div>
                </>
              )}
            </div>
          </div>
          {canEdit && (
            <div className="flex flex-col w-full gap-y-4 mt-8">
              {profileEditing && !autoSaveProfile ? (
                <>
                  {applyEditingButton}
                  {cancelEditingButton}
                </>
              ) : (
                <>
                  {!autoSaveProfile && editProfileButton}
                  {changePasswordButton}
                  {passkeyButton}
                  {deleteAccountButton}
                  {!sourceConfig.hideLogout && logoutButton}
                </>
              )}
            </div>
          )}
        </div>

        {canEdit && (
          <>
            <ImageCrop
              show={showImageCrop}
              onShowChange={setShowImageCrop}
              onApply={(f) => {
                croppedImgFile.current = f
                setShowImageCrop(false)
                uploadAvatar()
              }}
              file={imgFile.current}
            />

            <ModifyPassword
              show={showModifyPassword}
              onShowChange={setShowModifyPassword}
            />

            {hasPasskey && user?.userId && (
              <PasskeySettings
                key={user.userId}
                show={showPasskeys}
                onShowChange={setShowPasskeys}
                passkeys={passkeys}
                busy={passkeyBusy}
                onRevoke={revokeProfilePasskey}
              />
            )}

            <AlertDialog
              open={showDeleteAccount}
              onOpenChange={setShowDeleteAccount}
            >
              <AlertDialogContent className="w-[90%] max-w-[425px] rounded-md">
                <AlertDialogHeader>
                  <AlertDialogTitle>{t('deleteAccountTitle')}</AlertDialogTitle>
                  <AlertDialogDescription>
                    {t('deleteAccountDescription')}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={deleteAccountLoading}>
                    {t('cancel')}
                  </AlertDialogCancel>
                  <AlertDialogAction
                    className="bg-red-600 text-white hover:bg-red-700 dark:bg-red-600 dark:text-white dark:hover:bg-red-700"
                    onClick={(event) => {
                      event.preventDefault()
                      void handleDeleteAccount()
                    }}
                    disabled={deleteAccountLoading}
                  >
                    {deleteAccountLoading && (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    )}
                    {t('deleteAccountConfirm')}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </>
        )}
      </AppLayout>
    </>
  )
}

export default ProfileView
