export type ProfileDraft = {
  name: string
  gender: string
  birthday?: number
  bio: string
}

function normalize(draft: ProfileDraft): ProfileDraft {
  return { ...draft, name: draft.name.trim(), bio: draft.bio.trim() }
}

export function changedProfileFields(
  previous: ProfileDraft,
  next: ProfileDraft,
): Partial<ProfileDraft> {
  const patch: Partial<ProfileDraft> = {}
  if (next.name && next.name !== previous.name) patch.name = next.name
  if (next.gender && next.gender !== previous.gender) patch.gender = next.gender
  if (next.birthday !== undefined && next.birthday !== previous.birthday) {
    patch.birthday = next.birthday
  }
  if (next.bio !== previous.bio) patch.bio = next.bio
  return patch
}

/** Debounce drafts, serialize PATCH requests, and keep newer edits intact. */
export class ProfileAutosaveQueue {
  private committed: ProfileDraft
  private latest: ProfileDraft
  private timer: ReturnType<typeof setTimeout> | undefined
  private active = false
  private ready = false
  private disposed = false

  constructor(
    baseline: ProfileDraft,
    private readonly persist: (patch: Partial<ProfileDraft>) => Promise<void>,
    private readonly onPending: (pending: boolean) => void,
    private readonly onError: (error: unknown) => void,
    private readonly delay = 650,
  ) {
    this.committed = normalize(baseline)
    this.latest = this.committed
  }

  update(draft: ProfileDraft) {
    if (this.disposed) return
    this.latest = normalize(draft)
    clearTimeout(this.timer)
    this.timer = undefined
    this.ready = false
    if (
      !this.latest.name ||
      (!this.active &&
        Object.keys(changedProfileFields(this.committed, this.latest))
          .length === 0)
    ) {
      this.onPending(this.active)
      return
    }
    this.onPending(true)
    this.timer = setTimeout(() => {
      this.timer = undefined
      this.ready = true
      void this.drain()
    }, this.delay)
  }

  flush() {
    if (this.disposed) return
    clearTimeout(this.timer)
    this.timer = undefined
    this.ready = true
    void this.drain()
  }

  dispose() {
    this.disposed = true
    clearTimeout(this.timer)
    this.timer = undefined
    this.onPending(false)
  }

  private async drain() {
    if (this.disposed || this.active || !this.ready) return
    this.ready = false
    const snapshot = this.latest
    const patch = changedProfileFields(this.committed, snapshot)
    if (!snapshot.name || Object.keys(patch).length === 0) {
      this.onPending(false)
      return
    }
    this.active = true
    this.onPending(true)
    try {
      await this.persist(patch)
      this.committed = { ...this.committed, ...patch }
    } catch (error) {
      if (!this.disposed) this.onError(error)
    } finally {
      this.active = false
      if (!this.disposed) {
        if (this.ready) void this.drain()
        else this.onPending(this.timer !== undefined)
      }
    }
  }
}

export function notifyNativeProfileAutosave(pending: boolean) {
  if (typeof window === 'undefined') return
  const bridge = (
    window as Window & {
      webkit?: {
        messageHandlers?: {
          profileAutosave?: { postMessage: (pending: boolean) => void }
        }
      }
    }
  ).webkit?.messageHandlers?.profileAutosave
  bridge?.postMessage(pending)
}
