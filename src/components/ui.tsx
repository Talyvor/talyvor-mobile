import { BffError } from '@talyvor/bff-client'
import { type ComponentRef, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AccessibilityInfo, Animated, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps, type TextStyle } from 'react-native'
import { router, type Href } from 'expo-router'
import { BottomTabBarHeightContext } from 'expo-router/build/react-navigation/bottom-tabs/index'
import { NavigationContext } from 'expo-router/build/react-navigation/core/index'
import { SafeAreaInsetsContext, SafeAreaView } from 'react-native-safe-area-context'

import { durations, easings, haptic, sheetDragClose, spring, useReduceMotion } from '../motion'

import { useSession } from '../session'
import { play } from '../sound'
import { fonts, SurfaceContext, useTheme } from '../theme'
import { Backdrop, ScreenHues, SheetWash, useHues, type BackdropStrength, type Hues } from './backdrop'
import { DoneTick } from './effects'
import { Icon, type IconName } from './icon'
import { Shapes } from './live'
import { Press } from './press'
import { tabBarClearance } from './tab-bar'

/** Loads once and on reload (pull-to-refresh, or after a change); a 401 means the session ended, so it signs out. */
export function useLoad<T>(load: () => Promise<T>) {
  const { signOut } = useSession()
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [loading, setLoading] = useState(true)
  const [round, setRound] = useState(0)
  useEffect(() => {
    let live = true
    load()
      .then(
        (d) => live && (setData(d), setError(null)),
        (err) => {
          if (!live) return
          setError(err)
          if (err instanceof BffError && err.status === 401) void signOut()
        },
      )
      .finally(() => live && setLoading(false))
    return () => {
      live = false
    }
  }, [load, signOut, round])
  const reload = useCallback(() => {
    setLoading(true)
    setRound((r) => r + 1)
  }, [])
  return { data, error, loading, reload }
}

/** A screen that scrolls; `footer` holds its decisions at the foot, out of the scroll, as Pocket's .pfoot does. B61.71:
 * every screen draws Talyvor's background behind its top, Calm unless `backdrop` is "full" (Home, an agent's page);
 * `hues` is an agent's own colour on its page, otherwise the account's two. B57.177: `toEnd` keeps a chat's latest line
 * in view, scrolling to the end each time what is in it grows. B57.185: `fill` lets the screen's words grow to its height,
 * so a number pad can sit at its foot as Pocket Live's lock and sign-up steps draw it. B61.76: on a tab, the content
 * scrolls under the floating tab bar and clears it at the end, and pressing the tab you are on scrolls it to the top.
 * B61.126: the glass fills the screen and what is drawn on it is frosted (theme.ts's Surface); `sheet` is a screen that
 * opens as the phone's own sheet, drawn as a sheet is, on the page with its two soft washes. */
export function Screen({
  children,
  onRefresh,
  refreshing = false,
  footer,
  backdrop = 'calm',
  agent,
  hues,
  toEnd,
  fill,
  sheet,
  still,
  header,
}: {
  children: ReactNode
  /** B68.16 — what stays put above the scroll, as a chat's header does */
  header?: ReactNode
  onRefresh?: () => void
  refreshing?: boolean
  footer?: ReactNode
  backdrop?: BackdropStrength
  agent?: boolean
  hues?: Hues
  toEnd?: boolean
  fill?: boolean
  sheet?: boolean
  /** B61.130 — every agent is paused, or the agent whose page it is: the streams stop and turn grey */
  still?: boolean
}) {
  return (
    <ScreenHues hues={hues}>
      <SurfaceContext.Provider value={sheet ? 'sheet' : 'glass'}>
        <ScreenBody {...{ onRefresh, refreshing, footer, backdrop, agent, hues, toEnd, fill, sheet, still, header }}>{children}</ScreenBody>
      </SurfaceContext.Provider>
    </ScreenHues>
  )
}

function ScreenBody({
  children,
  onRefresh,
  refreshing = false,
  footer,
  backdrop,
  agent,
  hues,
  toEnd,
  fill,
  sheet,
  still,
  header,
}: Parameters<typeof Screen>[0]) {
  const { c } = useTheme()
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null)
  const [scrollY] = useState(() => new Animated.Value(0))
  const onScroll = useMemo(() => Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], { useNativeDriver: true }), [scrollY])
  const onTab = useContext(BottomTabBarHeightContext) !== undefined
  const bottom = useContext(SafeAreaInsetsContext)?.bottom ?? 0
  useTabToTop(onTab, scroller)
  const body = (
    <Animated.ScrollView
      ref={scroller}
      contentContainerStyle={[styles.screen, fill && { flexGrow: 1 }, onTab && !footer && { paddingBottom: tabBarClearance(bottom) }]}
      onContentSizeChange={toEnd ? () => scroller.current?.scrollToEnd({ animated: true }) : undefined}
      onScroll={onScroll}
      scrollEventThrottle={16}
      refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={c.ink} /> : undefined}>
      {children}
    </Animated.ScrollView>
  )
  return (
    <View style={{ flex: 1, backgroundColor: c.page }}>
      {sheet ? <SheetWash /> : <Backdrop strength={backdrop ?? 'calm'} agent={agent} hues={hues} scrollY={scrollY} still={still} />}
      <SafeAreaView style={{ flex: 1 }} edges={footer ? ['top', 'left', 'right', 'bottom'] : ['top', 'left', 'right']}>
        {header ? <View style={styles.header}>{header}</View> : null}
        {footer ? (
          <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
            {body}
            <View testID="screen-footer" style={styles.footer}>
              {footer}
            </View>
          </KeyboardAvoidingView>
        ) : (
          body
        )}
      </SafeAreaView>
    </View>
  )
}

/** B61.76 — pressing the tab you are on scrolls its screen to the top; a screen that is not a tab's has no tab to press. */
function useTabToTop(onTab: boolean, scroller: { current: { scrollTo: (to: { y: number; animated: boolean }) => void } | null }) {
  const navigation = useContext(NavigationContext)
  const reduce = useReduceMotion()
  useEffect(() => {
    if (!onTab || !navigation) return
    return navigation.addListener('tabPress' as never, () => {
      if (navigation.isFocused()) scroller.current?.scrollTo({ y: 0, animated: !reduce })
    })
  }, [onTab, navigation, reduce, scroller])
}

/** B61.99 — whether the text sits on a card: small text with no card under it sits on the background (DESIGN.md
 * section 6), so it is ink-2, never ink-3. */
const OnCard = createContext(false)

export function Eyebrow({ children }: { children: ReactNode }) {
  const { c } = useTheme()
  const onCard = useContext(OnCard)
  return <Text style={[styles.eyebrow, { color: onCard ? c.ink3 : c.ink2 }]}>{children}</Text>
}

/** A pushed screen's way back: to the screen behind it, or to `home` when it was opened from a link with nothing behind.
 * `to` names where it goes, as a notice's "Spending" (B57.92), read as "Back to Spending". */
export function Back({ home, to }: { home: Href; to?: string }) {
  const { c } = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={to ? `Back to ${to}` : 'Back'}
      hitSlop={10}
      onPress={() => (router.canGoBack() ? router.back() : router.replace(home))}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 2, alignSelf: 'flex-start' }}>
      <View style={{ transform: [{ scaleX: -1 }] }}>
        <Icon name="chev" size={16} color={c.ink2} />
      </View>
      <Text style={{ fontFamily: fonts.uiMedium, fontSize: 15, color: c.ink2 }}>{to ?? 'Back'}</Text>
    </Pressable>
  )
}

/** A screen's headline, in the display face: one per screen. */
export function Headline({ children, style }: { children: ReactNode; style?: TextStyle }) {
  const { c } = useTheme()
  return (
    <Text accessibilityRole="header" style={[styles.headline, { color: c.ink }, style]}>
      {children}
    </Text>
  )
}

export function Body({ children, muted, style }: { children: ReactNode; muted?: boolean; style?: TextStyle }) {
  const { c } = useTheme()
  return <Text style={[styles.body, { color: muted ? c.ink2 : c.ink }, style]}>{children}</Text>
}

/** A figure that matters: the display face, tabular. */
export function Figure({ children, size = 15, tone }: { children: ReactNode; size?: number; tone?: string }) {
  const { c } = useTheme()
  return <Text style={{ fontFamily: fonts.display, fontSize: size, color: tone ?? c.ink, fontVariant: ['tabular-nums'] }}>{children}</Text>
}

/** Pocket's card: frosted glass with a hairline (B61.126), or white with a shadow where it sits on cloud; `tight` is
 * .card.tight, a setting's row. */
export function Card({ children, white, tight, testID }: { children: ReactNode; white?: boolean; tight?: boolean; testID?: string }) {
  const { c } = useTheme()
  return (
    <OnCard.Provider value>
      <View testID={testID} style={[styles.card, tight && styles.tight, white ? [{ backgroundColor: c.page }, styles.shadow] : { backgroundColor: c.card, boxShadow: `inset 0 0 0 1px ${c.hairline}` }]}>{children}</View>
    </OnCard.Provider>
  )
}

/** How far a switch's thumb travels from off to on. */
const KNOB_TRAVEL = 18

type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'danger' | 'soft-danger' | 'ghost'

/** 52 tall and round; the primary one is ink and full width. `primary` is today's name for the primary variant. `small`
 * is .btn.sm, 34 tall beside a row's words, with its touch area grown to 50. `soft-danger` is Pocket's .btn.danger, red on
 * danger-50 with no outline, as Pocket Live's close-account sheet draws it (B57.226). */
export function Button({
  label,
  onPress,
  primary,
  variant = primary ? 'primary' : 'outline',
  disabled,
  hint,
  accessibilityLabel,
  small,
  icon,
  testID,
  haptic,
  done,
}: {
  label: string
  onPress: () => void
  primary?: boolean
  variant?: ButtonVariant
  disabled?: boolean
  /** why it is disabled, for a screen reader */
  hint?: string
  /** what a screen reader says when the label alone is not enough, as on a row of Review buttons */
  accessibilityLabel?: string
  small?: boolean
  /** a mark before the label in its colour, as Approve with Face ID draws one (B57.147) */
  icon?: IconName
  testID?: string
  /** a light haptic when pressed; false on a decline (B61.73) */
  haptic?: boolean
  /** B61.130 — its small job is done: green with a tick, and it takes no press, until its sheet closes */
  done?: boolean
}) {
  const { c, dark } = useTheme()
  const [h1, h2] = useHues()
  const look = {
    primary: { backgroundColor: c.primary, color: c.onPrimary },
    secondary: { backgroundColor: c.cloud2, boxShadow: `inset 0 0 0 1px ${c.frostLine}`, color: c.ink },
    outline: { borderWidth: 1.5, borderColor: c.control, color: c.ink },
    danger: { borderWidth: 1.5, borderColor: c.danger, color: c.danger },
    'soft-danger': { backgroundColor: c.danger50, color: c.danger },
    ghost: { color: c.ink },
  }[variant]
  const { color, ...box } = look
  const text = <Text style={[styles.buttonText, { color }, small && { fontSize: 14 }]}>{label}</Text>
  // B61.130 — a main button carries a glow of the page's two colours under it (pocket-live DESIGN.md section 15).
  const glow = variant === 'primary' && !disabled && !done ? { boxShadow: `0 10px 26px -10px ${h1}B3, 0 2px 6px -2px ${h2}66` } : null
  const did = done ? { backgroundColor: c.success, borderWidth: 0, boxShadow: undefined } : null
  return (
    <Press
      accessibilityRole="button"
      testID={testID}
      accessibilityLabel={done ? 'Done' : accessibilityLabel}
      accessibilityState={{ disabled: disabled || done }}
      accessibilityHint={disabled && !done ? hint : undefined}
      disabled={disabled || done}
      onPress={onPress}
      haptic={haptic}
      hitSlop={small ? 8 : undefined}
      ripple={variant === 'primary' ? 'onPrimary' : variant === 'ghost' ? undefined : 'ink'}
      radius={small ? 17 : 26}
      style={({ pressed }) => [styles.button, box, glow, did, small ? styles.small : variant === 'primary' && { alignSelf: 'stretch' }, pressed && !disabled && !done && { opacity: 0.6 }, disabled && !done && { opacity: 0.45 }]}>
      {done ? (
        <DoneTick colour={dark ? '#06281A' : '#FFFFFF'} />
      ) : icon ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Icon name={icon} color={color} />
          {text}
        </View>
      ) : (
        text
      )}
    </Press>
  )
}

type ChipTone = 'plain' | 'good' | 'bad' | 'wait' | 'paused'

/** A status in words: green and red are always paired with what they mean. */
export function Chip({ children, tone = 'plain', dot }: { children: ReactNode; tone?: ChipTone; dot?: boolean }) {
  const { c } = useTheme()
  const [backgroundColor, color] = {
    plain: [c.cloud2, c.ink2],
    good: [c.success50, c.success],
    bad: [c.danger50, c.danger],
    wait: [c.tangerine50, c.tangerineInk],
    paused: [c.cloud2, c.ink2],
  }[tone]
  return (
    <View style={[styles.chip, { backgroundColor }, (tone === 'plain' || tone === 'paused') && { boxShadow: `inset 0 0 0 1px ${c.frostLine}` }]}>
      {dot ? <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: color }} /> : null}
      <Text style={[styles.chipText, { color }]}>{children}</Text>
    </View>
  )
}

/** A role switch with its words beside it; `sub` is the line under them, as Pocket Live's setting rows draw it. */
export function Toggle({ label, sub, value, onValueChange, disabled }: { label: string; sub?: string; value: boolean; onValueChange: (on: boolean) => void; disabled?: boolean }) {
  const { c, dark } = useTheme()
  // B61.130 — the thumb stretches under the finger and springs across (pocket-live DESIGN.md section 15); with Reduce
  // Motion it stands at its side.
  const reduce = useReduceMotion()
  const [across] = useState(() => new Animated.Value(value ? KNOB_TRAVEL : 0))
  const [stretch] = useState(() => new Animated.Value(1))
  useEffect(() => {
    if (reduce) return across.setValue(value ? KNOB_TRAVEL : 0)
    const a = Animated.spring(across, { toValue: value ? KNOB_TRAVEL : 0, ...spring, useNativeDriver: true })
    a.start()
    return () => a.stop()
  }, [value, reduce, across])
  const stretchTo = (to: number) => {
    if (!reduce) Animated.timing(stretch, { toValue: to, duration: to > 1 ? durations.pressIn : durations.switch, easing: to > 1 ? easings.std : easings.pop, useNativeDriver: true }).start()
  }
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      onPressIn={() => stretchTo(32 / 20)}
      onPressOut={() => stretchTo(1)}
      onPress={() => {
        // B61.127 — a switch flips with tick.wav and a light haptic (pocket-live DESIGN.md section 15).
        play('tick')
        haptic('light')
        onValueChange(!value)
      }}
      style={styles.toggleRow}>
      {sub ? (
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.body, { color: c.ink, fontFamily: fonts.uiMedium }]}>{label}</Text>
          <Text style={[styles.sub, { color: c.ink3 }]}>{sub}</Text>
        </View>
      ) : (
        <Text style={[styles.body, { color: c.ink, flex: 1 }]}>{label}</Text>
      )}
      <View style={[styles.toggle, { backgroundColor: value ? c.ink : c.control }]}>
        <Animated.View
          testID="toggle-knob"
          style={[styles.knob, { left: 3, backgroundColor: value && dark ? '#111216' : '#FFFFFF', transformOrigin: value ? 'right' : 'left', transform: [{ translateX: across }, { scaleX: stretch }] }]}
        />
      </View>
    </Pressable>
  )
}

/** A labelled input. */
export function Field({ label, ...input }: { label: string } & Omit<TextInputProps, 'style'>) {
  const { c } = useTheme()
  return (
    <View style={{ gap: 6 }}>
      <Text style={[styles.fieldLabel, { color: c.ink2 }]}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={c.ink3}
        style={[styles.input, { backgroundColor: c.page, borderColor: c.control, color: c.ink }]}
        {...input}
      />
    </View>
  )
}

/** Pocket's .note: a small line on cloud with its mark, for what a screen tells rather than asks.
 *  B57.195 — `tone="warn"` is Pocket's .note2.warnnote, on tangerine, for something that needs the person again; `link`
 *  is a page the note names, a line of its own under the sentence. */
export function Note({ icon, children, tone, link, testID = 'note' }: {
  icon: IconName
  children: string
  tone?: 'warn'
  link?: { label: string; onPress: () => void }
  testID?: string
}) {
  const { c } = useTheme()
  const ink = tone === 'warn' ? c.tangerineInk : c.ink2
  return (
    <View testID={testID} style={{ flexDirection: 'row', gap: 10, paddingVertical: 12, paddingHorizontal: 14, borderRadius: 14, ...(tone === 'warn' ? { backgroundColor: c.tangerine50 } : { backgroundColor: c.card, boxShadow: `inset 0 0 0 1px ${c.hairline}` }) }}>
      <Icon name={icon} size={20} color={ink} />
      <View style={{ flex: 1, gap: 6 }}>
        <Text style={{ fontFamily: fonts.ui, fontSize: 13.5, lineHeight: 19, color: ink }}>{children}</Text>
        {link ? (
          <Text accessibilityRole="link" onPress={link.onPress} style={{ alignSelf: 'flex-start', fontFamily: fonts.uiBold, fontSize: 13.5, lineHeight: 19, color: c.ink, textDecorationLine: 'underline' }}>
            {link.label}
          </Text>
        ) : null}
      </View>
    </View>
  )
}

/** A list row: something on the left, a title over a line, something on the right. A rule above every row but the first.
 * `subTone` colours the line, for one that warns (B57.208, a stopped approval's). */
/** B57.222 — `under` draws chips on the sub line, under the title, as the account switcher draws a role. */
export function Row({ left, title, sub, subTone, under, underTestID, right, first, onPress, accessibilityLabel }: { left?: ReactNode; title: string; sub?: string; subTone?: string; under?: ReactNode; underTestID?: string; right?: ReactNode; first?: boolean; onPress?: () => void; accessibilityLabel?: string }) {
  const { c } = useTheme()
  const subText = sub ? <Text style={[styles.sub, { color: subTone ?? c.ink3 }]}>{sub}</Text> : null
  const body = (
    <>
      {left}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[styles.body, { color: c.ink, fontFamily: fonts.uiMedium }]}>{title}</Text>
        {under ? (
          <View testID={underTestID} style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, rowGap: 4, marginTop: 2 }}>
            {subText}
            {under}
          </View>
        ) : (
          subText
        )}
      </View>
      {right}
    </>
  )
  const style = [styles.row, !first && { borderTopWidth: 1, borderTopColor: c.line }]
  return onPress ? (
    <Press kind="row" accessibilityRole="button" accessibilityLabel={accessibilityLabel} onPress={onPress} style={style}>
      {body}
    </Press>
  ) : (
    <View style={style}>{body}</View>
  )
}

/** A budget bar: how much of it is used, 0 to 1, in ink. */
export function Bar({ value, label, thin }: { value: number; label: string; thin?: boolean }) {
  const { c } = useTheme()
  const used = Math.min(1, Math.max(0, value))
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(used * 100) }}
      style={{ height: thin ? 6 : 10, borderRadius: 999, backgroundColor: c.tint, overflow: 'hidden' }}>
      <View style={{ width: `${used * 100}%`, height: '100%', borderRadius: 999, backgroundColor: c.ink }} />
    </View>
  )
}

/** The bottom sheet's frame: the tangerine band, the grab handle, rounded at the top. */
/** B61.77 — moves a screen reader's focus to `target` once the sheet holding it has risen. */
function useFocusOnOpen(target: { current: ComponentRef<typeof Pressable> | null }) {
  useEffect(() => {
    const t = setTimeout(() => {
      if (target.current) AccessibilityInfo.sendAccessibilityEvent(target.current, 'focus')
    }, durations.sheetIn)
    return () => clearTimeout(t)
  }, [target])
}

/** B61.77 — a sheet's Close: it puts the sheet away, and focus moves to it when the sheet opens. */
function SheetClose({ onClose }: { onClose: () => void }) {
  const { c } = useTheme()
  const ref = useRef<ComponentRef<typeof Pressable>>(null)
  useFocusOnOpen(ref)
  return (
    <Pressable ref={ref} accessibilityRole="button" accessibilityLabel="Close" hitSlop={10} onPress={onClose} style={{ alignSelf: 'flex-end' }}>
      <Icon name="x" color={c.ink2} />
    </Pressable>
  )
}

/** A sheet rising over the screen. With `onClose` it has Close at the top, focus moves to it, and dragging the grab bar
 * down more than 110 points closes it (B61.77, pocket-live DESIGN.md section 5, move 3); a shorter drag springs back. The
 * drag is a shortcut: Close does the same for anyone who cannot drag. `edge={false}` leaves off the tangerine band, as
 * Pocket Live draws every sheet but the approval's (B57.226). B61.126: on the page with the screen's two soft washes. */
export function Sheet(props: { children: ReactNode; onClose?: () => void; edge?: boolean }) {
  return (
    <SurfaceContext.Provider value="sheet">
      <SheetBody {...props} />
    </SurfaceContext.Provider>
  )
}

function SheetBody({ children, onClose, edge = true }: { children: ReactNode; onClose?: () => void; edge?: boolean }) {
  const { c } = useTheme()
  const reduce = useReduceMotion()
  const [drag] = useState(() => new Animated.Value(0))
  const from = useRef(0)
  const back = () => (reduce ? drag.setValue(0) : Animated.spring(drag, { toValue: 0, ...spring, useNativeDriver: false }).start())
  return (
    <Animated.View accessibilityViewIsModal style={[styles.sheet, styles.shadow, { backgroundColor: c.page, transform: [{ translateY: drag }] }]}>
      <SheetWash />
      {edge ? <View style={[styles.band, { backgroundColor: c.tangerine }]} /> : null}
      <View
        testID="sheet-grab"
        accessible={false}
        style={styles.grabZone}
        onStartShouldSetResponder={() => !!onClose}
        onMoveShouldSetResponder={() => !!onClose}
        onResponderGrant={(e) => {
          from.current = e.nativeEvent.pageY
        }}
        onResponderMove={(e) => drag.setValue(Math.max(0, e.nativeEvent.pageY - from.current))}
        onResponderRelease={(e) => (e.nativeEvent.pageY - from.current > sheetDragClose ? onClose?.() : back())}
        onResponderTerminate={back}>
        <View style={[styles.grab, { backgroundColor: c.cloud2 }]} />
      </View>
      {onClose ? <SheetClose onClose={onClose} /> : null}
      {children}
    </Animated.View>
  )
}

/** B61.77 — the top of a screen that opens as the phone's own sheet (`presentation: 'formSheet'`): the phone drags it down
 * itself, iOS draws its grab bar and Android gets this one, and Close puts it away to the screen under it, or to `home`
 * when it was opened from a link with nothing under it. */
export function SheetTop({ home }: { home: Href }) {
  const { c } = useTheme()
  return (
    <View style={{ gap: 4 }}>
      {Platform.OS === 'android' ? <View style={[styles.grab, { position: 'relative', top: 0, backgroundColor: c.cloud2 }]} /> : null}
      <SheetClose onClose={() => (router.canGoBack() ? router.back() : router.replace(home))} />
    </View>
  )
}

/** Loading as grey shapes (B61.78), a failure in words, or nothing. */
export function LoadState({ loading, error }: { loading: boolean; error: unknown }) {
  const { c } = useTheme()
  if (error) return <Body style={{ color: c.danger }}>Could not load this. Pull down to try again.</Body>
  if (loading) return <Shapes />
  return null
}

// pocket.css: .pk.phone .pbody, .pfoot, .eyebrow, .h-page, .card, .btn, .chip, .toggle, .input, .li, .sheet.bottomsheet.
const styles = StyleSheet.create({
  screen: { paddingHorizontal: 18, paddingTop: 6, paddingBottom: 40, gap: 14 },
  footer: { paddingHorizontal: 18, paddingTop: 12, paddingBottom: 12, gap: 4 },
  header: { paddingHorizontal: 18, paddingVertical: 6 },
  eyebrow: { fontFamily: fonts.uiMedium, fontSize: 12, lineHeight: 16, letterSpacing: 0.48, textTransform: 'uppercase', marginTop: 10 },
  headline: { fontFamily: fonts.display, fontSize: 29, lineHeight: 34, letterSpacing: -0.45 },
  body: { fontFamily: fonts.ui, fontSize: 15, lineHeight: 22 },
  sub: { fontFamily: fonts.ui, fontSize: 13, lineHeight: 18 },
  card: { borderRadius: 24, padding: 20, gap: 10 },
  tight: { borderRadius: 18, paddingVertical: 14, paddingHorizontal: 16 },
  shadow: { boxShadow: '0 1px 2px rgba(17,18,22,0.06), 0 10px 28px rgba(17,18,22,0.07)' },
  button: { height: 52, borderRadius: 999, paddingHorizontal: 22, alignItems: 'center', justifyContent: 'center' },
  small: { height: 34, paddingHorizontal: 14, alignSelf: 'center' },
  buttonText: { fontFamily: fonts.uiBold, fontSize: 16 },
  chip: { flexDirection: 'row', alignSelf: 'flex-start', alignItems: 'center', gap: 6, height: 26, paddingHorizontal: 10, borderRadius: 999 },
  chipText: { fontFamily: fonts.uiMedium, fontSize: 12.5 },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  toggle: { width: 44, height: 26, borderRadius: 999 },
  knob: { position: 'absolute', top: 3, width: 20, height: 20, borderRadius: 10 },
  fieldLabel: { fontFamily: fonts.uiMedium, fontSize: 13 },
  input: { height: 46, borderRadius: 14, borderWidth: 1.5, paddingHorizontal: 14, fontFamily: fonts.ui, fontSize: 15 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11 },
  sheet: { borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingTop: 26, paddingHorizontal: 24, paddingBottom: 34, gap: 10, overflow: 'hidden' },
  band: { position: 'absolute', top: 0, left: 0, right: 0, height: 7 },
  grabZone: { position: 'absolute', top: 0, left: 0, right: 0, height: 26, alignItems: 'center' },
  grab: { position: 'absolute', top: 12, alignSelf: 'center', width: 40, height: 5, borderRadius: 99 },
})
