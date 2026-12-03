import { type IProfileProps, ProfileView } from '@components/sso/profile-view'
import type { UserResponseDto } from '@server/modules/user/dto/user.response.dto'
import { http } from '@services/http'
import { loadCanModifyPassword } from '@services/sso/profile-ssr'
import {
  buildOwnProfileRedirectDestination,
  parseProfileUidParam,
} from '@utils/public-profile'
import type { GetServerSidePropsContext } from 'next'
import { serverSideTranslations } from 'next-i18next/serverSideTranslations'
import React from 'react'

export const PublicProfile: React.FC<IProfileProps> = (props) => {
  return <ProfileView {...props} />
}

export default PublicProfile

export async function getServerSideProps(context: GetServerSidePropsContext) {
  const { locale = 'en', params, query } = context
  const uid = parseProfileUidParam(params?.uid)

  if (!uid) {
    return {
      redirect: {
        destination: buildOwnProfileRedirectDestination(locale, query),
        permanent: false,
      },
    }
  }

  let targetProfile: UserResponseDto | null = null
  try {
    const response = await http.get(
      'GetPublicProfile',
      { userId: uid },
      {
        locale,
        serverSideCtx: context,
      },
    )
    if (response?.isSuccess && response?.data?.userId) {
      targetProfile = response.data
    }
  } catch {
    targetProfile = null
  }

  if (!targetProfile) {
    return {
      redirect: {
        destination: buildOwnProfileRedirectDestination(locale, query),
        permanent: false,
      },
    }
  }

  const canModifyPassword = await loadCanModifyPassword(context)

  return {
    props: {
      ...(await serverSideTranslations(locale, [
        'common',
        'profile',
        'toast',
        'passkeys',
      ])),
      canModifyPassword,
      targetProfile,
    },
  }
}
