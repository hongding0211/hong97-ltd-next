import { type IProfileProps, ProfileView } from '@components/sso/profile-view'
import { loadCanModifyPassword } from '@services/sso/profile-ssr'
import type { GetServerSidePropsContext } from 'next'
import { serverSideTranslations } from 'next-i18next/serverSideTranslations'
import React from 'react'

export const Profile: React.FC<IProfileProps> = (props) => {
  return <ProfileView {...props} />
}

export default Profile

export async function getServerSideProps(context: GetServerSidePropsContext) {
  const { locale = 'en' } = context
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
      targetProfile: null,
    },
  }
}
