const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const test = require('node:test')

const root = path.resolve(__dirname, '..')
const req = createRequire(path.join(root, 'package.json'))
const ts = req('typescript')
const React = req('react')
const ReactDOMServer = req('react-dom/server')

function makeLoader(overrides = {}) {
  const cache = new Map()

  function resolveModuleFile(basePath) {
    for (const candidate of [basePath, `${basePath}.ts`, `${basePath}.tsx`]) {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return path.relative(root, candidate)
      }
    }
    return null
  }

  function load(relativePath) {
    const filename = path.join(root, relativePath)
    if (cache.has(filename)) return cache.get(filename).exports

    const module = { exports: {} }
    cache.set(filename, module)

    const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        jsx: ts.JsxEmit.React,
        esModuleInterop: true,
      },
    }).outputText

    const localRequire = (name) => {
      if (Object.hasOwn(overrides, name)) return overrides[name]

      const aliasMap = [
        ['@/', 'src/'],
        ['@utils/', 'utils/'],
        ['@services/', 'services/'],
        ['@components/', 'components/'],
        ['@hooks/', 'hooks/'],
        ['@stores/', 'stores/'],
      ]
      for (const [prefix, folder] of aliasMap) {
        if (name.startsWith(prefix)) {
          const resolved = resolveModuleFile(
            path.join(root, folder, name.slice(prefix.length)),
          )
          if (resolved) return load(resolved)
        }
      }

      if (name.startsWith('.')) {
        const resolved = resolveModuleFile(
          path.resolve(path.dirname(filename), name),
        )
        if (resolved) return load(resolved)
      }

      return req(name)
    }

    new Function('require', 'module', 'exports', code)(
      localRequire,
      module,
      module.exports,
    )
    return module.exports
  }

  return load
}

const {
  buildOwnProfileRedirectDestination,
  parseProfileUidParam,
  resolveProfileViewState,
} = makeLoader()('utils/public-profile.ts')

test('parseProfileUidParam validates single-segment non-empty ids up to 128 chars', () => {
  assert.equal(
    parseProfileUidParam('8bf87a9b-982d-4a86-83ed-fd7254329293'),
    '8bf87a9b-982d-4a86-83ed-fd7254329293',
  )
  assert.equal(parseProfileUidParam('alice_1'), 'alice_1')
  assert.equal(parseProfileUidParam(['  user-1  ']), 'user-1')

  for (const invalid of [
    undefined,
    '',
    '   ',
    [],
    ['user-1', 'extra'],
    '.',
    '..',
    'user 1',
    'user/1',
    'user\\1',
    'user?1',
    'user#1',
    'user%1',
    'a'.repeat(129),
  ]) {
    assert.equal(parseProfileUidParam(invalid), null)
  }
})

test('buildOwnProfileRedirectDestination preserves locale, source, and valid cursor while dropping uid', () => {
  assert.equal(buildOwnProfileRedirectDestination('en', {}), '/sso/profile')
  assert.equal(buildOwnProfileRedirectDestination('cn', {}), '/cn/sso/profile')
  assert.equal(
    buildOwnProfileRedirectDestination(undefined, {}),
    '/sso/profile',
  )
  assert.equal(
    buildOwnProfileRedirectDestination('en', {
      uid: ['bad', 'id'],
      source: 'walkcalc',
      cursor: 'NAIWA',
    }),
    '/sso/profile?source=walkcalc&cursor=naiwa',
  )
  assert.equal(
    buildOwnProfileRedirectDestination('cn', {
      uid: 'missing',
      source: '   ',
      cursor: 'invalid',
    }),
    '/cn/sso/profile',
  )
})

test('resolveProfileViewState resolves all five ownership and redirect combinations', () => {
  const selfUser = { userId: 'u1', profile: { name: 'Self' } }
  const selfUpdated = { userId: 'u1', profile: { name: 'Self Updated' } }
  const otherUser = { userId: 'u2', profile: { name: 'Other' } }

  assert.deepEqual(
    resolveProfileViewState({ currentUser: null, targetProfile: null }),
    {
      isPublicUidRoute: false,
      isOwnProfile: false,
      canEdit: false,
      displayedUser: null,
      shouldRedirectToLogin: true,
    },
  )

  assert.deepEqual(
    resolveProfileViewState({ currentUser: selfUser, targetProfile: null }),
    {
      isPublicUidRoute: false,
      isOwnProfile: true,
      canEdit: true,
      displayedUser: selfUser,
      shouldRedirectToLogin: true,
    },
  )

  assert.deepEqual(
    resolveProfileViewState({ currentUser: null, targetProfile: otherUser }),
    {
      isPublicUidRoute: true,
      isOwnProfile: false,
      canEdit: false,
      displayedUser: otherUser,
      shouldRedirectToLogin: false,
    },
  )

  assert.deepEqual(
    resolveProfileViewState({
      currentUser: selfUser,
      targetProfile: otherUser,
    }),
    {
      isPublicUidRoute: true,
      isOwnProfile: false,
      canEdit: false,
      displayedUser: otherUser,
      shouldRedirectToLogin: false,
    },
  )

  assert.deepEqual(
    resolveProfileViewState({
      currentUser: selfUpdated,
      targetProfile: selfUser,
    }),
    {
      isPublicUidRoute: true,
      isOwnProfile: true,
      canEdit: true,
      displayedUser: selfUpdated,
      shouldRedirectToLogin: false,
    },
  )
})

test('public profile getServerSideProps redirects invalid or missing uids and loads valid profiles', async () => {
  const httpCalls = []
  let nextPublicProfileResponse = {
    isSuccess: true,
    data: {
      userId: 'u2',
      profile: { name: 'Target', bio: 'Hello' },
    },
  }
  const nextHasLocalAuthResponse = {
    isSuccess: true,
    data: { hasLocalAuth: true },
  }

  const load = makeLoader({
    '@components/sso/profile-view': { ProfileView: () => null },
    '@services/http': {
      http: {
        get: async (name, params, opts) => {
          httpCalls.push({ name, params, opts })
          if (name === 'GetPublicProfile') {
            if (nextPublicProfileResponse instanceof Error) {
              throw nextPublicProfileResponse
            }
            return nextPublicProfileResponse
          }
          if (name === 'GetHasLocalAuth') {
            return nextHasLocalAuthResponse
          }
          return { isSuccess: false, data: null }
        },
      },
    },
    'next-i18next/serverSideTranslations': {
      serverSideTranslations: async (locale, namespaces) => ({
        _nextI18Next: { locale, namespaces },
      }),
    },
  })

  const { getServerSideProps } = load('pages/sso/profile/[...uid].tsx')

  const invalidMulti = await getServerSideProps({
    locale: 'en',
    params: { uid: ['u2', 'extra'] },
    query: { source: 'walkcalc', cursor: 'naiwa' },
  })
  assert.deepEqual(invalidMulti, {
    redirect: {
      destination: '/sso/profile?source=walkcalc&cursor=naiwa',
      permanent: false,
    },
  })
  assert.equal(httpCalls.length, 0)

  const invalidSegment = await getServerSideProps({
    locale: 'cn',
    params: { uid: ['..'] },
    query: {},
  })
  assert.deepEqual(invalidSegment, {
    redirect: {
      destination: '/cn/sso/profile',
      permanent: false,
    },
  })
  assert.equal(httpCalls.length, 0)

  nextPublicProfileResponse = { isSuccess: false, data: null }
  const missingUserEn = await getServerSideProps({
    locale: 'en',
    params: { uid: ['non-existent'] },
    query: {},
  })
  assert.deepEqual(missingUserEn, {
    redirect: {
      destination: '/sso/profile',
      permanent: false,
    },
  })

  const missingUserCn = await getServerSideProps({
    locale: 'cn',
    params: { uid: ['non-existent'] },
    query: {},
  })
  assert.deepEqual(missingUserCn, {
    redirect: {
      destination: '/cn/sso/profile',
      permanent: false,
    },
  })

  nextPublicProfileResponse = new Error('network error')
  const errored = await getServerSideProps({
    locale: 'en',
    params: { uid: ['u2'] },
    query: {},
  })
  assert.deepEqual(errored, {
    redirect: {
      destination: '/sso/profile',
      permanent: false,
    },
  })

  nextPublicProfileResponse = {
    isSuccess: true,
    data: {
      userId: 'u2',
      profile: { name: 'Target', bio: 'Hello' },
    },
  }
  const validResult = await getServerSideProps({
    locale: 'en',
    params: { uid: ['u2'] },
    query: {},
  })
  assert.equal(validResult.props.targetProfile.userId, 'u2')
  assert.equal(validResult.props.targetProfile.profile.name, 'Target')
  assert.equal(validResult.props.canModifyPassword, true)
  assert.deepEqual(httpCalls[httpCalls.length - 2], {
    name: 'GetPublicProfile',
    params: { userId: 'u2' },
    opts: {
      locale: 'en',
      serverSideCtx: {
        locale: 'en',
        params: { uid: ['u2'] },
        query: {},
      },
    },
  })
})

test('ProfileView renders read-only public profiles without edit controls and keeps own-profile controls', () => {
  const passkeyCalls = []
  let activeCurrentUser = null
  const PassThrough = ({ children }) =>
    React.createElement(React.Fragment, null, children ?? null)
  const Marker =
    (tag) =>
    ({ children, ...rest }) =>
      React.createElement(
        'div',
        {
          'data-mock': tag,
          'data-open': rest.open ?? rest.show,
          'aria-label': rest['aria-label'],
        },
        children ?? null,
      )

  const load = makeLoader({
    '@/lib/utils': { cn: (...args) => args.filter(Boolean).join(' ') },
    '@/components/ui/alert-dialog': {
      AlertDialog: Marker('AlertDialog'),
      AlertDialogAction: PassThrough,
      AlertDialogCancel: PassThrough,
      AlertDialogContent: PassThrough,
      AlertDialogDescription: PassThrough,
      AlertDialogFooter: PassThrough,
      AlertDialogHeader: PassThrough,
      AlertDialogTitle: PassThrough,
    },
    '@/components/ui/badge': { Badge: PassThrough },
    '@/components/ui/button': {
      Button: ({ children, ...rest }) =>
        React.createElement('button', rest, children),
    },
    '@/components/ui/calendar': { Calendar: Marker('Calendar') },
    '@/components/ui/input': { Input: Marker('Input') },
    '@/components/ui/popover': {
      Popover: PassThrough,
      PopoverContent: PassThrough,
      PopoverTrigger: PassThrough,
    },
    '@/components/ui/select': {
      Select: PassThrough,
      SelectContent: PassThrough,
      SelectGroup: PassThrough,
      SelectItem: PassThrough,
      SelectTrigger: PassThrough,
      SelectValue: PassThrough,
    },
    '@/components/ui/textarea': { Textarea: Marker('Textarea') },
    '@components/app-layout/AppLayout': ({ children }) =>
      React.createElement('main', null, children),
    '@components/common/Avatar': ({
      user,
      disableProfileCard,
      previewOnClick,
    }) =>
      React.createElement('div', {
        'data-avatar-user': user?.userId ?? 'none',
        'data-disable-profile-card': String(Boolean(disableProfileCard)),
        'data-preview-on-click': String(Boolean(previewOnClick)),
      }),
    '@components/common/image-crop/ImageCrop': Marker('ImageCrop'),
    '@components/sso/modify-password': Marker('ModifyPassword'),
    '@components/sso/passkey-settings': Marker('PasskeySettings'),
    '@components/hoc/general-context/GeneralContext': {
      useGeneralContext: () => ({ user: activeCurrentUser }),
    },
    '@hooks/useProfilePasskeys': {
      useProfilePasskeys: (userId) => {
        passkeyCalls.push(userId)
        return {
          passkeys: userId ? [] : undefined,
          busy: false,
          create: async () => {},
          revoke: async () => true,
        }
      },
    },
    '@services/http': { http: {} },
    '@stores/general': {
      useAppStore: (selector) =>
        selector({
          isLoading: false,
          cleanUp: () => {},
          refresh: () => {},
          logout: () => {},
        }),
    },
    '@utils/oss': { uploadImage: async () => '' },
    '@utils/toast': { toast: () => {} },
    'next-i18next': {
      i18n: { language: 'en' },
      useTranslation: () => ({ t: (key) => key }),
    },
    'next/head': PassThrough,
    'next/router': {
      useRouter: () => ({
        locale: 'en',
        query: {},
        replace: () => {},
      }),
    },
  })

  const { ProfileView } = load('components/sso/profile-view.tsx')

  const targetProfile = {
    userId: 'target-uid',
    profile: {
      name: 'TargetUser',
      gender: 'female',
      birthday: Date.UTC(1997, 1, 11),
      bio: 'Public bio text',
    },
  }
  const otherViewer = {
    userId: 'viewer-uid',
    profile: { name: 'Viewer' },
  }

  for (const viewer of [null, otherViewer]) {
    activeCurrentUser = viewer
    const html = ReactDOMServer.renderToStaticMarkup(
      React.createElement(ProfileView, {
        canModifyPassword: true,
        targetProfile,
      }),
    )

    assert.match(html, /TargetUser · title/)
    assert.match(html, /@TargetUser/)
    assert.match(html, /#target-uid/)
    assert.match(html, /genderEnum\.female/)
    assert.match(html, /Public bio text/)
    assert.match(html, /data-avatar-user="target-uid"/)
    assert.match(html, /data-disable-profile-card="true"/)
    assert.match(html, /data-preview-on-click="true"/)
    assert.doesNotMatch(html, /updateAvatar/)
    assert.doesNotMatch(html, /editProfile/)
    assert.doesNotMatch(html, /changePassword/)
    assert.doesNotMatch(html, /deleteAccount/)
    assert.doesNotMatch(html, /logout/)
    assert.doesNotMatch(html, /data-mock="ImageCrop"/)
    assert.doesNotMatch(html, /data-mock="ModifyPassword"/)
    assert.doesNotMatch(html, /data-mock="AlertDialog"/)
  }

  assert.deepEqual(passkeyCalls, [undefined, undefined])

  activeCurrentUser = targetProfile
  const selfUidHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(ProfileView, {
      canModifyPassword: true,
      targetProfile,
    }),
  )
  assert.match(selfUidHtml, /updateAvatar/)
  assert.match(selfUidHtml, /editProfile/)
  assert.match(selfUidHtml, /changePassword/)
  assert.match(selfUidHtml, /deleteAccount/)
  assert.match(selfUidHtml, /logout/)
  assert.equal(passkeyCalls[2], 'target-uid')
})

test('profile routes keep per-request SSR, avoid cross-page import, and guard mutation handlers', () => {
  const ownPageSrc = fs.readFileSync(
    path.join(root, 'pages/sso/profile.tsx'),
    'utf8',
  )
  const uidPageSrc = fs.readFileSync(
    path.join(root, 'pages/sso/profile/[...uid].tsx'),
    'utf8',
  )
  const viewSrc = fs.readFileSync(
    path.join(root, 'components/sso/profile-view.tsx'),
    'utf8',
  )

  for (const src of [ownPageSrc, uidPageSrc]) {
    assert.match(src, /export\s+async\s+function\s+getServerSideProps\b/)
    assert.doesNotMatch(
      src,
      /export\s+(?:async\s+)?(?:function|const)\s+getStaticProps\b/,
    )
  }

  assert.doesNotMatch(uidPageSrc, /from\s+['"].*pages\/sso\/profile/)
  assert.match(uidPageSrc, /@components\/sso\/profile-view/)

  for (const fnName of [
    'uploadAvatar',
    'handleSelectAvatar',
    'handleLogout',
    'handleDeleteAccount',
    'handleApplyEditing',
  ]) {
    const fnPattern = new RegExp(
      `const\\s+${fnName}\\s*=[^\\n]*\\n\\s*if\\s*\\([^)]*!canEdit`,
    )
    assert.match(viewSrc, fnPattern, `${fnName} must guard against !canEdit`)
  }
})
