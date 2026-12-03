import { http } from '@services/http'
import type { GetServerSidePropsContext } from 'next'

/**
 * Checks whether the current SSR request belongs to an account with local password auth.
 */
export async function loadCanModifyPassword(
  context: GetServerSidePropsContext,
): Promise<boolean> {
  try {
    const hasLocalAuthData = await http.get('GetHasLocalAuth', undefined, {
      enableOnlyWithAuthInServerSide: true,
      silentAuthError: true,
      ignoreUnauthorized: true,
      serverSideCtx: context,
    })
    return Boolean(hasLocalAuthData?.data?.hasLocalAuth)
  } catch {
    return false
  }
}
