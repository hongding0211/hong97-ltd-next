import {
  buildNativeAppCallbackUrl,
  buildSsoLoginRedirectUrl,
  extractAuthTokensFromUrl,
  parseNativeAppRedirect,
} from '@services/sso/native-callback'
import Head from 'next/head'
import { useEffect, useState } from 'react'

type RefreshTokenResponse = {
  isSuccess?: boolean
  data?: {
    accessToken?: string
    refreshToken?: string
  }
}

const buildRefreshUrl = () => {
  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || '/api'
  return `${baseUrl.replace(/\/+$/, '')}/auth/refreshToken`
}

const notifyNative = (url: string) => {
  ;(window as any).webkit?.messageHandlers?.authCallback?.postMessage(url)
}

export default function AuthCallback() {
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const searchParams = new URLSearchParams(window.location.search)
    const appRedirect = parseNativeAppRedirect(searchParams.get('app_redirect'))
    const triedLogin = searchParams.get('tried_login') === '1'

    const existingTokens = extractAuthTokensFromUrl(window.location.href)
    if (existingTokens) {
      if (appRedirect) {
        const nativeUrl = buildNativeAppCallbackUrl(appRedirect, existingTokens)
        notifyNative(nativeUrl)
        window.location.replace(nativeUrl)
        return
      }
      notifyNative(window.location.href)
      return
    }

    const refreshToken = async () => {
      try {
        const response = await fetch(buildRefreshUrl(), {
          method: 'POST',
          credentials: 'include',
        })
        const payload = (await response.json()) as RefreshTokenResponse
        const accessToken = payload.data?.accessToken

        if (!response.ok || !payload.isSuccess || !accessToken) {
          if (appRedirect && !triedLogin) {
            window.location.replace(
              buildSsoLoginRedirectUrl(window.location.origin, appRedirect),
            )
            return
          }
          setFailed(true)
          return
        }

        if (appRedirect) {
          const nativeUrl = buildNativeAppCallbackUrl(appRedirect, {
            accessToken,
            refreshToken: payload.data?.refreshToken,
          })
          notifyNative(nativeUrl)
          window.location.replace(nativeUrl)
          return
        }

        const callbackUrl = new URL(window.location.href)
        const hashParams = new URLSearchParams({ accessToken })
        if (payload.data?.refreshToken) {
          hashParams.set('refreshToken', payload.data.refreshToken)
        }
        callbackUrl.hash = hashParams.toString()
        const nextUrl = callbackUrl.toString()
        notifyNative(nextUrl)
        window.location.replace(nextUrl)
      } catch {
        if (appRedirect && !triedLogin) {
          window.location.replace(
            buildSsoLoginRedirectUrl(window.location.origin, appRedirect),
          )
          return
        }
        setFailed(true)
      }
    }

    refreshToken()
  }, [])

  return (
    <>
      <Head>
        <title>Signing in</title>
        <meta name="robots" content="noindex" />
      </Head>
      <main className="flex h-dvh w-svw items-center justify-center bg-black text-white">
        {failed ? 'Sign in failed' : 'Signing in...'}
      </main>
    </>
  )
}
