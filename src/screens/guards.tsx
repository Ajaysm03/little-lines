import { useEffect, useState, type ReactNode } from 'react'
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router'
import { PinPad } from '../components/PinPad'
import { Wordmark } from '../components/Wordmark'
import { Lock, LogOut } from 'lucide-react'
import { ClayButton, PaperCard, Tape } from '../components/cozy'
import { GrownupsFrame } from '../components/cozy/GrownupsFrame'
import { Spinner, cn } from '../components/ui'
import { isParentUnlocked, useSession } from '../state/session-store'
import { useProfiles } from '../state/hooks'
import { useLibrary } from '../state/library-store'
import { useTitle } from '../lib/useTitle'

/** Restores the saved session once, then renders the app. */
export function Root() {
  const status = useSession((s) => s.status)
  const init = useSession((s) => s.init)
  const loadLibrary = useLibrary((s) => s.load)
  useEffect(() => {
    void init()
    void loadLibrary()
  }, [init, loadLibrary])
  if (status === 'loading') return <Splash />
  return <Outlet />
}

/** The loading screen: the wordmark on warm paper and a short note. */
export function Splash({ message = 'Opening your books…' }: { message?: string }) {
  return (
    <div className="grid min-h-dvh place-items-center bg-snow px-6" role="status">
      <div className="flex flex-col items-center gap-5">
        <Wordmark size="lg" animate />
        <span className="ll-studio-pill ll-float flex items-center gap-3 px-5 py-3 font-display text-[1.125rem] font-semibold text-ink-deep">
          <Spinner className="size-5" /> {message}
        </span>
      </div>
    </div>
  )
}

export function IndexRedirect() {
  const { status, profileId, account } = useSession()
  if (status !== 'signed-in') return <Navigate to="/welcome" replace />
  if (account?.role === 'owner') return <Navigate to="/admin" replace />
  if (account && !account.hasParentPin) return <Navigate to="/setup-pin" replace />
  return <Navigate to={profileId ? '/home' : '/profiles'} replace />
}

export function PublicOnly() {
  const status = useSession((s) => s.status)
  if (status === 'signed-in') return <Navigate to="/" replace />
  return <Outlet />
}

export function RequireAccount() {
  const status = useSession((s) => s.status)
  const needsPin = useSession((s) => s.account !== null && !s.account.hasParentPin)
  const isOwner = useSession((s) => s.account?.role === 'owner')
  const location = useLocation()
  if (status !== 'signed-in') return <Navigate to="/welcome" replace state={{ from: location.pathname }} />
  // The owner has no children or PIN; the family screens aren't for them.
  if (isOwner) return <Navigate to="/admin" replace />
  // Google sign-ups choose their parent PIN before anything else.
  if (needsPin && location.pathname !== '/setup-pin') return <Navigate to="/setup-pin" replace />
  return <Outlet />
}

/** The owner console. Anyone else gets "page not found", so the console isn't advertised. */
export function RequireOwner({ notFound }: { notFound: ReactNode }) {
  const status = useSession((s) => s.status)
  const role = useSession((s) => s.account?.role)
  const location = useLocation()
  if (status !== 'signed-in') return <Navigate to="/welcome" replace state={{ from: location.pathname }} />
  if (role !== 'owner') return <>{notFound}</>
  return <Outlet />
}

export function RequireProfile() {
  const profileId = useSession((s) => s.profileId)
  if (!profileId) return <Navigate to="/profiles" replace />
  return <Outlet />
}

/**
 * Grown-ups only. Asks for the parent PIN unless it was entered in the last
 * few minutes. `openWhenNoProfiles` lets a brand-new family add its first child.
 */
export function ParentGate({ children, openWhenNoProfiles }: { children: ReactNode; openWhenNoProfiles?: boolean }) {
  const unlockedNow = useSession(isParentUnlocked)
  useTitle(unlockedNow ? undefined : 'Grown-ups only')
  const side = useMedia('(max-height: 860px) and (min-width: 720px)')
  const unlocked = useSession(isParentUnlocked)
  const unlockParent = useSession((s) => s.unlockParent)
  const logOut = useSession((s) => s.logOut)
  const profiles = useProfiles()
  const navigate = useNavigate()
  // Re-check the expiry every 30 s so an idle grown-ups screen closes itself.
  const [, tick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000)
    return () => clearInterval(t)
  }, [])

  if (unlocked) return <KeepUnlocked>{children}</KeepUnlocked>
  if (openWhenNoProfiles) {
    if (profiles === undefined) return <Splash />
    if (profiles.length === 0) return <>{children}</>
  }

  const lock = (
    <span className="grid size-[5.75rem] shrink-0 place-items-center rounded-full bg-[var(--ll-navy)] text-white shadow-[inset_0_6px_3px_rgb(255_255_255/0.25),inset_0_-7px_7px_rgb(0_0_0/0.2),0_6px_0_var(--ll-navy-dk)]">
      <Lock className="size-10" strokeWidth={2.4} aria-hidden />
    </span>
  )
  const help = (
    <>
      <p className="mt-8 text-[1.0625rem] leading-snug font-bold text-graphite">Forgot it? Sign out and use “Forgot password” to reset your account.</p>
      <ClayButton
        tone="cream"
        size="sm"
        className="mt-4 !text-rust"
        onClick={async () => {
          await logOut()
          navigate('/welcome', { replace: true })
        }}
      >
        <LogOut className="size-5" aria-hidden /> Sign out
      </ClayButton>
    </>
  )

  return (
    <GrownupsFrame back={{ label: 'Back to coloring', onClick: () => navigate(-1) }} width={side ? 'max-w-[56rem]' : 'max-w-[34rem]'} center>
      <div className={cn('relative mx-auto w-full', side ? 'max-w-[52rem]' : 'max-w-[31rem]')}>
        <Tape variant="kraft" className="-top-3 left-1/2 -translate-x-1/2 -rotate-2" />
        {side ? (
          // Short screens: the lock, title and help on the left, the keypad on the right, so it all fits.
          <PaperCard className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-10 px-10 py-8">
            <div className="flex flex-col items-center text-center">
              {lock}
              <h1 className="mt-5 font-display text-title font-semibold text-ink">Grown-ups only</h1>
              <p className="mt-1 max-w-xs text-graphite">Enter your parent PIN to continue.</p>
              {help}
            </div>
            <PinPad title="Grown-ups only" bare accent="var(--ll-navy)" onSubmit={(pin) => unlockParent(pin)} />
          </PaperCard>
        ) : (
          <PaperCard className="flex flex-col items-center px-6 pt-10 pb-8 text-center sm:px-12">
            {lock}
            <div className="mt-4 w-full">
              <PinPad
                title="Grown-ups only"
                headingLevel={1}
                subtitle="Enter your parent PIN to continue."
                accent="var(--ll-navy)"
                onSubmit={(pin) => unlockParent(pin)}
              />
            </div>
            {help}
          </PaperCard>
        )}
      </div>
    </GrownupsFrame>
  )
}

/** Whether a media query matches, kept up to date. */
function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches)
  useEffect(() => {
    const m = window.matchMedia(query)
    const update = () => setOn(m.matches)
    update()
    m.addEventListener('change', update)
    return () => m.removeEventListener('change', update)
  }, [query])
  return on
}

/**
 * While a grown-up is using these screens, keep them unlocked: any tap or key pushes the 10-minute
 * lock back, so a form isn't thrown away mid-edit. It still locks after 10 quiet minutes.
 */
function KeepUnlocked({ children }: { children: ReactNode }) {
  const extend = useSession((s) => s.extendParent)
  useEffect(() => {
    let last = 0
    const onUse = () => {
      const now = Date.now()
      if (now - last < 20_000) return
      last = now
      extend()
    }
    window.addEventListener('pointerdown', onUse)
    window.addEventListener('keydown', onUse)
    return () => {
      window.removeEventListener('pointerdown', onUse)
      window.removeEventListener('keydown', onUse)
    }
  }, [extend])
  return <>{children}</>
}
