import type { BffClient, PublicPlan } from '@talyvor/bff-client'

import { markPlansSeen, plansSeen } from './person-chat'

// B69.38 — the live card of a plan shared in a chat with a person (talyvor-chat CHAT-DESIGN.md section 10, screen 16).
// A plan message carries only its link; the card is Lens's read of that link (B69.4), the same read the page outside
// Talyvor draws, so it shows only what the owner chose for the page and changes when the plan changes.

/** How often an open chat reads its plans again. */
export const PLAN_READ_MS = 30_000

/** A plan link as Lens reads it now: the plan as its page shows it, or switched off after this phone once read it live. */
export type PlanRead = { plan: PublicPlan } | { off: true }

/** Reads each link. A link read as a plan is kept as one; one that reads as no plan is "off" only when this phone read
 * it live before (or sent it), and otherwise was never a plan and has no read, so its line stays text. A link that
 * could not be read just now is left out, and the screen keeps what it had. */
export async function readPlans(client: BffClient, tokens: readonly string[]): Promise<Record<string, PlanRead>> {
  const seen = await plansSeen()
  const out: Record<string, PlanRead> = {}
  const live: string[] = []
  for (const token of new Set(tokens)) {
    try {
      const plan = await client.publicPlan(token)
      if (plan) {
        out[token] = { plan }
        live.push(token)
      } else if (seen.has(token)) out[token] = { off: true }
    } catch {
      // read again next time
    }
  }
  if (live.length) await markPlansSeen(live)
  return out
}
