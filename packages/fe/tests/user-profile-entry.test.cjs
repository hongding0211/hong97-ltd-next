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
    for (const candidate of [
      basePath,
      `${basePath}.ts`,
      `${basePath}.tsx`,
      `${basePath}.cjs`,
      path.join(basePath, 'index.ts'),
      path.join(basePath, 'index.tsx'),
    ]) {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return path.relative(root, candidate)
      }
    }
    return null
  }

  function load(relativePath) {
    const filename = path.join(root, relativePath)
    if (relativePath.endsWith('.cjs') || relativePath.endsWith('.json')) {
      return req(filename)
    }
    if (cache.has(filename)) return cache.get(filename).exports

    const module = { exports: {} }
    cache.set(filename, module)

    const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        jsx: ts.JsxEmit.ReactJSX,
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

const { buildPublicProfileHref, resolveProfileCardUserId } = makeLoader()(
  'utils/public-profile.ts',
)

test('buildPublicProfileHref and resolveProfileCardUserId enforce eligibility and locale', () => {
  assert.equal(
    buildPublicProfileHref('8bf87a9b-982d-4a86-83ed-fd7254329293', 'en'),
    '/sso/profile/8bf87a9b-982d-4a86-83ed-fd7254329293',
  )
  assert.equal(
    buildPublicProfileHref('8bf87a9b-982d-4a86-83ed-fd7254329293', 'cn'),
    '/cn/sso/profile/8bf87a9b-982d-4a86-83ed-fd7254329293',
  )
  assert.equal(buildPublicProfileHref('user-1'), '/sso/profile/user-1')
  assert.equal(buildPublicProfileHref(''), null)
  assert.equal(buildPublicProfileHref('   '), null)
  assert.equal(buildPublicProfileHref('..'), null)
  assert.equal(buildPublicProfileHref('a/b'), null)

  assert.equal(
    resolveProfileCardUserId({ userId: 'u1', anonymous: false }),
    'u1',
  )
  assert.equal(resolveProfileCardUserId({ user: { userId: 'u2' } }), 'u2')
  assert.equal(
    resolveProfileCardUserId({
      userId: 'u1',
      user: { userId: 'u2' },
      anonymous: true,
    }),
    null,
  )
  assert.equal(
    resolveProfileCardUserId({
      userId: 'u1',
      disableProfileCard: true,
    }),
    null,
  )
  assert.equal(
    resolveProfileCardUserId({
      userId: undefined,
      user: undefined,
      anonymous: false,
    }),
    null,
  )
})

function createComponentTestContext({
  locale = 'en',
  currentUser = null,
} = {}) {
  const PassThrough = ({ children }) =>
    React.createElement(React.Fragment, null, children ?? null)

  const load = makeLoader({
    '@/lib/utils': { cn: (...args) => args.filter(Boolean).join(' ') },
    '@/components/ui/avatar': {
      Avatar: ({ children, className, style }) =>
        React.createElement(
          'div',
          { 'data-ui-avatar': 'true', className, style },
          children,
        ),
      AvatarFallback: ({ children }) =>
        React.createElement(
          'span',
          { 'data-avatar-fallback': 'true' },
          children,
        ),
    },
    '@/components/ui/button': {
      Button: ({ children, ...rest }) =>
        React.createElement('button', rest, children),
    },
    '@/components/ui/dialog': {
      Dialog: ({ children }) => PassThrough({ children }),
      DialogContent: PassThrough,
      DialogDescription: PassThrough,
      DialogHeader: PassThrough,
      DialogTitle: PassThrough,
    },
    '@components/common/SiteImage': {
      SiteImage: ({ src, alt }) => React.createElement('img', { src, alt }),
    },
    '@components/blog/common/comment/edit': {
      BlogReplyEdit: () => null,
    },
    '@components/trash/CommentTrashForm': {
      CommentTrashForm: () => null,
    },
    '@hooks/useUser': {
      useUser: () => currentUser,
    },
    '@hooks/useLogin': {
      useLogin: () => ({ user: currentUser, isLogin: Boolean(currentUser) }),
    },
    '@utils/emitter': {
      emitter: { on: () => {}, off: () => {}, emit: () => {} },
    },
    'next-i18next': {
      i18n: { language: locale },
      useTranslation: () => ({ t: (key) => key }),
    },
    'next/router': {
      useRouter: () => ({ locale, query: {} }),
    },
    photoswipe: {},
    'photoswipe/lightbox': function FakeLightbox() {
      this.init = () => {}
      this.destroy = () => {}
    },
  })

  return {
    UserProfileLink: load('components/common/UserProfileLink.tsx')
      .UserProfileLink,
    Avatar: load('components/common/Avatar.tsx').default,
    Comments: load('components/blog/common/comment/comments.tsx').Comments,
    TrashComments: load('components/trash/TrashComments.tsx').TrashComments,
  }
}

test('UserProfileLink opens registered users in a new tab and renders non-link spans when disabled or anonymous', () => {
  const { UserProfileLink } = createComponentTestContext({ locale: 'en' })
  const registeredHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(UserProfileLink, { userId: 'u1' }, 'Hong'),
  )
  assert.match(
    registeredHtml,
    /^<a[^>]*href="\/sso\/profile\/u1"[^>]*target="_blank"[^>]*rel="noopener noreferrer"[^>]*>Hong<\/a>$/,
  )
  assert.match(registeredHtml, /class="[^"]*\bnot-prose\b[^"]*\bno-underline\b/)

  const disabledHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(
      UserProfileLink,
      { userId: 'u1', disableProfileCard: true },
      'Hong',
    ),
  )
  assert.doesNotMatch(disabledHtml, /<a\b/)
  assert.match(disabledHtml, /^<span[^>]*>Hong<\/span>$/)

  const anonymousHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(
      UserProfileLink,
      { userId: 'u1', anonymous: true },
      'Anon',
    ),
  )
  assert.doesNotMatch(anonymousHtml, /<a\b/)
  assert.match(anonymousHtml, /^<span[^>]*>Anon<\/span>$/)

  const cnCtx = createComponentTestContext({ locale: 'cn' })
  const cnHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(cnCtx.UserProfileLink, { userId: 'u1' }, 'Hong'),
  )
  assert.match(cnHtml, /href="\/cn\/sso\/profile\/u1"/)
})

test('Avatar links to public profile by default, supports disableProfileCard, and previews image with PhotoSwipe', () => {
  const { Avatar } = createComponentTestContext({ locale: 'en' })
  const ossAvatarUrl =
    'https://ltd-hong97-imgs.oss-cn-shanghai.aliyuncs.com/sso/avatar.png#w=1080&h=1080&th=3hgKDwL5pbdXeHZZhSeKh4V3mPXGd28O'

  const defaultUser = {
    userId: 'miuta-1',
    profile: { name: 'Miuta', avatar: ossAvatarUrl },
  }

  const defaultHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(Avatar, { user: defaultUser, width: 36 }),
  )
  assert.match(
    defaultHtml,
    /href="\/sso\/profile\/miuta-1"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/,
  )

  const disabledHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(Avatar, {
      user: defaultUser,
      width: 36,
      disableProfileCard: true,
    }),
  )
  assert.doesNotMatch(disabledHtml, /<a\b/)

  const previewPhotoHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(Avatar, {
      user: defaultUser,
      width: 240,
      disableProfileCard: true,
      previewOnClick: true,
    }),
  )
  assert.match(previewPhotoHtml, /class="pswp-gallery\b/)
  assert.match(
    previewPhotoHtml,
    /data-pswp-src="https:\/\/ltd-hong97-imgs\.oss-cn-shanghai\.aliyuncs\.com\/sso\/avatar\.png#w=1080&amp;h=1080&amp;th=3hgKDwL5pbdXeHZZhSeKh4V3mPXGd28O"/,
  )
  assert.match(previewPhotoHtml, /data-pswp-width="1080"/)
  assert.match(previewPhotoHtml, /data-pswp-height="1080"/)
  assert.doesNotMatch(previewPhotoHtml, /\/sso\/profile\//)

  const fallbackOnlyUser = {
    userId: 'no-avatar-1',
    profile: { name: 'NoAvatar' },
  }
  const previewFallbackHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(Avatar, {
      user: fallbackOnlyUser,
      width: 240,
      disableProfileCard: true,
      previewOnClick: true,
    }),
  )
  assert.doesNotMatch(previewFallbackHtml, /pswp-gallery/)
  assert.doesNotMatch(previewFallbackHtml, /<a\b/)
})

test('Blog Comments link registered authors in a new tab without nesting and skip anonymous/deleted-account users', () => {
  const { Comments } = createComponentTestContext({ locale: 'en' })
  const html = ReactDOMServer.renderToStaticMarkup(
    React.createElement(Comments, {
      blogId: 'post-1',
      comments: [
        {
          commentId: 'c1',
          userId: 'u-reg',
          anonymous: false,
          name: 'RegisteredAuthor',
          content: 'Nice post',
          time: 1700000000000,
          user: {
            userId: 'u-reg',
            profile: { name: 'RegisteredAuthor' },
          },
        },
        {
          commentId: 'c2',
          anonymous: true,
          name: 'RandomGuest',
          content: 'Anon post',
          time: 1700000001000,
        },
        {
          commentId: 'c3',
          userId: 'deleted-user',
          anonymous: false,
          name: 'GoneUser',
          content: 'Orphaned user comment',
          time: 1700000002000,
          user: undefined,
        },
      ],
    }),
  )

  const anchors = html.match(/<a\b[^>]*>/g) ?? []
  assert.equal(anchors.length, 1)
  assert.match(
    anchors[0],
    /href="\/sso\/profile\/u-reg"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/,
  )
  assert.doesNotMatch(html, /RandomGuest<\/div><\/a>/)
  assert.doesNotMatch(html, /deleted-user/)
  assert.match(html, /class="[^"]*\bgroup-hover:underline\b/)
  assert.doesNotMatch(html, /group-hover:text-neutral-900/)
})

test('TrashComments link registered authors outside the reply button and leave anonymous/deleted entries plain', () => {
  const { TrashComments } = createComponentTestContext({ locale: 'cn' })
  const html = ReactDOMServer.renderToStaticMarkup(
    React.createElement(TrashComments, {
      comments: [
        {
          commentId: 't1',
          userId: 'u-trash',
          anonymous: false,
          name: 'TrashAuthor',
          content: 'Hello trash',
          time: 1700000000000,
        },
        {
          commentId: 't2',
          anonymous: true,
          name: 'TempVisitor',
          content: 'Anon trash',
          time: 1700000001000,
        },
        {
          commentId: 't3',
          anonymous: true,
          deleted: true,
          content: '',
          time: 1700000002000,
        },
      ],
    }),
  )

  const anchors = html.match(/<a\b[^>]*>/g) ?? []
  assert.equal(anchors.length, 1)
  assert.match(
    anchors[0],
    /href="\/cn\/sso\/profile\/u-trash"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/,
  )
  assert.doesNotMatch(html, /<button\b[\s\S]*?<a\b/)
  assert.match(html, /<\/a><button\b/)
  assert.match(anchors[0], /class="[^"]*\bgroup\b/)
  assert.match(html, /<span class="group-hover:underline">TrashAuthor<\/span>/)
  assert.doesNotMatch(
    html,
    /<span class="[^"]*\bgroup\b[^"]*"><span class="group-hover:underline">TempVisitor<\/span><\/span>/,
  )
})

test('AppLayout, ProfileView, ImagesV2, and Permissions page wire profile link & PhotoSwipe options properly', () => {
  const appLayoutSrc = fs.readFileSync(
    path.join(root, 'components/app-layout/AppLayout.tsx'),
    'utf8',
  )
  const profileViewSrc = fs.readFileSync(
    path.join(root, 'components/sso/profile-view.tsx'),
    'utf8',
  )
  const imagesV2Src = fs.readFileSync(
    path.join(root, 'components/common/images-v2/index.tsx'),
    'utf8',
  )
  const permissionsSrc = fs.readFileSync(
    path.join(root, 'pages/tools/permissions/[permissionKey].tsx'),
    'utf8',
  )

  const disabledAvatarMatches =
    appLayoutSrc.match(/<Avatar[\s\S]*?disableProfileCard[\s\S]*?\/>/g) ?? []
  assert.equal(disabledAvatarMatches.length, 2)

  assert.match(
    profileViewSrc,
    /<Avatar[\s\S]*?disableProfileCard[\s\S]*?previewOnClick[\s\S]*?\/>/,
  )
  assert.match(imagesV2Src, /SITE_PHOTOSWIPE_OPTIONS/)
  assert.match(imagesV2Src, /\.\.\.SITE_PHOTOSWIPE_OPTIONS/)

  const permissionLinks = permissionsSrc.match(/<UserProfileLink\b/g) ?? []
  assert.equal(permissionLinks.length, 2)
})
