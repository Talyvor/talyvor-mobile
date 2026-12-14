// @talyvor/bff-client — the phone app's reads and writes through the BFF's /api/agents and /api/money routes, the same
// routes the web's agentBankApi.ts calls. Every amount is an integer: µLXC, or a currency's minor units; never a float.
//
// The BFF answers a refusal with {"error": "<Lens's sentence>"}; BffError carries that sentence, because it is the
// answer to "why not?" and the screen shows it.

/** Lens economy.Agent. */
export interface Agent {
  id: string
  name: string
  balance_ulxc: number
  spent_ulxc: number
  created_at: string
  /** set while the agent is paused: every movement is refused until it is resumed */
  paused_at?: string
  paused_reason?: string
  description?: string
  archived_at?: string
  /** B57.10: the colour and face Lens picked from the id (or the owner chose); the phone draws them. */
  colour?: string
  face?: string
  /** B61.103 — the picture it wears from Lens's gallery (B61.35): its colour's id, or one of the twenty drawn ones. */
  picture?: string
  /** B48.1 — fiat, crypto or both: the wallets it owns, and the currency its fiat wallet is in (B61.88: its rules' currency). */
  wallet_kind?: 'fiat' | 'crypto' | 'both'
  fiat_currency?: string
}

/** Lens economy.AgentBook: workspace = allocated + unallocated. */
export interface AgentBook {
  workspace_balance_ulxc: number
  allocated_ulxc: number
  unallocated_ulxc: number
  spent_ulxc: number
  agents: Agent[] | null
  all_paused_at?: string
}

/** Lens economy.AgentRules. A zero limit and an empty list are "no rule". */
export interface AgentRules {
  max_per_request_ulxc: number
  hourly_limit_ulxc?: number
  daily_limit_ulxc: number
  weekly_limit_ulxc?: number
  monthly_limit_ulxc: number
  requests_per_minute?: number
  approval_above_ulxc: number
  allowed_models: string[] | null
  allowed_providers: string[] | null
  blocked_payees?: string[] | null
  allowed_payees?: string[] | null
  active_from: string
  active_until: string
  timezone: string
  /** B59.20 — "Can use Instant transfer" (Lens B59.15), off by default. A save without it keeps what Lens holds. */
  may_instant_transfer?: boolean
  /** B61.120 — "Merchants and categories" (Lens B61.43, the web's B61.64): the merchant categories the agent may pay in by
   * card (once it names any, a card payment in another is refused) and those it may never pay in, each a
   * MERCHANT_CATEGORIES id or a four-digit merchant category code. A save without them keeps what Lens holds. */
  allowed_merchant_categories?: string[] | null
  blocked_merchant_categories?: string[] | null
  /** B61.88 — the currency the rules are held in, GBP, EUR, USD or USDC (Lens B61.12), and each amount limit in its minor
   * units. The µLXC limits above are what these are worth for the parked gateway; a save names these and not those. */
  currency?: string
  max_per_payment_minor?: number
  hourly_limit_minor?: number
  daily_limit_minor?: number
  weekly_limit_minor?: number
  monthly_limit_minor?: number
  approval_above_minor?: number
}

/** B61.88 — the rules as a save names them: the currency and its minor-unit limits, and no µLXC limit. */
export type AgentRulesSave = Omit<AgentRules, 'max_per_request_ulxc' | 'hourly_limit_ulxc' | 'daily_limit_ulxc' | 'weekly_limit_ulxc' | 'monthly_limit_ulxc' | 'approval_above_ulxc'>

/** The day's euro reference rates (the BFF's /api/fx, B28.22). */
export interface FXRates {
  rate_date: string
  usd_per_eur: number
  gbp_per_eur: number
}

/** Lens economy.AgentCard (B19.12): an agent's virtual card. The number stays with the issuer. */
export interface AgentCard {
  id: string
  agent_id: string
  last4: string
  exp_month: number
  exp_year: number
  /** lower-case ISO code */
  currency: string
  livemode: boolean
  created_at: string
  /** B28.360 — Lens declines every purchase on a frozen card until it is unfrozen */
  frozen?: boolean
  frozen_at?: string
}

/** B57.70 — Lens economy.AgentSummary (B57.12, relayed by the BFF's B57.20): one agent's page, every figure read in one
 * transaction at `as_of`. */
export interface AgentSummary {
  as_of: string
  agent: Agent
  /** set while every agent of the workspace is paused, this one with them */
  all_paused_at?: string
  month: { start: string; end: string; spent_ulxc: number; forecast_ulxc: number; monthly_limit_ulxc: number }
  /** its requests waiting for a person, newest first */
  approvals: AgentApproval[] | null
  card: { status: 'none' | 'active' | 'frozen'; currency?: string; last4?: string }
  currency_accounts: CurrencyAccount[] | null
}

/** B59.44 — Lens economy.RulesJudgement (B55.13): whether a change loosens the rules, each rule it changes in words, and
 * the challenge a looser one is signed over. */
export interface RulesJudgement {
  looser: boolean
  changes: string[] | null
  challenge?: string
  allow_credentials: string[] | null
}

/** B59.44 — the person a card is issued to, as the web's cardholder form asks for them (Lens B19.12). */
export interface Cardholder {
  first_name: string
  last_name: string
  email: string
  /** E.164, e.g. +447700900123; Lens falls back to an unallocated number in test mode when empty (B27.21) */
  phone_number: string
  line1: string
  line2: string
  city: string
  postal_code: string
  /** ISO 3166-1 alpha-2; Lens takes GB when empty */
  country: string
}

/** Lens economy.CardAuthorizationRecord: one purchase on the card, approved or declined by the agent's rules. */
export interface CardAuthorization {
  id: string
  approved: boolean
  /** Lens's sentence: why it was declined, or what approved it */
  reason: string
  /** in the card's currency, minor units */
  amount_minor: number
  currency: string
  merchant_name: string
  created_at: string
}

/** Lens economy.AgentApproval. `model` is empty for a payment. */
export interface AgentApproval {
  id: string
  agent_id: string
  amount_ulxc: number
  model: string
  reason?: string
  payee?: { kind: string; id: string; name: string }
  memo?: string
  status: 'pending' | 'approved' | 'denied' | 'used' | 'expired'
  created_at: string
  /** when it was approved or denied; on an expired one, set only if it was approved and then not used */
  decided_at?: string
  /** when it stops being usable: a pending one 24 hours after it was filed, an approved one 24 hours after the tap */
  expires_at?: string
  /** B57.11 — what pays it, with its balance now; null on one filed before Lens kept it */
  paid_from?: ApprovalPaidFrom | null
  /** B57.11 — the approval amount it was above, and the monthly limit less the month's spend and this amount; null with
   * no monthly limit, and both null on one filed before Lens kept them */
  asks_above_ulxc?: number | null
  budget_left_after_ulxc?: number | null
  /** B59.22 — 'card_challenge' for a 3-D Secure check on the agent's card, decided only signed; absent for the agent's own */
  kind?: 'card_challenge'
  /** B62.4 — what the agent says the payment is for, in its own words (Lens B62.2); "" when it gave none. Never a fact. */
  task?: string
  /** B62.11 — the newest payment it stopped because it was not the one approved (Lens B62.9): the first of payee, amount,
   * currency and agent that differed, and when; null when none did, or once the payment approved was sent */
  stopped?: { changed: 'payee' | 'amount' | 'currency' | 'agent'; at: string } | null
  /** B59.56 — over a Business account's second-approver line (Lens B28.315): it asks for that, and it waits after the
   *  first of its two approvals until a second person approves. */
  over_second_approver_line?: boolean
  waiting_for_second_approver?: boolean
  /** B69.34 — what a plan approval names (Lens B69.9): the plan, every item with its price, the total and their digest,
   *  as the owner signs it; null for every other approval. */
  plan?: PlanShown | null
}

/** B69.34 — Lens economy.PlanShownItem: one item a plan approval names, at the price signed for it (0: nothing to pay). */
export interface PlanShownItem {
  item_id: string
  service: string
  ref: string
  kind: string
  day?: string
  from?: string | null
  to?: string | null
  title: string
  amount_minor: number
  currency?: string
}

/** B69.34 — Lens economy.PlanShown: a plan approval as the owner is shown it and signs it. */
export interface PlanShown {
  plan_id: string
  title: string
  items: PlanShownItem[] | null
  currency: string
  total_minor: number
  digest: string
}

/** Lens economy.PaidFrom (B57.11): what pays an approval, named in words, its amount in that currency and its balance now. */
export interface ApprovalPaidFrom {
  kind: 'lxc' | 'account' | 'marketplace_bill' | 'card'
  account_id: string
  name: string
  currency: string
  amount_minor: number
  /** µLXC for an agent's LXC balance, minor units for an account; null for the bill and a card */
  balance_minor: number | null
}

/** Lens economy.StatementLine. */
export interface StatementLine {
  posting_id: number
  entry_id: string
  at: string
  account: string
  kind: string
  amount_ulxc: number
  counterparty: string
  balance_after_ulxc: number
  label?: string
  memo?: string
  /** the model a question's posting was for; empty on every other posting */
  model?: string
  /** B57.13 — on a statement read by day: the day a model's line covers, in the statement's time zone, and how many
   * questions it is */
  day?: string
  requests?: number
}

/** Lens economy.Statement: every agent wallet a workspace has over [from, to). */
export interface Statement {
  from: string
  to: string
  accounts: { account: string; opening_ulxc: number; in_ulxc: number; out_ulxc: number; closing_ulxc: number }[] | null
  lines: StatementLine[] | null
  /** "day" when the lines are read by model and day (B57.13), time_zone the zone those days are counted in */
  group?: string
  time_zone?: string
}

/** A model the deployment offers, as Lens's catalog names it. */
export interface CatalogModel {
  id: string
  display_name?: string
}

/** A statement file's type: the CSV, the JSON or the PDF Lens writes, or the period as a CSV of double-entry journal
 * lines Xero and QuickBooks import (the web's StatementFormat). */
export type StatementFormat = 'csv' | 'json' | 'pdf' | 'journal'

const STATEMENT_ACCEPT: Record<StatementFormat, string> = { csv: 'text/csv', json: 'application/json', pdf: 'application/pdf', journal: 'text/csv' }

/** Lens economy.WorkspaceAccount (B59.6): who the account is for and the kind of money it holds, both set when it is made. */
export interface WorkspaceAccount {
  workspace_id: string
  account_type: 'business' | 'personal'
  money_kind: 'fiat' | 'stablecoin' | 'hybrid'
  /** B30.151 — Lens holds the account for review (B30.149): it can sign in and read, and moves no money until released.
   * Absent on an account that is not held (the BFF passes it through only when Lens sends it, suite B30.150). */
  under_review?: boolean
  /** The one sentence a held account is told; absent when Lens sends none. */
  notice?: string
}

/** B61.60 — the workspace's plan as Lens has it (the BFF's GET /api/plan, suite B61.59): its id and its name as people
 * read it, the ladder it is chosen from, whether a contract sets it, its monthly price in minor units by currency (null
 * on Custom, which a contract prices), the agents it takes (-1 is unlimited), the agents it has, and its people. */
export interface WorkspacePlan {
  plan: string
  name?: string
  account_type?: 'personal' | 'business'
  on_contract?: boolean
  price_minor?: Record<string, number> | null
  agents: number
  agents_used: number
  seats: number
  /** B61.116 — its allowances this month (Lens B61.58, through suite B61.116's GET /api/plan); absent when Lens's are not counts. */
  allowances?: PlanAllowance[]
  /** B68.96 — the agent answers the plan includes this month (Lens B68.94; -1 is no limit) and how many are used; both
   * absent when the BFF did not read them whole. */
  answers_included?: number
  answers_used?: number
}

/** B61.116 — one of the plan's allowances this month: fx per currency sold, or local or international payments, with
 * what is free, used and left (-1 is no limit) and, for payments, the fee above it in minor units by currency. */
export interface PlanAllowance {
  allowance: string
  currency?: string
  free: number
  used: number
  left: number
  fee_bps?: number
  fee_minor?: Record<string, number>
}

/** B61.116 — what a payment out in currency costs before it is sent, as Lens prices it (B61.58): free while the plan's
 * local payments this month last (left, or -1 for no limit), then fee_minor in that currency. undefined when Lens has not
 * said: no allowance read, or no fee set for that currency (Lens refuses that payment in its own words). */
export type PaymentFee = { free: true; left: number } | { free: false; fee_minor: number }
export function localPaymentFee(plan: WorkspacePlan | null | undefined, currency: string): PaymentFee | undefined {
  const local = plan?.allowances?.find((a) => a.allowance === 'local')
  if (!local || currency === 'USDC') return undefined
  if (local.left !== 0) return { free: true, left: local.left }
  const fee = local.fee_minor?.[currency]
  return fee === undefined ? undefined : { free: false, fee_minor: fee }
}

/** B61.60 — one plan of a ladder, as Lens's GET /v1/public/plans states it (Lens B61.57). -1 is unlimited. */
export interface LadderPlan {
  id: string
  /** Solo, Crew, Fleet, Studio, Company, Group or Custom. */
  name: string
  /** The monthly price in minor units, by currency; null on Custom, which a contract prices. */
  price_minor: Record<string, number> | null
  by_contract?: boolean
  agents: number
  people: number
  /** B68.96 — the agent answers a month the plan includes (Lens B68.94); -1 is no limit, absent when Lens did not say. */
  answers_included?: number
}

/** B61.60 — both ladders, each from the smallest plan up, and the currencies they are priced in. */
export interface PlanLadders {
  currencies: string[]
  /** The currency a stablecoin account pays its plan in. */
  stablecoin_priced_in: string
  personal: LadderPlan[]
  business: LadderPlan[]
}

/** B61.60 — the public pricing's ladders and each plan's exchange fee (basis points over the reference rate, by plan),
 * each left out when Lens did not state it whole. */
export interface PlanPricing {
  ladders?: PlanLadders
  fees?: { fx_margin_bps?: Record<string, number> }
}

/** Lens economy.CurrencyAccount:the company's or an agent's account in one currency, in minor units. */
export interface CurrencyAccount {
  id: string
  /** "" for the company's own */
  agent_id?: string
  currency: string
  purpose: 'company' | 'agent'
  status: string
  name: string
  /** test plus live (B54.31): never shown as money, which is live_minor alone */
  balance_minor: number
  test_minor: number
  live_minor: number
}

/** B59.26 — Lens economy.MoneyStatementLine (B56.14): one posting to a currency account, money in positive, out negative. */
export interface MoneyStatementLine {
  entry_id: string
  line: number
  at: string
  /** the entry's: payment_in, card_charge, card_refund, card_dispute_won, … */
  kind: string
  amount_minor: number
  counterparty: string
  memo?: string
  /** on a card_charge: the issuer's id for the payment, which a dispute names */
  partner_ref?: string
  /** B61.135 — pending, sent, completed, failed or returned (B30.23) */
  state?: string
  /** B61.135 — what the paying agent said the payment was for, on money out only (B62.2) */
  task?: string
  balance_after_minor: number
}

/** B59.26 — Lens economy.MoneyStatement: one currency account over [from, to). */
export interface MoneyStatement {
  account_id: string
  agent_id?: string
  currency: string
  from: string
  to: string
  /** B61.135 — the account's own name, if it was given one, and opening + in − out = closing, in minor units */
  name?: string
  opening_minor?: number
  in_minor?: number
  out_minor?: number
  closing_minor?: number
  lines: MoneyStatementLine[] | null
}

/** B61.135 — a currency account's statement as a file (Lens B61.131 and B61.132): the branded PDF, the Excel workbook or the CSV. */
export type MoneyStatementFormat = 'pdf' | 'xlsx' | 'csv'

export const MONEY_STATEMENT_MIME: Record<MoneyStatementFormat, string> = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
}

/** B59.26 — where a card dispute stands (Lens economy.CardDispute*). */
export type CardDisputeStatus = 'opened' | 'with_issuer' | 'won' | 'lost'

/** B59.26 — Lens economy.CardDispute: one dispute of a card payment, named by the issuer's id for the payment. */
export interface CardDispute {
  id: string
  payment_id: string
  agent_id?: string
  card_id: string
  merchant: string
  amount_minor: number
  currency: string
  reason: string
  status: CardDisputeStatus
  /** what came back of the payment: the payment once won, else 0 */
  credited_minor: number
  decided_at?: string
  created_at: string
}

/** B59.26 — Lens economy.CardPaymentRefund: a merchant's refund of a card payment, and what it credited. */
export interface CardRefund {
  id: string
  payment_id: string
  agent_id?: string
  card_id: string
  merchant: string
  /** what the merchant refunded */
  amount_minor: number
  currency: string
  /** what came back: no more than was left of the payment */
  credited_minor: number
  created_at: string
}

/** B59.55 — where a card spend stands (Lens economy.CardSpend*). */
export type CardSpendStatus = 'asked' | 'awaiting_approval' | 'issuing' | 'active' | 'expired' | 'failed'

/** B59.55 — Lens economy.CardSpend (B59.21): an agent's ask to pay a merchant by card, on a one-time card for the amount
 * or by raising a standing card's limit for it. The amount is the budget the owner approved. */
export interface CardSpend {
  id: string
  agent_id: string
  merchant: string
  amount_minor: number
  currency: string
  /** the standing card whose limit it raises; absent for a one-time card */
  standing_card_id?: string
  status: CardSpendStatus
  /** the approval it waits on in Approvals */
  approval_id?: string
  detail?: string
  /** the one-time card, once issued */
  card?: { id: string; merchant: string; cap_minor: number; currency: string; status: string; last4?: string; expires_at?: string }
  /** when a standing card's raise ends */
  expires_at?: string
  created_at: string
}

/** Lens economy.OutsidePayee (B30.16): a saved payee outside Talyvor. */
export interface OutsidePayee {
  id: string
  name: string
  country: string
  /** a close or no match cannot be paid until the owner confirms it with a passkey */
  needs_confirmation: boolean
  /** read only for the payee's own currency; never shown or read aloud */
  iban?: string
  routing_number?: string
  account_number?: string
  /** set while screening holds the payee for an operator */
  screening?: string
  /** B59.20 — a payee paid at a wallet: its network and address (Lens B46); none for a bank account */
  network?: string
  address?: string
  /** B59.33 — a bank of the owner's own, the one Wallets withdraws to (Lens B59.51) */
  own?: boolean
  created_at: string
}

/** B59.33 — a withdrawal from a company account to a bank saved as the owner's own (Lens economy.Withdrawal). */
export interface WithdrawalRequest {
  payee_id: string
  amount_minor: number
}

/** B59.33 — Lens economy.Conversion between the company's two sides (B59.51): sell_minor leaves, the fee (margin) included. */
/** B61.85 — which way Add money (to_agent) or Take back (to_company) moves money. */
export type FundingDirection = 'to_agent' | 'to_company'

/** B61.85 — Lens economy.AgentFunding: one move between the company's account and an agent's, and what each holds after. */
export interface AgentFundingMove {
  direction: FundingDirection
  currency: string
  amount_minor: number
  company_account_id: string
  agent_account_id: string
  agent_id: string
  company_balance_minor: number
  agent_balance_minor: number
}

export interface SideConversion {
  id: string
  sell_minor: number
  sell_currency: string
  margin_minor: number
  buy_minor: number
  buy_currency: string
  /** what the owner gets, the margin taken, in whole units */
  rate: string
  status: string
  expires_at: string
}

/** B59.20 — who an Instant transfer pays (Lens economy.InstantTo…): a Talyvor account, an outside wallet or a bank account. */
export type InstantTo = 'talyvor_account' | 'wallet' | 'bank_account'

/** Lens economy.InstantQuoteRequest (B59.14): every amount in minor units. A bank account names its country. */
export interface InstantQuoteRequest {
  send_minor: number
  send_currency: string
  receive_currency: string
  to: InstantTo
  country: string
}

/** Lens economy.InstantQuote (B59.14), locked until expires_at. send_minor includes the fee; receive_minor is what arrives. */
export interface InstantQuote {
  id: string
  to: InstantTo
  country?: string
  send_minor: number
  send_currency: string
  fee_minor: number
  /** receive_currency per send_currency after the fee, in whole units */
  rate: string
  receive_minor: number
  receive_currency: string
  arrives_in_seconds: boolean
  /** the bank rail's real time when it does not land in seconds */
  arrives_within_seconds?: number
  expires_at: string
  created_at: string
}

/** A send against a quote: to a Talyvor account by its id, or to a saved payee (a wallet or a bank account). */
export interface InstantSend {
  quote_id: string
  to_account_id?: string
  to_payee_id?: string
}

/** Lens economy.InstantLeg: convert, move, then credit or payout; a direct bank payment has the payout alone. */
export interface InstantLeg {
  id: string
  leg: 'convert' | 'move' | 'credit' | 'payout'
  done: boolean
  entry_id?: string
  /** the provider's reference: the move leg's is the on-chain reference */
  partner_ref?: string
  conversion_ref?: string
  sell: { minor: number; currency: string }
  buy: { minor: number; currency: string }
}

/** Lens economy.InstantTransfer (B59.15): where it stands, and the receipt. */
export interface InstantTransfer {
  id: string
  agent_id: string
  from_account_id: string
  to_account_id?: string
  to_payee_id?: string
  to_address?: string
  beneficiary_name: string
  send_minor: number
  send_currency: string
  fee_minor: number
  receive_minor: number
  receive_currency: string
  rate: string
  arrives_in_seconds: boolean
  arrives_within_seconds?: number
  status: 'sent' | 'converted' | 'on_its_way' | 'received' | 'reversed'
  legs: InstantLeg[] | null
  failed_leg?: string
  failure?: string
  created_at: string
  updated_at: string
}

/** Lens economy.OutsidePayment (B30.17): money sent to a saved payee. */
export interface OutsidePayment {
  id: string
  payee_id: string
  payee_name: string
  amount_minor: number
  currency: string
  reference: string
  /** pending | sent | completed | failed | returned */
  status: string
  detail?: string
  created_at: string
}

/** Lens economy.DeviceKey (B40.4): a phone's approval key. */
export interface DeviceKey {
  id: string
  platform: string
  name: string
  person: string
  created_at: string
  last_used_at?: string
  revoked_at?: string
  /** B55.55: answered once, with the workspace's first key (Lens B55.48). */
  recovery_code?: string
}

/** B59.39 — a key that approves for the workspace, as Lens lists them (B55.15): a passkey by its credential id, a phone
 * key by its device id. */
export interface ApprovalKey {
  kind: 'passkey' | 'phone'
  id: string
  name: string
  platform: string
  created_at: string
  last_used_at?: string
}

/** B55.55 — a recovery started without the code (Lens economy.KeyRecovery): a key can be added from ready_at. */
export interface KeyRecovery {
  id: string
  status: 'waiting' | 'cancelled' | 'completed' | 'expired'
  created_at: string
  ready_at: string
  expires_at: string
  /** started by the person asking, who alone adds its key */
  mine: boolean
}

/** B61.34 — Lens economy.FoundPerson (B61.32): a person on Talyvor as a lookup shows them, by their shown name only. */
export interface FoundPerson {
  shown_name: string
}

/** B61.94 — how the signed-in person is found on Talyvor, to be paid (BFF B61.93, Lens B61.32): each switch off until they
 * turn it on. */
export interface PersonFinding {
  /** their Talyvor name, "" until they choose one */
  name: string
  /** the email Talyvor confirmed, "" with none */
  email: string
  phone: string
  by_name: boolean
  by_phone: boolean
  by_email: boolean
}

/** A change to PersonFinding: what is left out stays as it is. */
export type PersonFindingChange = Partial<Pick<PersonFinding, 'name' | 'by_name' | 'by_phone' | 'by_email'>>

/** An answer that is not a person's settings is a failed read, never switches drawn from nothing. */
function asFinding(v: PersonFinding): PersonFinding {
  const strings = [v?.name, v?.email, v?.phone].every((x) => typeof x === 'string')
  const switches = [v?.by_name, v?.by_phone, v?.by_email].every((x) => typeof x === 'boolean')
  if (!strings || !switches) throw new BffError(502, '/api/people/finding', '')
  return v
}

/** B61.34 — a payment to a person, exactly as it is asked a challenge for and then sent (BFF B61.33, Lens B61.32). */
export interface PersonPaymentRequest {
  /** the Talyvor name, phone number or email typed */
  to: string
  amount_minor: number
  currency: string
  /** the account's own account it leaves, in that currency */
  account_id: string
  note: string
  idempotency_key: string
}

/** B61.34 — Lens economy.PersonPayment: one payment to a person, as the sender sees it. */
export interface PersonPayment {
  id: string
  to_shown_name: string
  from_account_id: string
  amount_minor: number
  currency: string
  note?: string
  idempotency_key: string
  created_at: string
}

/** A payment to a saved payee, exactly as it is asked a challenge for and then sent. */
export interface OutsidePaymentRequest {
  account_id: string
  payee_id: string
  amount_minor: number
  currency: string
  reference: string
  idempotency_key: string
}

/** Lens economy.KeyEnrolment (B55.1): a key registered unsigned in a workspace that has one, waiting for a key the workspace
 * has to let it in. `code` is the six digits both devices show. */
export interface KeyEnrolment {
  id: string
  /** passkey | device */
  kind: string
  name: string
  platform?: string
  code: string
  /** waiting | approved | declined | expired */
  status: string
  created_at: string
  expires_at: string
}

/** A device key's signature, where Lens takes an approval's, a mandate's or a payment's assertion (B40.4). */
export interface DeviceAssertion {
  device_id: string
  challenge: string
  signature: string
}

/** B28.475 — Lens economy.AgentFundRequest (B28.73): a key or an assistant asked to fund an agent from the company's
 * account; nothing moves until a person signed in approves it, and then once, its posting's ref the request's key. */
export interface AgentFundRequest {
  id: string
  agent_id: string
  amount_ulxc: number
  status: 'pending' | 'approved' | 'declined'
  /** who filed it, in Lens's words: "workspace_key:key:<key id>", "jwt:user:<user>" (":role:<role>" for a role) */
  requested_by: string
  created_at: string
  decided_at?: string
  decided_by?: string
  approval_url: string
}

/** B28.475 — the challenge approving a fund request is signed over (Lens B50.67), with the request as it is signed for. */
export interface FundRequestChallenge {
  challenge: string
  allow_credentials: string[] | null
  fund_request: AgentFundRequest
}

/** B28.481 — Lens economy.AgentSchedule (B19.8): the agent pays another agent every period, or (B30.18) a standing order
 * pays a saved outside payee amount_minor of currency a tick until end_at. B28.77: paused by the owner, nothing is paid
 * until it is resumed. */
export interface AgentSchedule {
  id: string
  from_agent_id: string
  to_agent_id: string
  /** to a marketplace listing (B19.17); the phone does not draw these */
  to_listing_id?: string
  to_payee_id?: string
  amount_minor?: number
  currency?: string
  end_at?: string
  amount_ulxc: number
  memo?: string
  every: 'hour' | 'day' | 'week' | 'month'
  next_run_at: string
  active: boolean
  paused?: boolean
  created_at: string
}

/** B28.481 — a new schedule to another agent, exactly as its challenge is asked for and then sent (BFF B28.480). */
export interface ScheduleRequest {
  to_agent_id: string
  amount_ulxc: number
  memo: string
  every: AgentSchedule['every']
}

/** B28.481 — what an edit changes (Lens B28.347's ScheduleEdit); a field left out is kept. */
export interface ScheduleEdit {
  to_agent_id?: string
  amount_ulxc?: number
  amount_minor?: number
  memo?: string
  every?: AgentSchedule['every']
}

/** B28.481 — the challenge creating, loosening or resuming a schedule is signed over (Lens B28.477). */
export interface ScheduleChallenge {
  challenge: string
  allow_credentials: string[] | null
}

/** B28.481 — slowest last: an edit to an earlier one of these makes the schedule pay more often. */
const CADENCE: readonly AgentSchedule['every'][] = ['hour', 'day', 'week', 'month']

/** B28.481 — whether an edit lets the schedule pay more (Lens B28.477): another payee, a bigger amount or a faster
 * cadence. Such an edit is signed; one that only tightens it, or changes its memo, is saved at once. */
export function scheduleEditLoosens(sc: AgentSchedule, edit: ScheduleEdit): boolean {
  return (
    (edit.to_agent_id !== undefined && edit.to_agent_id !== sc.to_agent_id) ||
    (edit.amount_ulxc !== undefined && edit.amount_ulxc > sc.amount_ulxc) ||
    (edit.amount_minor !== undefined && edit.amount_minor > (sc.amount_minor ?? 0)) ||
    (edit.every !== undefined && CADENCE.indexOf(edit.every) < CADENCE.indexOf(sc.every))
  )
}

/** Lens economy.PaymentRequest (B40.3): payments prepared for the owner, each with its decision and the rule that made it. */
export interface PaymentRequest {
  id: string
  /** pending_approval | auto | blocked | approved | cancelled | expired */
  status: string
  summary: string
  client: string
  agent_id?: string
  totals: Record<string, number>
  items: PaymentRequestItem[]
  created_at: string
  /** When it was approved, declined or expired (B57.148); a request still waiting has none. */
  decided_at?: string
}

export interface PaymentRequestItem {
  position: number
  payee_id: string
  payee_name: string
  listing_id?: string
  currency: string
  amount_minor: number
  reference: string
  /** auto | needs_approval | blocked */
  decision: string
  reason: string
  rule?: string
  /** pending | sent | completed | failed | returned | refused | not_approved | not_paid | held */
  pay_status?: string
  pay_detail?: string
}

/** Lens economy.ApprovalStatement (B40.5): exactly what the approval signs. */
export interface ApprovalStatement {
  request_id: string
  items: { position: number; payee_id: string; currency: string; amount_minor: number; reference: string }[] | null
  totals: Record<string, number>
  expires_at: string
}

/** What the BFF answers a phone's sign-in: a session token for the Authorization header. */
/** Lens economy.SpendPayment (B53.3): one payment and the category it reads in. */
export interface SpendPayment {
  entry_id: string
  kind: string
  merchant: string
  /** "": the owner's own wallet */
  agent_id?: string
  amount_minor: number
  currency: string
  category: string
  created_at: string
}

/** B62.4 — one side of a payment's proof, as the owner was shown it or as it was sent (Lens economy.ProofShown, ProofSent). */
export interface ProofPayment {
  agent_id: string
  payee: { kind: string; id: string; name: string }
  amount_minor: number
  /** LXC for a payment of the agent's LXC, its amount then in µLXC */
  currency: string
}

/** B62.4 — the proof of one payment the rules let through (Lens B62.1 economy.PaymentProof). */
export interface PaymentProof {
  id: string
  /** approval_above | prepared | within_rules | always_allow | mandate | no_rules */
  rule: string
  rules_version: number | null
  approval_id?: string
  shown: ProofPayment & { agent_name: string }
  /** passkey | device | approver_agent; none when the rules passed it without asking */
  key_kind?: string
  key_id?: string
  signed_at?: string
  /** account | card | lxc | marketplace_bill */
  sent: ProofPayment & { rail: string; reference: string; memo?: string; task?: string }
  created_at: string
  /** the signature is by its key, over exactly what was shown */
  verified: boolean
}

/** Lens economy.Spending: the payments in [from, to), newest first, and each wallet's totals per currency. */
export interface Spending {
  from: string
  to: string
  payments: SpendPayment[] | null
  totals: { agent_id?: string; currency: string; total_minor: number; by_category: Record<string, number> | null }[] | null
}

/** Lens economy.SpendBudget (B53.4): a weekly or monthly budget and how far this period has gone. */
export interface SpendBudget {
  id: string
  /** "": the owner's own wallet; "all": every wallet together; else an agent's */
  agent_id: string
  /** "": all spending */
  category: string
  period: 'week' | 'month'
  amount_minor: number
  currency: string
  spent_minor: number
  /** below zero once it is over */
  left_minor: number
  percent: number
}

/** Lens economy.SpendSubscription: a payment that recurs, to one merchant for one amount. */
export interface SpendSubscription {
  agent_id?: string
  merchant: string
  category: string
  amount_minor: number
  currency: string
  interval: 'weekly' | 'monthly'
  next_at: string
  yearly_minor: number
}

/** Lens economy.SpendFinding (B53.5): one payment a rule found unusual. */
export interface SpendFinding {
  rule: string
  entry_id?: string
  agent_id?: string
  merchant?: string
  category?: string
  amount_minor?: number
  currency?: string
  at: string
}

/** Lens economy.CoachLine (B53.6): one sentence and the fact it words. */
export interface CoachLine {
  fact: { kind: string; merchant?: string; category?: string }
  sentence: string
  help?: { name: string; url: string; for: string }[]
}

/** Lens economy.SpendNoticeSettings (B53.7). */
export interface NoticeSettings {
  timezone: string
  quiet_from: string
  quiet_until: string
  off: string[] | null
}

/** Lens economy.SpendNotice (B53.7): a payment's and an unusual payment's `data` name its `entry_id`. */
export interface SpendNotice {
  id: string
  kind: string
  title: string
  body: string
  data?: { entry_id?: string; agent_id?: string; rule?: string } | null
  status: 'waiting' | 'sent' | 'dropped'
  held?: string
  created_at: string
}

/** Lens economy.CapabilityStatus (B22.1): one money capability the workspace has, and (B56.7) whether it moves real money
 * for this workspace: label is "live" or "sandbox", on each capability that moves money. */
export interface WalletCapability {
  capability: string
  name: string
  class: 'GREEN' | 'AMBER' | 'RED'
  real_money: boolean
  label?: string
}

export interface MobileSession {
  token: string
  expires_at: string
}

/** B61.27 — what the BFF's door answers once the code is right (suite B61.25): a check that names Lens's one-use ticket,
 * and whether a person holds the number. Nothing says so before the code is right. */
export interface PhoneCheck {
  check: string
  has_person: boolean
  expires_at: string
}

/** B61.27 — a session the door opened: the phone's token, and whether sign-up still has to choose its account. */
export interface DoorSession extends MobileSession {
  signed_in?: boolean
  signup_unfinished?: boolean
  account_id?: string
}

/** B61.27 — the person's sign-in key as Lens keeps it (talyvor-lens phonesignin.PersonKey). */
export interface PersonKey {
  id: string
  kind: 'passkey' | 'device'
  name: string
  created_at: string
}

/** B61.27 — the phone's device key made over a register challenge, every byte string base64url. */
export interface DeviceRegistration {
  platform: string
  public_key: string
  challenge: string
  signature: string
  attestation: string
}

/** B61.27 — what GET /auth/me says beside the workspace: whether a sign-up has still to choose its account. */
export interface AuthMe {
  workspace_id: string
  authenticated?: boolean
  signup_unfinished?: boolean
  /** B52.47 — who is signed in; `email` is "" for a person signed in without one (the phone's door) */
  user?: { sub: string; email: string } | null
}

/** B59.9 — what sign-up asks (suite B59.8): the BFF sends them to Lens when it makes the workspace, and refuses a set
 * that lacks one. Signing in sends none. */
export interface SignupAnswers {
  account_type: 'personal' | 'business'
  money_kind: 'fiat' | 'stablecoin' | 'hybrid'
  /** the person's name or the company's: the workspace's name */
  name: string
}

/** B61.10 — one of the signed-in person's accounts, as the BFF's GET /api/accounts lists it (suite B61.8, over Lens
 * B61.7): the first one opened first, the session's marked. A test session's one account says no type, kind or name. */
export interface PersonAccount {
  id: string
  name: string
  type: WorkspaceAccount['account_type'] | ''
  kind: WorkspaceAccount['money_kind'] | ''
  opened_at: string
  current: boolean
  /** B28.463 — set on an account a role was given in (suite B28.70): the role this person holds there; absent on their own. */
  role?: GivenRole['role']
}

/** B61.10 — sign-up's answers for another account (the BFF's parseSignupAccount). */
export interface OpenAccountAnswers {
  type: WorkspaceAccount['account_type']
  kind: WorkspaceAccount['money_kind']
  name: string
  country: string
  registration_number?: string
}

/** B61.10 — the session moved to another account: the phone sends the new token from then on, the old one is ended. */
export interface AccountMove extends MobileSession {
  account_id: string
}

// B48.20 — an agent's wallets on the phone, through the BFF's relays the web's wallet panel uses (talyvor-suite B48.18,
// B48.36, B48.47 and B48.48: lens.go's /api/agents/{id}/wallets, crypto-sends, wallet-moves, wallet/activity,
// crypto-requests and spend-permission).

/** Lens economy.AgentWallet: what one of the agent's wallets holds, and the details for paying into it. */
export interface AgentMoneyWallet {
  account_id: string
  agent_id: string
  asset: string
  partner: string
  balance_minor: number
  receive: { asset: string; holder?: string; iban?: string; bic?: string; network?: string; address?: string }
  /** TEST while the sandbox serves it: its details are made up and there is nothing to pay into */
  mode: 'TEST' | 'LIVE'
  notice?: string
  /** quoted with receive when they are the owner's details, not the wallet's own */
  payment_reference?: string
}

/** Lens economy.AgentWallets: the agent's kind and its wallets, the fiat one first. */
export interface AgentWallets {
  agent_id: string
  wallet_kind: 'fiat' | 'crypto' | 'both'
  fiat_currency?: string
  wallets: AgentMoneyWallet[] | null
}

/** A send from the agent's crypto wallet: to a 0x address (or a person's @name, email or phone), in USDC's minor units. */
export interface CryptoSendRequest {
  to: string
  network: string
  token: 'USDC'
  amount_minor: number
}

/** Lens economy.CryptoSendQuote: a send before it is made. */
export interface CryptoSendQuote {
  network: string
  token: string
  amount_minor: number
  /** the address it goes to: what a name.eth or a saved name resolved to */
  to: string
  to_kind: 'agent' | 'person' | 'address'
  to_label?: string
  /** B48.49: the ENS name `to` was resolved from, on the network's own registry */
  ens_name?: string
  /** B48.49: the name the owner saved `to` under */
  saved_name?: string
  /** the workspace never paid it: a send the agent asks for waits for the owner */
  new_address: boolean
  /** the most the network fee can be, in wei of the network's coin */
  max_fee_wei: string
  fee_paid_by: 'workspace_gas_budget' | 'agent_account'
  arrival_seconds?: number
}

/** B48.49 — what the owner's own send, or their yes to a send, is signed over: no credentials while only a phone's key
 * signs for the workspace; the send's challenge comes with its quote, naming the address it resolved to. */
export interface CryptoSendChallenge {
  challenge: string
  allow_credentials: string[] | null
  quote?: CryptoSendQuote
}

/** Lens economy.CryptoAddress (B48.49): an address the workspace's owner saved under a name a send may take as `to`. */
export interface CryptoAddress {
  id: string
  name: string
  address: string
  saved_by: string
  created_at: string
  updated_at: string
}

/** Lens economy.CryptoSend: one send and how it ended. */
export interface CryptoSend extends CryptoSendQuote {
  id: string
  agent_id: string
  direction: 'out' | 'in'
  status: 'awaiting_owner' | 'sending' | 'sent' | 'landed' | 'failed' | 'refused'
  reason?: string
  tx_hash?: string
  explorer_url?: string
  created_at: string
}

/** How money comes into the agent's crypto wallet, or (cash_out) leaves it for the owner's own bank account. */
export type WalletMoveRoute = 'wallet' | 'card' | 'bank_transfer' | 'convert' | 'cash_out'

export interface WalletMoveRequest {
  route: WalletMoveRoute
  amount_minor: number
  currency: string
  from_agent_id?: string
  payee_id?: string
  to_currency?: string
}

/** Lens economy.WalletMove: one top-up or cash-out, quoted, then confirmed once. */
export interface WalletMove {
  id: string
  agent_id: string
  route: WalletMoveRoute
  sell_minor: number
  sell_currency: string
  fee_minor: number
  buy_minor: number
  buy_currency: string
  rate: string
  status: 'quoted' | 'posted' | 'failed' | 'held' | 'returned'
  detail?: string
  expires_at?: string
  created_at?: string
}

/** Lens economy.WalletLine: one posting on one of the agent's wallets. */
export interface WalletLine {
  entry_id: string
  line: number
  at: string
  /** chain:<network> for a wallet on a chain */
  account_name: string
  currency: string
  kind: string
  amount_minor: number
  counterparty?: string
  /** on a chain, <transaction>:<log> */
  ref?: string
  memo?: string
}

/** Lens economy.CryptoRequest: a request to be paid into the agent's crypto wallet, and where it stands. */
export interface CryptoPayRequest {
  id: string
  token: string
  network: string
  amount_minor: number
  memo: string
  expires_at: string
  status: 'open' | 'partial' | 'paid' | 'overpaid' | 'expired'
  /** the page the payer opens */
  link: string
  /** EIP-681: what the QR code encodes */
  uri: string
}

/** Lens smartaccount.TokenLimit: what the agent may pay in one token, in its base units (USDC: six decimals). */
export interface TokenLimit {
  token: string
  allowance: number
  period: 'day' | 'week' | 'month'
  per_payment: number
}

/** Lens smartaccount.Permission: no tokens allows nothing, which is how an agent is frozen. */
export interface SpendPermissionTerms {
  tokens: TokenLimit[] | null
  allowed: string[] | null
  blocked: string[] | null
  expires: string
}

/** Lens economy.SpendPermission: the permission in force, signed, and whether the agent is frozen. */
export interface SpendPermission {
  number: number
  permission: SpendPermissionTerms
  signed_at: string
  frozen_at?: string
}

/** Lens economy.SmartAccountOwner: the person's is the passkey or the phone's key that signs. */
export interface SmartAccountOwner {
  role: 'person' | 'agent' | 'recovery'
  credential_id?: string
  device_id?: string
}

/** B68.74 — a chat Lens tells of approvals, receipts or both, one way (talyvor-lens internal/approvalchat.Hook, through
 * the BFF's /api/approval-chat, suite B68.66). Its webhook's address goes in once and never comes back: Lens answers
 * with the kind and the host. */
export type ChatKind = 'slack' | 'teams' | 'discord'

export interface ChatHook {
  kind: ChatKind
  host: string
  approvals: boolean
  receipts: boolean
  updated_at: string
}

export interface ApprovalChat {
  /** the workspace's plan has Slack, Teams and Discord approvals */
  on: boolean
  hook: ChatHook | null
}

/** B68.74 — an assistant signed in to Talyvor through the connector (the BFF's /api/connect/assistants, suite B40.8). */
export interface ConnectedAssistant {
  id: string
  name: string
}

export class BffError extends Error {
  constructor(
    readonly status: number,
    readonly path: string,
    readonly sentence: string,
    /** the code an upstream gave with its refusal, as Track's MEMBER_EXISTS */
    readonly code = '',
    /** B59.20 — the field a refusal names, as Lens's may_instant_transfer: the screen picks its words from it */
    readonly field = '',
    /** B61.27 — when a passcode may be tried again after too many wrong ones (Lens's retry_at, RFC 3339) */
    readonly retryAt = '',
  ) {
    super(`${status} ${path}${sentence ? `: ${sentence}` : ''}`)
  }
}

/** B59.29 — closing the account was refused: what each currency still holds, in minor units (Lens B59.27). */
export class BalancesHeldError extends BffError {
  constructor(
    path: string,
    sentence: string,
    readonly balances: Record<string, number>,
  ) {
    super(409, path, sentence)
  }
}

/** B59.29 — help and complaints, closing the account and the workspace's data: each a request a person at Talyvor
 * answers (Lens B59.27, through the BFF's workspace_requests.go, suite B59.28). */
export type RequestKind = 'support' | 'complaint' | 'account_closure' | 'data_export' | 'data_deletion'

export interface AccountRequest {
  id: number
  kind: RequestKind
  state: 'received' | 'in_progress' | 'done'
  /** a complaint's, e.g. C-ABCD-EFGH; "" for every other kind */
  reference: string
  message: string
  /** what Talyvor wrote back; "" until then */
  answer: string
  filed_at: string
  updated_at: string
}

/** An amount in a chat row: minor units of its currency, or µLXC when the currency is LXC (Lens economy.ThreadMoney). */
export interface ChatMoney {
  minor: number
  currency: string
}

/** B68.15 — one row of the chat list (Lens economy.ChatRow, B68.5, through the BFF's /api/chats, B68.6). Lens words the
 * preview as CHAT-DESIGN.md section 2's table says it and orders the rows: requests waiting first, then the newest,
 * Talyvor Help last. */
export interface ChatRow {
  kind: 'agent' | 'room' | 'help'
  id: string
  name: string
  colour?: string
  face?: string
  picture?: string
  /** an agent's */
  state?: 'active' | 'paused' | 'new'
  /** what the second line is about; 'plan' and 'booked' are the phone's own, "Plan ready: [title]" (B69.30) and "Booked:
   *  [title]" or "Booked in part: [title]" (B69.34) from Lens's plans */
  line: 'request' | 'receipt' | 'decision' | 'paused' | 'new' | 'message' | 'room' | 'help' | 'plan' | 'booked'
  preview: string
  /** on a message line: whose it is */
  author?: 'owner' | 'agent'
  amount?: ChatMoney
  at: string | null
  /** requests waiting for a yes */
  waiting: number
  /** the agent's messages after the caller's read marker */
  unread: number
  tasks?: { total: number; taken: number }
  held?: ChatMoney
}

/** B68.19 — a member of a Room (Lens rooms.Member): workspace_name is its workspace's name. */
export interface RoomMember {
  workspace_id: string
  workspace_name: string
  role: 'owner' | 'editor' | 'member' | 'viewer' | string
  /** B68.44 — the owner lets this member spend the room's wallet */
  may_spend?: boolean
  joined_at: string
}

/** B68.19 — a Room as its members read it (Lens rooms.Detail, through the BFF's GET /api/rooms/{id}); `me` is null when
 * this workspace is not a member. Only what the phone's read-only Room screen shows. */
export interface RoomDetail {
  id: string
  title: string
  description: string
  visibility: 'public' | 'private'
  member_count: number
  members: RoomMember[] | null
  me: RoomMember | null
  /** B68.44 — open, closed or locked (Lens rooms.Room) */
  status?: string
  /** B68.44 — the room's current terms: who spends its wallet (owner_only or members_with_spend) */
  terms?: { spend_policy: string }
  /** B68.44 — the room's encrypted group, base64url (Lens B68.40), shown to its members; absent while it has none */
  chat_group_id?: string
}

/** B68.44 — a Room as listed (Lens rooms.Room, through the BFF's GET /api/rooms). */
export interface RoomListed {
  id: string
  title: string
  visibility: 'public' | 'private' | string
  status: string
}

/** B68.44 — a group's pot on its Room's wallet (Lens B68.41 rooms.Pot, through the BFF's GET /api/rooms/{id}/pot, B68.45):
 * its currency, its goal, and the split agreed up front in the one line shown under it and on every add. */
export interface RoomPot {
  room_id: string
  currency: string
  goal_minor: number
  split: 'equal' | 'set' | string
  /** set shares by member workspace, in basis points summing to 10,000 */
  shares?: Record<string, number>
  split_line: string
  /** the caller owns the pot */
  owner: boolean
  closed_at?: string
  created_at: string
}

/** B68.44 — what a pot holds (Lens economy.PotHeld). */
export interface RoomPotHeld {
  test_minor: number
  live_minor: number
}

/** B68.44 — one move of a pot as the group reads it (Lens economy.PotShare): an add, or a return to its payer. Never
 * anyone's balance. */
export interface RoomPotShare {
  kind: 'add' | 'return' | string
  payer: string
  mine: boolean
  amount_minor: number
  currency: string
  entry_id: string
  returned?: boolean
  created_at: string
}

/** B68.44 — GET /api/rooms/{id}/pot. */
export interface RoomPotView {
  pot: RoomPot
  held: RoomPotHeld
  shares: RoomPotShare[] | null
  remainder?: RoomPotHeld
}

/** B68.44 — an add to a pot: pay-a-person's request without its `to` (Lens names the pot's owner). */
export type RoomPotAdd = Omit<PersonPaymentRequest, 'to'>

/** B68.44 — a payment from a pot to a person (Lens POST /v1/rooms/{id}/pot/pay): the wallet's own payment, under its rules. */
export interface RoomPotPay {
  to: string
  amount_minor: number
  currency: string
  note: string
  idempotency_key: string
}

/** B68.46 — a gift drop as its sender asks for it (Lens B68.42 economy.GiftDropDraft): a total in equal shares, open until
 * expires_at (at most 24 hours), paid from account_id when a share is claimed. The challenge and the drop carry it the same. */
export interface GiftDropDraft {
  total_minor: number
  currency: string
  shares: number
  expires_at: string
  account_id: string
  note: string
  idempotency_key: string
}

/** B68.46 — a gift drop as one of its chat's people reads it (Lens economy.GiftDrop): what the card in the thread draws. */
export interface GiftDrop {
  id: string
  /** the chat's group id, base64url */
  group_id: string
  /** the sender's shown name */
  from: string
  total_minor: number
  currency: string
  shares: number
  share_minor: number
  shares_left: number
  funding: string
  note?: string
  expires_at: string
  expired: boolean
  /** the reader dropped it */
  mine: boolean
  /** the reader claimed their share */
  claimed: boolean
  /** the reader may claim a share now */
  may_claim: boolean
  created_at: string
}

/** B68.46 — one claimed share (Lens economy.GiftClaim). */
export interface GiftClaim {
  share: number
  amount_minor: number
  currency: string
  funding: string
  entry_id: string
  created_at: string
}

/** B68.19 — a task on a Room's board (Lens rooms.Task, B41.52): sized from the rate card, taken by a member or not yet. */
export interface RoomTask {
  id: string
  title: string
  size: string
  points: number
  claimant_workspace_id?: string
  claimant_workspace_name?: string
  created_at: string
}

/** B68.19 — a payout the workspace made or was paid (Lens B46.11, GET /api/money/earnings-payouts); a Room's carries the
 * source "room:{roomID}:{key}". */
export interface EarningsPayout {
  id: string
  source: string
  recipient_workspace_id: string
  amount_minor: number
  currency: string
  status: 'held' | 'pending' | 'completed' | 'failed' | 'returned'
  detail?: string
  created_at: string
}

/** B68.16 — who decided a request in an agent's thread: the owner, a person by their role, or an approver agent. */
export interface ThreadBy {
  kind: 'owner' | 'role' | 'agent' | ''
  user_id?: string
  role?: string
  agent_id?: string
}

/** B68.16 — a message in an agent's thread (Lens economy.ThreadMessage, B68.2): the owner's or the agent's, plain text. */
export interface ThreadMessage {
  id: string
  author: 'owner' | 'agent'
  author_id: string
  body: string
  created_at: string
  /** on an owner's message: why the agent wrote no reply to it (B68.3) */
  stopped?: string
  /** B69.30 — the photos, PDFs and links sent with it (Lens B69.5) */
  attachments?: ThreadAttachment[] | null
}

/** B69.30 — a photo or PDF Lens kept without its metadata, or a link kept as text, never fetched (Lens
 * economy.ThreadAttachment, B69.5). */
export interface ThreadAttachment {
  id: string
  kind: 'photo' | 'pdf' | 'link'
  /** the type Lens read from its bytes */
  type: string
  bytes: number
  url?: string
}

/** B69.30 — an amount as a service quoted it, in minor units (Lens partners.Money). */
export interface ServiceMoney {
  amount_minor: number
  currency: string
}

/** B69.30 — an option of a plan, copied from Lens's record of the agent's search (Lens economy.PlanItem, B69.3). */
export interface PlanItem {
  id: string
  service: string
  ref: string
  kind: string
  /** YYYY-MM-DD, the day it starts */
  day?: string
  title: string
  where: string
  from?: string | null
  to?: string | null
  /** the full price, taxes and fees in; null when the service gave none ("Pay there") */
  price: ServiceMoney | null
  /** free to cancel until then; absent when it can't be cancelled for a refund */
  cancellable_until?: string | null
  /** the service holds this price until then */
  holds_until?: string | null
  picture_url?: string
  /** the service's own name */
  source: string
  test: boolean
  /** booked: its service booked it (Lens B69.8); it no longer changes. */
  state: 'option' | 'shortlisted' | 'chosen' | 'booked'
  added_at: string
}

/** B69.30 — a plan's chosen items in one currency, and what each person would pay (Lens economy.PlanTotal). */
export interface PlanTotal {
  currency: string
  total_minor: number
  each_person_minor: number
  items: number
}

/** B69.30 — a plan the agent made (Lens economy.Plan, B69.3). */
export interface Plan {
  id: string
  agent_id: string
  title: string
  people: number
  status: 'draft' | 'shared' | 'booked' | 'cancelled'
  created_at: string
  updated_at: string
  days: string[] | null
  items: PlanItem[] | null
  totals: PlanTotal[] | null
}

/** B69.30 — an option the agent added to a plan (Lens economy.ThreadPlanOption). */
export interface ThreadPlanOption {
  plan_id: string
  plan_title: string
  item: PlanItem
}

/** B69.30 — two items of a plan side by side; cheaper is "a", "b" or "" (Lens economy.PlanComparison). */
export interface PlanComparison {
  plan_id: string
  a: PlanItem
  b: PlanItem
  cheaper: 'a' | 'b' | ''
  difference_minor: number | null
}

/** B69.30 — what the page outside Talyvor shows: prices and totals, and the sharer's name (Lens B69.4). */
export interface PlanShareShows {
  prices: boolean
  who: boolean
}

/** B69.30 — a plan's live link; the token is the whole link (Lens economy.PlanShare, B69.4). */
export interface PlanShare {
  id: string
  plan_id: string
  token: string
  shows: PlanShareShows
  created_at: string
  updated_at: string
}

/** B69.38 — a shared plan as its link's page shows it (the BFF's GET /api/public/plans/{token}, Lens economy.PublicPlan,
 * B69.4): only what the owner chose for the page. Prices and totals are there only when Prices is on, shared_by only when
 * Who is going is on. Never a booking code, a ticket, a payment or a traveller. */
export interface PublicPlan {
  title: string
  days: string[] | null
  items: { day?: string; kind: string; title: string; picture_url?: string; chosen: boolean; price?: { amount_minor: number; currency: string } | null }[] | null
  totals?: { currency: string; total_minor: number; each_person_minor: number }[] | null
  shared_by?: string
  shared_at: string
  updated_at: string
}

/** B69.35 — one ticket of a booked item, whose it is and its file (Lens economy.BookingTicket, B69.8). */
export interface BookingTicket {
  id: string
  /** the first name of the traveller the ticket is in */
  holder: string
  file_name: string
  content_type: string
  size: number
  created_at: string
}

/** B69.35 — a booked item of a plan with its booking code and its tickets, the owner's only (Lens economy.PlanBooking). */
export interface PlanBooking {
  id: string
  item_id: string
  service: string
  service_name: string
  kind: string
  title: string
  price: ServiceMoney | null
  booking_code: string
  tickets: BookingTicket[] | null
  test: boolean
  booked_at: string
}

/** B69.35 — a traveller as the owner reads them, masked (Lens economy.Traveller, B69.7). */
export interface Traveller {
  id: string
  first_name: string
  /** "Passport on file, ends 42", or absent when none is kept */
  passport?: string
  /** each detail kept, as "On file" */
  fields: Record<string, string> | null
  created_at: string
}

/** B69.35 — a traveller's details (Lens partners.TravellerDetails): typed once and kept sealed by Lens, or shown once
 * after Face ID (Lens B69.48). Never kept on the phone. */
export interface TravellerDetails {
  given_names: string
  surname: string
  date_of_birth?: string
  nationality?: string
  passport_number?: string
  passport_expiry?: string
  loyalty?: { programme: string; number: string }[] | null
}

/** B69.35 — which service received whose details, for which plan, and when (Lens economy.TravellerSend). */
export interface TravellerSend {
  traveller_id: string
  traveller: string
  service_id: string
  service: string
  plan_id: string
  plan: string
  sent_at: string
}

/** B69.31 — one service on Lens's list (Lens economy.ServiceProvider, B69.1), and whether this workspace asked to be told
 * when it opens. */
export interface ServiceProvider {
  id: string
  name: string
  kind: 'stays' | 'flights' | 'events' | 'tables' | 'other' | string
  door: 'talyvor' | 'own_account' | 'business' | string
  /** what it offers, of search, book, change and cancel */
  abilities: string[]
  mode: 'test' | 'live' | string
  /** live, or not_yet: no door for agents yet */
  status: 'live' | 'not_yet' | string
  tell_me_when: boolean
}

/** B69.31 — the abilities an agent is given at a service, and the most for one booking (Lens economy.ServiceGrant). */
export interface ServiceGrant {
  abilities: string[]
  limit_minor: number
  currency: string
}

/** B69.31 — a connection in force (Lens economy.AgentService). */
export interface AgentService extends ServiceGrant {
  service: ServiceProvider
  connected_at: string
}

/** B69.31 — a service the agent showed its owner to connect, drawn from Lens's list (Lens economy.ServiceSuggestion). */
export interface ServiceSuggestion {
  id: string
  service: ServiceProvider
  /** in force when it is read; null: not connected */
  connection: AgentService | null
  created_at: string
}

/** B69.31 — whether giving the agent exactly a grant widens what it holds there, and the challenge that is signed over. */
export interface ServiceChallenge {
  widens: boolean
  challenge: string
  allow_credentials: string[] | null
}

/** B68.16 — an approval the agent asked for, as a request while it waits and as a decision once decided or run out. */
export interface ThreadRequest {
  approval_id: string
  kind?: string
  amount: ChatMoney
  payee?: { kind: string; id: string; name: string }
  model?: string
  rule: string
  asks_above: ChatMoney | null
  left_this_month_after: ChatMoney | null
  expires_at: string | null
  /** approved, declined or expired on a decision */
  outcome?: 'approved' | 'declined' | 'expired'
  decided_at?: string | null
  by?: ThreadBy | null
}

/** B68.16 — a payment the agent made: inside its rules (`approved` false), or one a person or an approver agent approved. */
export interface ThreadReceipt {
  id: string
  amount: ChatMoney
  payee: { kind: string; id: string; name: string }
  rail: 'account' | 'card' | 'lxc' | 'marketplace_bill' | string
  approved: boolean
  approval_id?: string
  by?: ThreadBy | null
}

/** B69.46 — one question an agent asked its owner (Lens economy.ThreadQuestion, B69.44); `chosen` is the answer's index,
 * null until the owner answers. */
export interface ThreadQuestion {
  id: string
  label: string
  answers: string[]
  chosen: number | null
  answered_at?: string
  /** the owner's message that handed the answer to the agent */
  message_id?: string
}

/** B69.46 — the questions an agent asked its owner at once, up to three (Lens economy.ThreadQuestions, B69.44). */
export interface ThreadQuestions {
  id: string
  agent_id: string
  questions: ThreadQuestion[]
  created_at: string
}

/** B68.16 — one item of an agent's thread (Lens economy.ThreadItem, B68.4): a message, a request, a decision or a receipt,
 * read from Lens's own records. */
export interface ThreadItem {
  /** B69.30: a plan and an option (Lens B69.3), drawn from Lens's records; B69.31: a service (B69.1) */
  kind: 'message' | 'request' | 'decision' | 'receipt' | 'plan' | 'option' | 'service' | 'questions'
  at: string
  /** on an agent's message that is the task of the card after it */
  about?: string
  message?: ThreadMessage
  request?: ThreadRequest
  receipt?: ThreadReceipt
  /** B69.30 — the plan as it is now */
  plan?: Plan
  option?: ThreadPlanOption
  /** B69.31 — a service the agent showed its owner to connect, with its connection as it is now */
  service?: ServiceSuggestion
  /** B69.46 — the agent's questions to its owner, with the answers chosen so far (B69.44) */
  questions?: ThreadQuestions
}

/** B68.16 — one page of an agent's thread, oldest first; next_cursor reads the page before it. */
export interface ThreadTimeline {
  agent_id: string
  items: ThreadItem[] | null
  next_cursor?: string
  read_at: string | null
}

/** B68.28 — the challenge adding a chat device is signed over (Lens B68.21): a person's first device is approved with the
 * workspace's passkey or phone key; every later one by one of their own live devices (B68.29). */
export interface ChatDeviceChallenge {
  challenge: string
  first: boolean
  credential_ids: string[]
  approving_devices: string[]
}

/** B68.28 — one of the person's chat devices as Lens keeps it: its public halves only, base64url. */
export interface ChatDevice {
  id: string
  name: string
  ciphersuite: number
  signature_key: string
  credential: string
  added_at: string
  approved_with: string
  revoked_at?: string
  key_packages_held: number
  has_last_resort: boolean
}

/** B68.28 — a new chat device, its MLS keys base64url: the person's first approved by the phone's key over the
 * challenge, every later one by one of their live chat devices (B68.29), its MLS key over Lens's approval message. */
export interface ChatDeviceRegistration {
  name: string
  ciphersuite: number
  signature_key: string
  credential: string
  challenge: string
  assertion?: DeviceAssertion
  approval?: { device_id: string; signature: string }
}

/** B68.59 — a computer asking to be linked to the person's chats (Lens B68.55's ChatWebPairing): its key, which its code
 * also holds, and the device, address and time Lens saw it ask from. */
export interface ChatWebPairing {
  pairing_id: string
  signature_key: string
  device: string
  where: string
  asked_at: string
  expires_at: string
  status: 'waiting' | 'linked' | 'expired'
  device_id?: string
}

/** B68.59 — a site asking to sign the person in (Lens B68.58's SignInAsk): the site, where the browser goes back to, the
 * device that asked, and exactly what the site gets. */
export interface SignInAsk {
  request_id: string
  client_id: string
  site: string
  host: string
  redirect_uri?: string
  logo_url: string
  device: string
  where: string
  asked_at: string
  expires_at: string
  status: 'waiting' | 'approved' | 'refused' | 'expired'
  gets: { name: string; checked_adult: boolean }
}

/** B68.61 — one thing a scanned agent asks for (Lens B68.60's economy.AgentAsk): its own account, its own card, to pay
 * up to an amount on its own (`pay`, with its currency and amount) or to read the chats it is added to. */
export interface AgentAsk {
  kind: 'account' | 'card' | 'pay' | 'read_chats'
  currency?: string
  up_to_minor?: number
}

/** B68.61 — a scanned agent's code as Lens reads it (economy.AgentConnectView): what to show before the owner signs, and
 * the challenge their signature answers. Nothing is created by reading it. */
export interface AgentConnectView {
  request: string
  name: string
  label: string
  built_by: string
  runs_on: string
  asks: AgentAsk[]
  never_gets: string[]
  /** What the agent's builder learns of the owner when it takes the agent's key: `account_name`. */
  builder_sees: string[]
  expires_at: string
  challenge: string
  allow_credentials: string[]
}

/** B68.61 — the agent a signed code connected (economy.AgentConnected), with the rules it was given. */
export interface AgentConnected {
  request: string
  agent: Agent
  label: string
  built_by: string
  runs_on: string
  asks: AgentAsk[]
  rules: AgentRules
  card_detail?: string
}

/** B68.28 — someone's live chat devices (Lens economy.ChatDirectoryEntry); a claim hands one key package per device. */
export interface ChatPeople {
  user_id: string
  version: number
  devices: { device_id: string; ciphersuite: number; signature_key: string; credential: string; key_package?: string; last_resort?: boolean }[]
}

/** B68.30 — all anyone sees of another person on Talyvor (Lens B68.23): the name they chose, their handle, and whether
 * their identity check stands. id (cp_…) names them to the contact, block and key directory routes. */
export interface ChatPerson {
  id: string
  name: string
  handle: string
  identity_checked: boolean
}

/** B68.32 — the person's own handle, name and identity check (Lens B68.23), and when the handle may next change. */
export interface ChatProfile extends ChatPerson {
  handle_changeable_at: string
}

/** B68.30 — the person's contacts, the asks waiting for their answer, those they made, and whom they blocked. */
export interface ChatContacts {
  contacts: ChatPerson[] | null
  asked_me: ChatPerson[] | null
  asked: ChatPerson[] | null
  blocked: ChatPerson[] | null
}

/** B68.51 — a call in one of the person's chats (Lens B68.49): its id, when it started and ended, whether anyone
 * answered. Lens keeps nothing more: not who called, not the chat's name. */
export interface ChatCall {
  call_id: string
  started_at: string
  ended_at: string | null
  answered: boolean
}

/** B68.51 — a call joined: the media server and the device's token for the call's one room, good for 60 seconds. */
export interface ChatCallJoin {
  call: ChatCall
  url: string
  token: string
  expires_at: string
}

/** B68.43 — an AI agent in a group (Lens B68.39): which agent, the label it always wears, and whose it is. */
export interface ChatGroupAgent {
  id: string
  name: string
  label: string
  /** the owner's chat profile's id */
  owner: string | null
  owner_name: string
  /** B68.104 — who may ask it here (Lens B68.102): pending until an admin of the group approves it */
  who_may_ask?: ChatWhoMayAsk
}

/** B68.104 — who may ask an agent in a group (Lens B68.102): nobody but its owner until an admin approves it (pending),
 * then everyone in the group or only its owner. */
export type ChatWhoMayAsk = 'pending' | 'everyone' | 'owner'

/** B68.43 — one of a group's people (Lens B68.37): a person by their chat profile's id, or an agent. */
export interface ChatGroupPerson {
  person: string | null
  /** their chat name and handle (Lens B68.85) */
  name?: string
  handle?: string
  agent?: ChatGroupAgent
  role: 'admin' | 'member'
  you?: boolean
  since: string
}

/** B68.43 — a group as a member device reads it: its name and picture sealed by the members' phones, and its people. */
export interface ChatGroupInfo {
  epoch: number
  name: string | null
  picture: string | null
  people: ChatGroupPerson[] | null
}

/** B68.43 — one membership event of a group (Lens B68.37), drawn as a centred line. */
export interface ChatGroupEvent {
  id: number
  seq: number
  kind: 'added' | 'removed' | 'left' | 'made_admin' | 'made_member' | 'agent_ask_everyone' | 'agent_ask_owner' | 'agent_ask_pending'
  by: string | null
  person: string | null
  agent?: ChatGroupAgent
  at: string
}

/** B68.43 — one live member device of a group, with the keys a phone trusts it by (Lens B68.85). */
export interface ChatGroupDevice {
  device_id: string
  person: string | null
  agent?: ChatGroupAgent
  credential: string
  signature_key: string
}

/** B68.43 — what the owner's device adds its agent with (Lens B68.39): its device, credential, signature key (B68.85)
 * and a key package. */
export interface ChatAgentAdd {
  device_id: string
  credential: string
  signature_key?: string
  key_package: string
  agent: ChatGroupAgent
}

/** B68.43 — a group's invite link (Lens B68.38); its token only in the answer that made it. */
export interface ChatGroupInvite {
  id: number
  token?: string
  uses: number
  used: number
  expires_at: string
  by: string | null
}

/** B68.43 — an ask to join a group by a link, as its admins see it. */
export interface ChatJoinRequest {
  id: number
  person: ChatPerson
  at: string
}

/** B68.28 — one MLS message from a group, as the delivery service (Lens B68.22) stored it, base64url. */
export interface ChatGroupMessage {
  seq: number
  epoch: number
  kind: 'handshake' | 'application'
  message: string
  sent_at: string
}

/** B61.39 — the Help chat (suite B61.38, the BFF's help_chat.go): who wrote a line is the person, Help's AI, or a person
 * on Talyvor's team, who answers in the same chat later. */
export type HelpBy = 'you' | 'ai' | 'team'

export interface HelpMessage {
  by: HelpBy
  text: string
  /** a page of the app that answers it, as the web names it (/approvals, /settings/data, …) */
  page?: string
  /** the reply offers "Send to our team" */
  team?: boolean
  /** "complaint": the reply offers the complaints form instead */
  topic?: string
  at: string
}

/** The day's questions were all asked: the BFF's sentence, and the chat with the question in it. */
export class HelpLimitError extends BffError {
  constructor(
    path: string,
    sentence: string,
    readonly messages: HelpMessage[],
  ) {
    super(429, path, sentence)
  }
}

/** B59.32 — a Business workspace's company details and the people with control, for the partner's identity check later
 * (Lens B59.30, through the BFF's workspace_business.go, suite B59.31). No identity document is asked for. */
export type ControlRole = 'director' | 'shareholder' | 'other'

/** One person with control; share_bps is their share in hundredths of a percent (2500 is 25%). */
export interface ControlPerson {
  name: string
  role: ControlRole
  share_bps: number
}

export interface CompanyDetails {
  company_name: string
  registration_number: string
  country: string
  people: ControlPerson[]
}

/** B61.21 — Lens economy.VerificationCheck (B30.4), through the BFF's /api/verification (suite B30.116): one check, as the
 * provider that made it answered. */
export interface VerificationCheck {
  level: string
  subject: string
  /** The provider that checked. */
  method: string
  /** Checked by the Test provider: it counts in Sandbox only. */
  test: boolean
  status: 'pending' | 'completed' | 'failed' | 'returned'
  evidence_ref: string
  verified_name?: string
  country?: string
  company_number?: string
  detail?: string
  /** B65.3 — where the person finishes a check still waiting for them: the identity partner's one-time page (Lens B65.1). */
  link?: string
}

/** B65.3 — the places the identity partner may send the person back to, by name (Lens B65.1's CheckReturns): "phone"
 *  is this app's own link back to Settings, Verification. */
export type CheckReturn = 'signup' | 'settings' | 'phone'

/** Lens economy.WorkspaceVerification (B30.4): the level the checks reach, the level live money is judged by, every check. */
export interface WorkspaceVerification {
  level: string
  meaning: string
  live_level: string
  live_meaning: string
  checks: VerificationCheck[] | null
}

/** What a check answers: the check, and the record after it. */
export interface VerificationAnswer {
  check: VerificationCheck
  verification: WorkspaceVerification
}

/** Lens economy.HomeAddress (B61.45): a person's home address for an identity check, sent whole or not at all. */
export interface HomeAddress {
  lines: string[]
  town: string
  postcode: string
  country: string
}

/** What each level's check is asked to confirm (Lens economy.VerificationRequest). */
export type VerificationBody =
  | { kind: 'contact'; email: string; phone: string }
  | { kind: 'identity'; name: string; country: string; date_of_birth: string; address?: HomeAddress; return_to?: CheckReturn }
  | { kind: 'company'; name: string; country: string; company_number: string; directors: string[]; people_with_significant_control: string[] }

const VERIFY_PATH: Record<VerificationBody['kind'], string> = {
  contact: '/api/verification/contact',
  identity: '/api/verification/identity',
  company: '/api/verification/company',
}

/** B59.39 — Track's memberView: a person in the workspace and their role. */
export type MemberRole = 'owner' | 'member'

export interface Member {
  id: string
  name: string
  email: string
  role: MemberRole
  avatar_url: string
}

/** B59.50 — a role the owner gave (talyvor-lens workspace.WorkspaceRole, through the BFF's GET /api/workspace/roles). */
export interface GivenRole {
  email: string
  role: 'viewer' | 'finance' | 'approver' | 'admin'
  signed_in: boolean
  granted_at: string
  /** the person who took the role up, as the second approver names them (talyvor-lens B28.464); "" or absent until then */
  user_id?: string
}

/** B28.463 — one account a role was given in, to one of the person's proved addresses (the BFF's GET /api/roles). */
export interface RoleAccount {
  id: string
  name: string
  type: WorkspaceAccount['account_type'] | ''
  kind: WorkspaceAccount['money_kind'] | ''
  role: GivenRole['role']
  email: string
  current: boolean
}

/** B28.463 — the addresses this person proved with a code, and the accounts a role was given in to one of them. */
export interface MyRoles {
  emails: string[]
  accounts: RoleAccount[]
}

/** B59.50 — a Business's second approver (talyvor-lens B28.315): above `above_minor` of `currency`, a payment needs two
 * people's approvals, one of them `user_id`'s. Empty (user_id "", above_minor 0) when none is set. */
export interface SecondApproverLine {
  user_id: string
  above_minor: number
  currency: string
}

const e = encodeURIComponent

/** B50.74 — signs Lens's chat device session challenge as deviceId with that device's own key (Lens B50.73) and answers
 * the signature, base64url. The key never leaves the signer. */
export type ChatDeviceSigner = (challenge: string, deviceId: string) => Promise<string>

/** Lens B50.73's header: every chat call naming a device carries the device's session token in it, or is refused 403. */
export const CHAT_DEVICE_TOKEN_HEADER = 'Chat-Device-Token'

/** A chat device's session is renewed this long before Lens's expires_at, so no call goes up on a token about to end. */
const CHAT_DEVICE_SESSION_RENEW_MS = 60_000

/** B61.27 — `onLocked` hears every 423: the BFF has locked the phone's session (suite B61.25), and only unlocking opens it.
 * B50.74 — `signChatSession` opens each chat device's session with Lens: without it no call carries a device token. */
export function createBffClient(
  baseUrl: string,
  token: () => string | null,
  fetchImpl: typeof fetch = fetch,
  onLocked?: () => void,
  signChatSession?: ChatDeviceSigner,
) {
  async function send(method: string, path: string, body: string | FormData | Uint8Array<ArrayBuffer> | undefined, headers: Record<string, string>): Promise<Response> {
    const t = token()
    if (t) headers.Authorization = `Bearer ${t}`
    const res = await fetchImpl(baseUrl + path, { method, headers, body })
    if (res.status === 423) onLocked?.()
    if (!res.ok) {
      let body: { error?: string; code?: string; reason?: string; retry_at?: string; field?: string; balances?: Record<string, number>; messages?: HelpMessage[] | null } = {}
      try {
        body = (await res.json()) as typeof body
      } catch {
        // a body that is not JSON carries no sentence
      }
      if (res.status === 409 && body.code === 'balances_not_empty' && body.balances) throw new BalancesHeldError(path, body.error ?? '', body.balances)
      if (res.status === 429 && path === '/api/help/ask') throw new HelpLimitError(path, body.error ?? '', body.messages ?? [])
      // The door's refusals name their reason (suite B61.25); the rest name a code.
      throw new BffError(res.status, path, body.error ?? '', body.code ?? body.reason ?? '', body.field ?? '', body.retry_at ?? '')
    }
    return res
  }

  async function call<T>(method: string, path: string, body?: object, extra: Record<string, string> = {}): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json', ...extra }
    if (body) headers['Content-Type'] = 'application/json'
    return (await (await send(method, path, body ? JSON.stringify(body) : undefined, headers)).json()) as T
  }

  // B50.74 — each chat device's session with Lens (B50.73, through the BFF's suite B50.75 routes): its token lives here
  // only, never in storage or a log, and one open serves every call that asks while it runs.
  const deviceSessions = new Map<string, { token: string; ends: number }>()
  const deviceOpening = new Map<string, Promise<string>>()

  async function deviceToken(deviceId: string): Promise<string | null> {
    if (!signChatSession) return null
    const held = deviceSessions.get(deviceId)
    if (held && held.ends - CHAT_DEVICE_SESSION_RENEW_MS > Date.now()) return held.token
    let opening = deviceOpening.get(deviceId)
    if (!opening) {
      opening = (async () => {
        const { challenge } = await call<{ challenge: string }>('POST', `/api/chat/devices/${e(deviceId)}/session/challenge`)
        const signature = await signChatSession(challenge, deviceId)
        const opened = await call<{ token: string; expires_at: string }>('POST', `/api/chat/devices/${e(deviceId)}/session`, { challenge, signature })
        deviceSessions.set(deviceId, { token: opened.token, ends: Date.parse(opened.expires_at) })
        return opened.token
      })().finally(() => deviceOpening.delete(deviceId))
      deviceOpening.set(deviceId, opening)
    }
    return opening
  }

  /** send for a call naming deviceId, with its session token; Lens's 403 naming the device's session
   * (economy.ErrChatDeviceUnproven) opens a new one and sends the call once more. */
  async function deviceSend(deviceId: string, method: string, path: string, body: string | Uint8Array<ArrayBuffer> | undefined, headers: Record<string, string>) {
    const attempt = async () => {
      const t = await deviceToken(deviceId)
      return send(method, path, body, t ? { ...headers, [CHAT_DEVICE_TOKEN_HEADER]: t } : { ...headers })
    }
    try {
      return await attempt()
    } catch (err) {
      if (!signChatSession || !(err instanceof BffError) || err.status !== 403 || !err.sentence.includes("device's session")) throw err
      deviceSessions.delete(deviceId)
      return attempt()
    }
  }

  async function deviceCall<T>(deviceId: string, method: string, path: string, body?: object): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (body) headers['Content-Type'] = 'application/json'
    return (await (await deviceSend(deviceId, method, path, body ? JSON.stringify(body) : undefined, headers)).json()) as T
  }

  let usdPerLXC: number | null = null

  return {
    /** USD per LXC, read once from the top-up options; null while Lens does not supply it or the read fails. */
    peg: async () => {
      if (usdPerLXC === null) usdPerLXC = (await call<{ usd_per_lxc?: number }>('GET', '/api/lxc/topup-options').catch(() => null))?.usd_per_lxc ?? null
      return usdPerLXC
    },
    /** B61.27 — the door (suite B61.25): a code texted to the number; in Sandbox the code itself, for the screen. */
    phoneStart: (phone: string) => call<{ expires_at: string; sandbox: boolean; sandbox_code?: string }>('POST', '/auth/phone/start', { phone }),
    /** The code: a check, and whether a person holds the number. */
    phoneFinish: (phone: string, code: string) => call<PhoneCheck>('POST', '/auth/phone/finish', { phone, code }),
    /** A known number and its passcode: a session. */
    phoneSignIn: (check: string, passcode: string) => call<DoorSession>('POST', '/auth/phone/signin', { check, passcode }),
    /** A new number and its new passcode: a sign-up session, which may only choose its account. */
    phoneJoin: (check: string, passcode: string) => call<DoorSession>('POST', '/auth/phone/join', { check, passcode }),
    /** B61.161 — sign-up's email, on the sign-up session (suite B61.160): a code mailed to it, or in Sandbox the code
     * itself, for the screen. */
    signupEmailCode: (email: string) => call<{ sent: boolean; email: string; sandbox: boolean; sandbox_code?: string }>('POST', '/auth/signup/email/code', { email }),
    /** The email's code: a right one makes it the person's email at Lens. */
    signupEmailCheck: (email: string, code: string) => call<{ email: string }>('POST', '/auth/signup/email/check', { email, code }),
    /** The sign-up session's account, with sign-up's answers; the session it answers replaces the sign-up's. */
    signupAccount: (answers: OpenAccountAnswers) =>
      call<DoorSession & { created: boolean }>('POST', '/auth/signup/account', {
        account_type: answers.type,
        money_kind: answers.kind,
        name: answers.name,
        country: answers.country,
        ...(answers.registration_number ? { registration_number: answers.registration_number } : {}),
      }),
    /** The challenge a new sign-in key is made over; `device` makes it the account's approval key's challenge too. */
    keyRegisterChallenge: () => call<{ challenge: string }>('POST', '/auth/passkey/register/challenge', { kind: 'device' }),
    /** Keeps this phone's key as the person's sign-in key; the passcode is the proof Lens asks for once one is set. */
    registerSignInKey: (name: string, device: DeviceRegistration, passcode: string) =>
      call<PersonKey>('POST', '/auth/passkey/register', { name, device, passcode }),
    /** The phone app closed (the lock shuts now) or went away (it shuts after 2 minutes). */
    lock: async (state: 'closed' | 'away') => void (await send('POST', '/auth/lock', JSON.stringify({ state }), { 'Content-Type': 'application/json' })),
    /** A challenge for the phone's sign-in key, to unlock with Face ID. */
    unlockChallenge: () => call<{ challenge: string }>('POST', '/auth/unlock/challenge', {}),
    /** Opens the lock with the passcode, checked by Lens, or the sign-in key's signature over unlockChallenge's. */
    unlock: async (proof: { passcode: string } | DeviceAssertion) =>
      void (await send('POST', '/auth/unlock', JSON.stringify(proof), { 'Content-Type': 'application/json' })),
    /** B61.109 — Settings, Security's "Change passcode" (suite B61.105): the old one, checked by Lens, and the new. */
    passcodeChange: (oldPasscode: string, passcode: string) =>
      call<{ changed: boolean }>('POST', '/auth/passcode/change', { old_passcode: oldPasscode, passcode }),
    /** B61.109 — a forgotten passcode set again (suite B61.108): the number's check and the sign-in key's answer to
     * unlockChallenge's. A locked session stays locked: the new passcode then opens it. */
    passcodeReplace: async (check: string, passcode: string, answer: DeviceAssertion) =>
      void (await send('POST', '/auth/passcode/replace', JSON.stringify({ check, passcode, ...answer }), { 'Content-Type': 'application/json' })),
    /** B61.27 — who is signed in, and what the door still asks of them. */
    authMe: () => call<AuthMe>('GET', '/auth/me'),
    /** B52.47 — deletes every account the person holds and ends every sign-in of theirs (suite B52.38): `confirm` is
     * their email typed back, or DELETE. Lens's refusal (money still held) comes back as its sentence. */
    deleteAccount: async (confirm: string) =>
      void (await send('POST', '/auth/account/delete', JSON.stringify({ confirm }), { Accept: 'application/json', 'Content-Type': 'application/json' })),
    /** B57.225 — ends every sign-in of the person (suite B52.9): every browser, every phone and every connected assistant. */
    logoutEverywhere: async () => void (await send('POST', '/auth/logout-everywhere', undefined, { Accept: 'application/json' })),
    /** B61.10 — the person's accounts, the session's marked current. */
    accounts: async () => (await call<{ accounts: PersonAccount[] | null }>('GET', '/api/accounts')).accounts ?? [],
    /** B61.10 — moves the session to another of the person's accounts; any other id is refused 404 and nothing moves. */
    switchAccount: (accountID: string) => call<AccountMove>('POST', '/api/accounts/switch', { account_id: accountID }),
    /** B61.10 — opens another account with sign-up's answers, and moves the session to it. */
    openAccount: (answers: OpenAccountAnswers) => call<AccountMove>('POST', '/api/accounts', answers),
    /** B61.88 — the day's euro reference rates, which open rules held in another currency in the account's. */
    fx: () => call<FXRates>('GET', '/api/fx'),
    /** Whose workspace this session is in. */
    me: () => call<{ workspace_id: string }>('GET', '/auth/me'),
    /** The workspace's name; Lens answers its id until it is named. */
    workspaceName: () => call<{ id: string; name: string }>('GET', '/api/workspace/name'),
    /** B57.128 — the workspace's type and kind of money (Lens B59.6). */
    account: () => call<WorkspaceAccount>('GET', '/api/workspace/account'),
    /** B61.60 — the plan Lens has the workspace on, what it takes and what it has (suite B61.59's GET /api/plan). */
    plan: () => call<WorkspacePlan>('GET', '/api/plan'),
    /** B61.60 — the owner moves the account to another plan of its own ladder; Lens decides, and refuses in its words. */
    changePlan: (plan: string) => call<{ from: string; plan: string; name: string }>('PUT', '/api/plan', { plan }),
    /** B61.60 — the ladders and their exchange fees, from the public pricing (Lens's GET /v1/public/plans and fees). */
    planPricing: async (): Promise<PlanPricing> => {
      const got = await call<PlanPricing>('GET', '/api/pricing')
      return { ladders: got.ladders, fees: got.fees }
    },
    /** B59.3 — the areas the operator switched on for this workspace (Lens B59.1); none until then. */
    areas: async () => (await call<{ areas: string[] | null }>('GET', '/api/workspace/areas')).areas ?? [],
    book: () => call<AgentBook>('GET', '/api/agents'),
    /** B61.37 — a new agent with the name its owner typed and its picture's colour (Lens picks one without); with
     * fiat_currency (GBP, EUR or USD) its own account opens in that currency, as the web's New agent does (B61.87).
     * B61.103: and the picture, when it is one of the twenty drawn ones; its colour is the picture's own. */
    createAgent: (name: string, colour?: string, fiat_currency?: string, picture?: string) =>
      call<Agent>('POST', '/api/agents', { name, ...(colour ? { colour } : {}), ...(picture ? { picture } : {}), ...(fiat_currency ? { fiat_currency } : {}) }),
    /** B61.37 — what the agent does, in the owner's words. */
    describeAgent: (id: string, description: string) => call<Agent>('PATCH', `/api/agents/${e(id)}`, { description }),
    approvals: () => call<{ approvals: AgentApproval[] | null }>('GET', '/api/agents/approvals'),
    /** The challenge approving or declining one approval is signed over. */
    approvalChallenge: (id: string) => call<{ challenge: string }>('POST', `/api/agents/approvals/${e(id)}/challenge`),
    // Without an assertion Lens says whether this workspace may decide without one.
    approve: (id: string, assertion?: DeviceAssertion) =>
      call<AgentApproval>('POST', `/api/agents/approvals/${e(id)}/approve`, assertion ? { assertion } : undefined),
    /** B55.18 — `reason`, up to 200 characters, is kept on the approval and told to the agent. */
    deny: (id: string, assertion?: DeviceAssertion, reason?: string) =>
      call<AgentApproval>('POST', `/api/agents/approvals/${e(id)}/deny`, assertion || reason ? { assertion, reason: reason || undefined } : undefined),
    /** Every agent's next request or payment is refused until resume-all; each agent's own pause stays as it was. */
    pauseAll: (reason: string) => call<{ all_paused: boolean }>('POST', '/api/agents/pause-all', { reason }),
    /** The challenge resume-all, or resume(id), is signed over once the workspace has a passkey or phone key (B55.5). */
    resumeAllChallenge: () => call<{ challenge: string }>('POST', '/api/agents/resume-all/challenge'),
    resumeChallenge: (id: string) => call<{ challenge: string }>('POST', `/api/agents/${e(id)}/resume-challenge`),
    resumeAll: (assertion?: DeviceAssertion) => call<{ all_paused: boolean }>('POST', '/api/agents/resume-all', assertion ? { assertion } : undefined),
    /** B28.481 — the workspace's schedules (BFF B19.21); an agent's are those from_agent_id names. */
    schedules: () => call<{ schedules: AgentSchedule[] | null }>('GET', '/api/agents/schedules'),
    /** B28.481 — the challenges creating a schedule, an edit that lets one pay more, and resuming one are signed over once
     * the workspace has a passkey or phone key (BFF B28.480, Lens B28.477); each is asked for exactly the body then sent. */
    scheduleChallenge: (id: string, body: ScheduleRequest) => call<ScheduleChallenge>('POST', `/api/agents/${e(id)}/schedule-challenge`, body),
    editScheduleChallenge: (sid: string, edit: ScheduleEdit) => call<ScheduleChallenge>('POST', `/api/agents/schedules/${e(sid)}/edit-challenge`, edit),
    resumeScheduleChallenge: (sid: string) => call<ScheduleChallenge>('POST', `/api/agents/schedules/${e(sid)}/resume-challenge`),
    schedule: (id: string, body: ScheduleRequest, assertion?: DeviceAssertion) =>
      call<AgentSchedule>('POST', `/api/agents/${e(id)}/schedules`, assertion ? { ...body, assertion } : body),
    editSchedule: (sid: string, edit: ScheduleEdit, assertion?: DeviceAssertion) =>
      call<AgentSchedule>('POST', `/api/agents/schedules/${e(sid)}/edit`, assertion ? { ...edit, assertion } : edit),
    resumeSchedule: (sid: string, assertion?: DeviceAssertion) =>
      call<AgentSchedule>('POST', `/api/agents/schedules/${e(sid)}/resume`, assertion ? { assertion } : undefined),
    /** B28.481 — pausing and stopping a schedule only tighten it, so neither is ever signed. */
    pauseSchedule: (sid: string) => call<AgentSchedule>('POST', `/api/agents/schedules/${e(sid)}/pause`),
    stopSchedule: (sid: string) => call<{ active: boolean }>('POST', `/api/agents/schedules/${e(sid)}/stop`),
    /** B57.70 — everything an agent's page shows, in one read: this month's spend, what waits, its card. */
    summary: (id: string) => call<AgentSummary>('GET', `/api/agents/${e(id)}/summary`),
    rules: (id: string) => call<AgentRules>('GET', `/api/agents/${e(id)}/rules`),
    /** B59.44 — what saving these rules would do, and the challenge a looser save is signed over; saves nothing. */
    rulesChallenge: (id: string, rules: AgentRulesSave) => call<RulesJudgement>('POST', `/api/agents/${e(id)}/rules-challenge`, { rules }),
    /** B59.44 — saves the agent's rules whole; a looser save carries the phone's signature over rulesChallenge's challenge. */
    setRules: (id: string, rules: AgentRulesSave, assertion?: DeviceAssertion) =>
      call<AgentRules>('PUT', `/api/agents/${e(id)}/rules`, assertion ? { rules, assertion } : rules),
    /** B59.20 — Instant transfer, for a Hybrid account (Lens B59.14 to B59.17, the BFF's instant_transfer.go): a quote
     * locked for 30 seconds, the send from an agent's account under a key a retry sends again, and the receipt. */
    instantQuote: (body: InstantQuoteRequest) => call<InstantQuote>('POST', '/api/money/instant-transfers/quote', body),
    instantSend: (agentId: string, body: InstantSend, key: string) =>
      call<InstantTransfer>('POST', `/api/agents/${e(agentId)}/instant-transfers`, body, { 'Idempotency-Key': key }),
    instantTransfer: (id: string) => call<InstantTransfer>('GET', `/api/money/instant-transfers/${e(id)}`),
    // B48.20 — an agent's wallets (the BFF's relays for the web's wallet panel).
    agentWallets: (id: string) => call<AgentWallets>('GET', `/api/agents/${e(id)}/wallets`),
    /** The agent's crypto wallet: its address and who owns it; 404 while it has none. */
    smartAccount: (id: string) => call<{ agent_id?: string; address: string; owners?: SmartAccountOwner[] | null }>('GET', `/api/agents/${e(id)}/smart-account`),
    /** Nothing moves: the amount, the most the fee can be and who pays it, the arrival and who it is. */
    cryptoSendQuote: (id: string, body: CryptoSendRequest) => call<CryptoSendQuote>('POST', `/api/agents/${e(id)}/crypto-sends/quote`, body),
    /** B48.51 — what the owner's send under `key` is signed over (Lens B48.49), with the quote it is signed for. */
    cryptoSendChallenge: (id: string, body: CryptoSendRequest, key: string) =>
      call<CryptoSendChallenge>('POST', `/api/agents/${e(id)}/crypto-sends/challenge`, body, { 'Idempotency-Key': key }),
    /** Sent once however many times `key` arrives; the owner's carries their signature over its challenge. */
    cryptoSend: (id: string, body: CryptoSendRequest, key: string, assertion?: DeviceAssertion) =>
      call<CryptoSend>('POST', `/api/agents/${e(id)}/crypto-sends`, assertion ? { ...body, assertion } : body, { 'Idempotency-Key': key }),
    cryptoSends: (id: string) => call<{ sends: CryptoSend[] | null }>('GET', `/api/agents/${e(id)}/crypto-sends`),
    /** B48.51 — what the owner's yes to a send to a new address, or its test amount, is signed over (Lens B48.49). */
    approveCryptoSendChallenge: (id: string, sendID: string, testAmountMinor?: number) =>
      call<CryptoSendChallenge>('POST', `/api/agents/${e(id)}/crypto-sends/${e(sendID)}/approve/challenge`, testAmountMinor ? { test_amount_minor: testAmountMinor } : {}),
    /** The owner says yes to a send to a new address; with a test amount, that much goes first. */
    approveCryptoSend: (id: string, sendID: string, testAmountMinor?: number, assertion?: DeviceAssertion) =>
      call<CryptoSend>('POST', `/api/agents/${e(id)}/crypto-sends/${e(sendID)}/approve`, {
        ...(testAmountMinor ? { test_amount_minor: testAmountMinor } : {}),
        ...(assertion ? { assertion } : {}),
      }),
    /** B48.51 — the workspace's saved crypto addresses, by name (Lens B48.49). */
    cryptoAddresses: async () => (await call<{ addresses: CryptoAddress[] | null }>('GET', '/api/crypto-addresses')).addresses ?? [],
    /** Saves `address` under `name`, or renames it when it is saved already. */
    saveCryptoAddress: (name: string, address: string) => call<CryptoAddress>('POST', '/api/crypto-addresses', { name, address }),
    removeCryptoAddress: async (addressID: string) => {
      await send('DELETE', `/api/crypto-addresses/${e(addressID)}`, undefined, { Accept: 'application/json' })
    },
    declineCryptoSend: (id: string, sendID: string) => call<CryptoSend>('POST', `/api/agents/${e(id)}/crypto-sends/${e(sendID)}/decline`),
    /** Nothing moves: what it sells, the fee, the rate, what it buys, and until when. */
    walletMoveQuote: (id: string, body: WalletMoveRequest) => call<WalletMove>('POST', `/api/agents/${e(id)}/wallet-moves/quote`, body),
    /** B48.45 — one move by its id, a quote nothing of which has started included (Lens B48.43): what a top-up link an
     * agent sent its owner asks for. Read only; 404 for a move that is not this agent's. */
    walletMove: (id: string, moveID: string) => call<WalletMove>('GET', `/api/agents/${e(id)}/wallet-moves/${e(moveID)}`),
    /** What a cash-out's or convert's confirm is signed over; no credentials while the workspace signs nothing yet. */
    walletMoveChallenge: (id: string, moveID: string) =>
      call<{ challenge: string; allow_credentials: string[] | null }>('POST', `/api/agents/${e(id)}/wallet-moves/${e(moveID)}/challenge`),
    /** Made once however many times it is confirmed. */
    walletMoveConfirm: (id: string, moveID: string, assertion?: DeviceAssertion) =>
      call<WalletMove>('POST', `/api/agents/${e(id)}/wallet-moves/${e(moveID)}/confirm`, assertion ? { assertion } : {}),
    walletActivity: (id: string) => call<{ lines: WalletLine[] | null }>('GET', `/api/agents/${e(id)}/wallet/activity?limit=100`),
    cryptoRequests: (id: string) => call<{ requests: CryptoPayRequest[] | null }>('GET', `/api/agents/${e(id)}/crypto-requests`),
    /** Asked once however many times `key` arrives. */
    cryptoRequest: (id: string, body: { token: 'USDC'; network: string; amount_minor: number; memo: string; expires_at: string }, key: string) =>
      call<CryptoPayRequest>('POST', `/api/agents/${e(id)}/crypto-requests`, body, { 'Idempotency-Key': key }),
    /** 404 while the agent has none signed. */
    spendPermission: (id: string) => call<SpendPermission>('GET', `/api/agents/${e(id)}/spend-permission`),
    /** Nothing is kept: the permission as its owner signs it, and the challenge. */
    prepareSpendPermission: (id: string, p: SpendPermissionTerms) =>
      call<{ canonical: string; challenge: string }>('POST', `/api/agents/${e(id)}/spend-permission/prepare`, p),
    /** Kept only when the key that owns the agent's account signed exactly canonical. */
    setSpendPermission: (id: string, canonical: string, assertion: DeviceAssertion) =>
      call<SpendPermission>('PUT', `/api/agents/${e(id)}/spend-permission`, { canonical, assertion }),
    /** B59.44 — issues the agent a virtual card to `holder`; Lens answers the card. */
    issueCard: (id: string, holder: Cardholder) => call<AgentCard>('POST', `/api/agents/${e(id)}/card`, holder),
    /** B59.34 — the agent's card and every purchase on it; null when it has none (Lens answers 404). */
    card: async (id: string) => {
      try {
        return await call<{ card: AgentCard; authorizations: CardAuthorization[] | null }>('GET', `/api/agents/${e(id)}/card`)
      } catch (err) {
        if (err instanceof BffError && err.status === 404) return null
        throw err
      }
    },
    freezeCard: (id: string) => call<AgentCard>('POST', `/api/agents/${e(id)}/card/freeze`),
    unfreezeCard: (id: string) => call<AgentCard>('POST', `/api/agents/${e(id)}/card/unfreeze`),
    /** B28.465 — a new card to the same cardholder, with the old one's freeze and merchant lock; the old one is cancelled. */
    replaceCard: (id: string) => call<AgentCard>('POST', `/api/agents/${e(id)}/card/replace`),
    /** B28.465 — the card, cancelled for good: the agent holds none until it is issued another. */
    cancelCard: (id: string) => call<AgentCard>('POST', `/api/agents/${e(id)}/card/cancel`),
    pause: (id: string, reason: string) => call<Agent>('POST', `/api/agents/${e(id)}/pause`, { reason }),
    resume: (id: string, assertion?: DeviceAssertion) => call<Agent>('POST', `/api/agents/${e(id)}/resume`, assertion ? { assertion } : undefined),
    /** Moves µLXC from the workspace's unallocated balance to the agent; `key` makes a retry move it once. */
    fund: (id: string, amount_ulxc: number, key: string) =>
      call<{ balance_ulxc: number }>('POST', `/api/agents/${e(id)}/fund`, { amount_ulxc }, { 'Idempotency-Key': key }),
    /** Every agent wallet's statement for [from, to), YYYY-MM-DD at midnight UTC. */
    statement: (from: string, to: string) =>
      call<Statement>('GET', `/api/agents/statement?${new URLSearchParams({ from, to, format: 'json' })}`),
    /** B57.73 — the same statement with its lines by model and day (Lens B57.13): each model's questions on a day one
     * line, its platform fee the line under it, newest first. */
    statementByDay: (from: string, to: string) =>
      call<Statement>('GET', `/api/agents/statement?${new URLSearchParams({ from, to, format: 'json', group: 'day' })}`),
    /** The models the deployment offers, to name a statement's model lines. */
    models: () => call<CatalogModel[] | null>('GET', '/api/models'),
    /** B59.35 — the statement for [from, to) as the file Lens writes (the web's Download, suite B28.55): one agent's, or
     * with no agent every agent's. */
    statementFile: async (agentId: string | null, from: string, to: string, format: StatementFormat) => {
      const query = new URLSearchParams({ from, to, format })
      const path = agentId ? `/api/agents/${e(agentId)}/statement?${query}` : `/api/agents/statement?${query}`
      return (await send('GET', path, undefined, { Accept: STATEMENT_ACCEPT[format] })).arrayBuffer()
    },
    moneyAccounts: () => call<{ accounts: CurrencyAccount[] | null }>('GET', '/api/money/accounts'),
    payees: () => call<{ payees: OutsidePayee[] | null }>('GET', '/api/money/payees'),
    // B59.33 — Wallets (the web's B59.53, through the BFF's B59.52 to Lens B17.255 and B59.51): Sandbox money into a company
    // account, a withdrawal to a bank of the owner's own and a conversion between the two sides, each once under its key and
    // the last two signed over a challenge that names that key.
    walletTopUp: (accountId: string, amount_minor: number, key: string) =>
      call<unknown>('POST', `/api/money/accounts/${e(accountId)}/top-up`, { amount_minor }, { 'Idempotency-Key': key }),
    // B61.85 — Add money and Take back (BFF B61.84, Lens B61.66): between the company's account and the agent's account
    // accountId, in its currency, now, once under its key.
    agentFunding: (accountId: string, direction: FundingDirection, amount_minor: number, key: string) =>
      call<AgentFundingMove>('POST', `/api/money/accounts/${e(accountId)}/funding`, { direction, amount_minor }, { 'Idempotency-Key': key }),
    walletWithdrawChallenge: (accountId: string, body: WithdrawalRequest, key: string) =>
      call<{ challenge: string; allow_credentials: string[] | null }>('POST', `/api/money/accounts/${e(accountId)}/withdraw/challenge`, body, { 'Idempotency-Key': key }),
    walletWithdraw: (accountId: string, body: WithdrawalRequest, key: string, assertion?: DeviceAssertion) =>
      call<OutsidePayment>('POST', `/api/money/accounts/${e(accountId)}/withdraw`, assertion ? { ...body, assertion } : body, { 'Idempotency-Key': key }),
    sideConvertQuote: (body: { sell_currency: string; buy_currency: string; sell_minor: number }) => call<SideConversion>('POST', '/api/money/convert/quote', body),
    sideConvertChallenge: (quote_id: string, key: string) =>
      call<{ challenge: string; allow_credentials: string[] | null }>('POST', '/api/money/convert/challenge', { quote_id }, { 'Idempotency-Key': key }),
    sideConvert: (quote_id: string, key: string, assertion?: DeviceAssertion) =>
      call<SideConversion>('POST', '/api/money/convert', assertion ? { quote_id, assertion } : { quote_id }, { 'Idempotency-Key': key }),
    // B59.26 — card disputes, refunds and the card export (the web's B59.25, on Lens B59.24). Lens decides whose payment
    // may be disputed and what a won dispute or a refund credits.
    /** One currency account's postings over [from, to), YYYY-MM-DD: its card payments carry the id a dispute names. */
    accountStatement: (id: string, from: string, to: string) =>
      call<MoneyStatement>('GET', `/api/money/accounts/${e(id)}/statement?${new URLSearchParams({ from, to })}`),
    /** B61.135 — the same statement as the file Lens writes, to hand to the share sheet. */
    accountStatementFile: async (id: string, from: string, to: string, format: MoneyStatementFormat) =>
      (await send('GET', `/api/money/accounts/${e(id)}/statement?${new URLSearchParams({ from, to, format })}`, undefined, { Accept: MONEY_STATEMENT_MIME[format] })).arrayBuffer(),
    /** The workspace's card disputes, newest first, and where each stands. */
    cardDisputes: async () => (await call<{ card_disputes: CardDispute[] | null }>('GET', '/api/money/card-disputes')).card_disputes ?? [],
    /** Disputes a card payment, named by the issuer's id for it, with the owner's reason. Lens answers the dispute. */
    openCardDispute: (paymentId: string, reason: string) => call<CardDispute>('POST', '/api/money/card-disputes', { payment_id: paymentId, reason }),
    /** The merchants' refunds on the workspace's card payments, newest first. */
    cardRefunds: async () => (await call<{ card_refunds: CardRefund[] | null }>('GET', '/api/money/card-refunds')).card_refunds ?? [],
    /** B59.55 — the agent's one-time and standing cards (B59.54, Lens B59.21), each with the budget the owner approved. */
    cardSpends: async (agentId: string) =>
      (await call<{ card_spends: CardSpend[] | null }>('GET', `/api/money/card-spends?${new URLSearchParams({ agent_id: agentId })}`)).card_spends ?? [],
    /** The card payments, disputes and refunds from one day to another, both included, as Lens's CSV. */
    cardExportFile: async (from: string, through: string) =>
      (await send('GET', `/api/money/card-exports?${new URLSearchParams({ from, to: through })}`, undefined, { Accept: 'text/csv' })).arrayBuffer(),
    /** The payments out, newest first. */
    payments: () => call<{ payments: OutsidePayment[] | null }>('GET', '/api/money/payments'),
    /** B54.36 — the challenge a person's payment is signed over, naming exactly this payment (Lens B54.33). */
    paymentChallenge: (body: OutsidePaymentRequest) =>
      call<{ challenge: string; allow_credentials: string[] | null }>('POST', '/api/money/payments/challenge', body),
    /** Pays a saved payee from one account; `idempotency_key` makes a retry pay once. Once the workspace has a key, Lens
     * pays it only with `assertion`, a signature over paymentChallenge's challenge for this same body. */
    pay: (body: OutsidePaymentRequest, assertion?: DeviceAssertion) =>
      call<OutsidePayment>('POST', '/api/money/payments', assertion ? { ...body, assertion } : body),
    // B61.34 — Pay, to a person on Talyvor (BFF B61.33, Lens B61.32): find answers their shown name and nothing else, or
    // Lens's one answer for nobody found (404); a payment is signed over its own challenge and paid once under its key.
    findPerson: (to: string) => call<FoundPerson>('POST', '/api/money/people/find', { to }),
    // B61.94 — how the signed-in person is found (BFF B61.93, Lens B61.32): their Talyvor name and the three switches, each
    // off until they press it; a refused name comes back in Lens's words.
    personFinding: () => call<PersonFinding>('GET', '/api/people/finding').then(asFinding),
    // B68.74 — "Talyvor in other chats" (BFF B68.66, Lens B56.16 and B68.65): the saved webhook and whether the plan has
    // them, or null where this deployment holds none; one per workspace, so saving replaces it.
    approvalChat: async () => {
      const r = await call<{ enabled: boolean; data?: ApprovalChat }>('GET', '/api/approval-chat')
      return r.enabled && r.data ? { on: !!r.data.on, hook: r.data.hook ?? null } : null
    },
    saveApprovalChat: (kind: ChatKind, url: string, approvals: boolean, receipts: boolean) =>
      call<ChatHook>('PUT', '/api/approval-chat', { kind, url, approvals, receipts }),
    removeApprovalChat: async () => void (await send('DELETE', '/api/approval-chat', undefined, { Accept: 'application/json' })),
    /** The assistants signed in through the connector, Claude among them once it is connected. */
    connectedAssistants: async () => (await call<{ assistants: ConnectedAssistant[] | null }>('GET', '/api/connect/assistants')).assistants ?? [],
    changePersonFinding: (change: PersonFindingChange) => call<PersonFinding>('POST', '/api/people/finding', change).then(asFinding),
    personPaymentChallenge: (body: PersonPaymentRequest) =>
      call<{ challenge: string; allow_credentials: string[] | null }>('POST', '/api/money/people/pay/challenge', body),
    payPerson: (body: PersonPaymentRequest, assertion?: DeviceAssertion) =>
      call<PersonPayment>('POST', '/api/money/people/pay', assertion ? { ...body, assertion } : body),
    devices: () => call<{ devices: DeviceKey[] | null }>('GET', '/api/money/devices'),
    /** The single-use challenge a new device key signs and binds its attestation to. */
    deviceChallenge: () => call<{ challenge: string }>('POST', '/api/money/devices/challenge'),
    /** Keeps this phone's key as the person's; every byte string is base64url. In a workspace that has a key, Lens keeps it
     * waiting instead (202) until a key the workspace has lets it in (B55.1). */
    registerDevice: (body: { platform: string; name: string; public_key: string; challenge: string; signature: string; attestation: string }) =>
      call<DeviceKey | { enrolment: Pick<KeyEnrolment, 'id' | 'code' | 'expires_at'> }>('POST', '/api/money/devices', body),
    /** B55.4 — the keys waiting to join the workspace, and letting one in or turning it away (Lens B55.1, BFF B55.3). */
    enrolments: () => call<{ enrolments: KeyEnrolment[] | null }>('GET', '/api/agents/keys/enrolments'),
    /** One enrolment, whatever its status. */
    enrolment: (id: string) => call<KeyEnrolment>('GET', `/api/agents/keys/enrolments/${e(id)}`),
    /** The challenge letting enrolment `id` in is signed over. */
    enrolmentChallenge: (id: string) => call<{ challenge: string }>('POST', `/api/agents/keys/enrolments/${e(id)}/challenge`),
    approveEnrolment: (id: string, assertion: DeviceAssertion) => call<KeyEnrolment>('POST', `/api/agents/keys/enrolments/${e(id)}/approve`, { assertion }),
    /** It can never be let in after. */
    declineEnrolment: (id: string) => call<KeyEnrolment>('POST', `/api/agents/keys/enrolments/${e(id)}/decline`),
    /** B55.55 — the recovery waiting in this workspace, or null, and cancelling it: Lens lets any owner or admin (B55.48,
     * BFF B55.54). */
    waitingRecovery: () => call<{ recovery: KeyRecovery | null }>('GET', '/api/agents/keys/recover'),
    cancelRecovery: () => call<{ recovery: KeyRecovery }>('POST', '/api/agents/keys/recover/cancel'),
    /** Revokes one device key: Lens refuses its signatures from then on, and never revokes the workspace's last key or
     * one that owns an agent's account (409, B55.15). */
    revokeDevice: (id: string) => call<DeviceKey>('POST', `/api/money/devices/${e(id)}/revoke`),
    /** B28.475 — a fund request opened from its link, /agents/<agent id>?fund_request=<id>, as it stands (BFF B28.471). */
    fundRequest: (id: string) => call<AgentFundRequest>('GET', `/api/fund-requests/${e(id)}`),
    /** The challenge approving it is signed over, naming exactly this request (Lens B50.67, BFF B28.478). */
    fundRequestChallenge: (id: string) => call<FundRequestChallenge>('POST', `/api/fund-requests/${e(id)}/challenge`),
    /** Funds the agent once: the amount and the agent are the request's, so only the signature is sent. */
    approveFundRequest: (id: string, assertion: DeviceAssertion) => call<AgentFundRequest>('POST', `/api/fund-requests/${e(id)}/approve`, { assertion }),
    /** Nothing moves; no body. */
    declineFundRequest: (id: string) => call<AgentFundRequest>('POST', `/api/fund-requests/${e(id)}/decline`),
    /** The workspace's API keys by name, so a request a key filed names it. */
    workspaceKeys: () => call<{ id: string; name: string }[] | null>('GET', '/api/keys'),
    /** B59.39 — every passkey and phone key that approves for the workspace, by name (Lens B55.15); the owner or an
     * admin alone may read them. */
    approvalKeys: async () => (await call<{ keys: ApprovalKey[] | null }>('GET', '/api/agents/keys')).keys ?? [],
    /** Removes one passkey (B55.16): Lens refuses the workspace's last key with its sentence. */
    removePasskey: (credentialID: string) => call<{ removed: boolean }>('DELETE', '/api/agents/passkeys', { credential_id: credentialID }),
    /** The APNs or FCM token Lens pushes this device's approvals to (B40.15). */
    setPushToken: (deviceId: string, push_token: string) => call<DeviceKey>('POST', `/api/money/devices/${e(deviceId)}/push-token`, { push_token }),
    /** Payments Chat prepared for the person to approve: Lens judges each and moves no money, and one said aloud always
     * waits for approval (B40.3, B40.12). */
    preparePayment: (voice: boolean, items: { payee_id: string; currency: string; amount_minor: number; reference: string }[], key: string) =>
      call<PaymentRequest>('POST', '/api/money/payment-requests', { voice, items }, { 'Idempotency-Key': key }),
    /** One Chat answer, on model "auto": Lens picks the cheapest model that answers well, and bills it like the web's Chat. */
    ask: async (messages: { role: 'user' | 'assistant'; content: string }[]) =>
      answerOf(
        await (
          await send('POST', '/api/ai/stream/openai/v1/chat/completions', JSON.stringify({ model: 'auto', stream: true, messages }), {
            Accept: 'text/event-stream',
            'Content-Type': 'application/json',
          })
        ).text(),
      ),
    /** The recording, as text, by Lens's transcription (B40.10); `form` holds it as "file". */
    transcribe: async (form: FormData) =>
      (((await (await send('POST', '/api/chat/voice/transcriptions', form, { Accept: 'application/json' })).json()) as { text?: string }).text ?? '').trim(),
    /** The words, spoken by Lens's speech: the audio and its type. */
    speech: async (input: string) => {
      const res = await send('POST', '/api/chat/voice/speech', JSON.stringify({ input }), { 'Content-Type': 'application/json' })
      return { audio: await res.arrayBuffer(), type: res.headers.get('Content-Type') ?? '' }
    },
    /** B58.10 — "Hey Taly"'s Picovoice access key for this signed-in person; null when the server has none ("Hey Taly
     * is off."). Keep it in memory only. */
    voiceKey: async () => {
      try {
        return (await call<{ access_key?: string }>('GET', '/api/voice/key')).access_key || null
      } catch (err) {
        if (err instanceof BffError && err.status === 503) return null
        throw err
      }
    },
    /** The requests waiting for the person's approval: the bills an assistant, Chat or an agent prepared for them. */
    pendingPaymentRequests: () => call<{ requests: PaymentRequest[] | null }>('GET', '/api/money/payment-requests?status=pending_approval'),
    /** B57.149 — the workspace's requests approved, declined or expired, newest decision first. */
    decidedPaymentRequests: () => call<{ requests: PaymentRequest[] | null }>('GET', '/api/money/payment-requests?status=decided'),
    paymentRequest: (id: string) => call<PaymentRequest>('GET', `/api/money/payment-requests/${e(id)}`),
    /** The statement approving exactly these items, which the approval signs. */
    requestApproval: (id: string, positions: number[]) =>
      call<{ statement: string; challenge: string }>('POST', `/api/money/payment-requests/${e(id)}/approval`, { positions }),
    /** Keeps the signed approval; Lens then pays each approved item once. */
    approveRequest: (id: string, statement: string, assertion: DeviceAssertion) =>
      call<PaymentRequest>('POST', `/api/money/payment-requests/${e(id)}/approve`, { statement, assertion }),
    /** Declines the whole request: nothing waiting in it is paid. */
    cancelRequest: (id: string) => call<PaymentRequest>('POST', `/api/money/payment-requests/${e(id)}/cancel`),
    // B53.9 — the web's Spending screen's reads (B53.8), every number from Lens.
    /** The payments in [from, to), RFC 3339, with each wallet's totals by category. */
    spending: (from: string, to: string) => call<Spending>('GET', `/api/money/spending?${new URLSearchParams({ from, to })}`),
    /** B62.4 — a payment's proof, by its money entry (Lens B62.1, suite B62.3's relay), or by its approval's id (B62.11, Lens
     * B62.9); null for a payment the rules never judged. */
    paymentProof: async (entry: string): Promise<PaymentProof | null> => {
      try {
        return await call<PaymentProof>('GET', `/api/payment-proofs/${e(entry)}`)
      } catch (err) {
        if (err instanceof BffError && err.status === 404) return null
        throw err
      }
    },
    unusual: (from: string, to: string) =>
      call<{ findings: SpendFinding[] | null }>('GET', `/api/money/spending/unusual?${new URLSearchParams({ from, to })}`),
    budgets: () => call<{ budgets: SpendBudget[] | null }>('GET', '/api/money/budgets'),
    subscriptions: () => call<{ subscriptions: SpendSubscription[] | null }>('GET', '/api/money/spending/subscriptions'),
    coach: () => call<{ lines: CoachLine[] | null }>('GET', '/api/money/coach'),
    notices: () => call<{ settings: NoticeSettings; notices: SpendNotice[] | null }>('GET', '/api/money/notices'),
    setNoticeSettings: (s: NoticeSettings) => call<NoticeSettings>('PUT', '/api/money/notices/settings', s),
    // B56.12 — Live or Sandbox, as Lens answers it (talyvor-lens B56.7, through the BFF's B56.9 passthrough).
    /** The workspace's money capabilities, each with its label for this workspace. */
    capabilities: () => call<{ capabilities: WalletCapability[] | null }>('GET', '/api/wallets/capabilities'),
    /** The public pricing; its labels are Lens's public answer per capability, left out when Lens did not say. */
    pricingLabels: async () => (await call<{ labels?: Record<string, string> }>('GET', '/api/pricing')).labels,
    /** B61.111 — the countries Talyvor serves, as ISO codes (talyvor-lens B61.53's GET /v1/public/countries, which the
     * public pricing carries, suite B61.110); left out when Lens did not say. */
    servedCountries: async () => (await call<{ countries?: string[] }>('GET', '/api/pricing')).countries,
    /** B59.29 — the workspace's requests, newest first: all of them for the owner, the ones they sent for anyone else. */
    requests: async () => (await call<{ requests: AccountRequest[] | null }>('GET', '/api/workspace/requests')).requests ?? [],
    /** Sends one request; a closure refused while the account holds money throws BalancesHeldError. */
    sendRequest: (kind: RequestKind, message: string) => call<AccountRequest>('POST', '/api/workspace/requests', { kind, message }),
    /** The data file of an export Talyvor has marked done. */
    /** B59.32 — the company details; null for a Personal workspace, which has none. */
    companyDetails: async (): Promise<CompanyDetails | null> => {
      try {
        const got = await call<CompanyDetails>('GET', '/api/workspace/business')
        return { ...got, people: got.people ?? [] }
      } catch (err) {
        if (err instanceof BffError && err.status === 404) return null
        throw err
      }
    },
    /** Saves the company details, replacing what was saved, and answers what Lens kept. */
    saveCompanyDetails: async (details: CompanyDetails) => {
      const got = await call<CompanyDetails>('PUT', '/api/workspace/business', details)
      return { ...got, people: got.people ?? [] }
    },
    /** B61.21 — the workspace's identity checks and the level they reach (Lens B30.4). */
    // B65.3 — returnTo names where a check's link sends the person back to (Lens B65.1); none is Settings on the web.
    verification: (returnTo?: CheckReturn) => call<WorkspaceVerification>('GET', returnTo ? `/api/verification?return_to=${returnTo}` : '/api/verification'),
    /** Runs one level's check against the provider (the Test provider in Sandbox) and answers it with the record after. */
    verify: ({ kind, ...body }: VerificationBody) => call<VerificationAnswer>('POST', VERIFY_PATH[kind], body),
    /** B59.39 — the workspace's members and their roles (Track, through the BFF's track_members.go). */
    members: async () => (await call<Member[] | null>('GET', '/api/members')) ?? [],
    /** Adds a person by the email they sign in with; Track refuses with a code (MEMBER_EXISTS, OWNER_REQUIRED, …). */
    addMember: (email: string, role: MemberRole) => call<Member>('POST', '/api/members', { email, role }),
    /** B59.50 — the roles the owner gave, as the web's Team and roles reads them (suite B28.70). */
    givenRoles: async () => (await call<{ items: GivenRole[] | null }>('GET', '/api/workspace/roles')).items ?? [],
    /** B28.463 — the owner gives an email a role, or changes it (suite B28.70); Lens answers the owner's session only. */
    giveRole: (email: string, role: GivenRole['role']) => call<GivenRole>('PUT', '/api/workspace/roles', { email, role }),
    /** B28.463 — takes the role away: every session it gave ends at once. */
    removeRole: async (email: string) => void (await send('DELETE', `/api/workspace/roles?email=${e(email)}`, undefined, { Accept: 'application/json' })),
    /** B28.463 — the addresses this person proved, and the accounts shared with them through a role. */
    myRoles: async (): Promise<MyRoles> => {
      const got = await call<{ emails: string[] | null; accounts: RoleAccount[] | null }>('GET', '/api/roles')
      return { emails: got.emails ?? [], accounts: got.accounts ?? [] }
    },
    /** B28.463 — a code is mailed to the address, for this person to prove it is theirs. */
    sendRoleCode: (email: string) => call<{ sent: boolean; email: string }>('POST', '/api/roles/email/code', { email }),
    /** B28.463 — the code mailed to the address proves it; an address never proved opens no role. */
    checkRoleCode: (email: string, code: string) => call<{ email: string }>('POST', '/api/roles/email/check', { email, code }),
    /** B59.50 — the second approver and its line (suite B28.40); a Personal account's is refused with not_business. */
    secondApprover: () => call<SecondApproverLine>('GET', '/api/workspace/second-approver'),
    /** The challenge setting exactly this line, or clearing it with an empty one, is signed over. */
    secondApproverChallenge: (line: SecondApproverLine) =>
      call<{ challenge: string; allow_credentials: string[] | null }>('POST', '/api/workspace/second-approver/challenge', line),
    /** Sets the line, signed over secondApproverChallenge's challenge once the workspace has a passkey or phone key. */
    setSecondApprover: (line: SecondApproverLine, assertion?: DeviceAssertion) =>
      call<SecondApproverLine>('PUT', '/api/workspace/second-approver', assertion ? { ...line, assertion } : line),
    /** B61.39 — the Help chat the BFF keeps for the workspace, 30 days. */
    /** B68.15 — the chat list: every agent, every Room the workspace is in, and Talyvor Help last, in Lens's order. */
    chats: async () => (await call<{ chats: ChatRow[] | null }>('GET', '/api/chats')).chats ?? [],
    /** B68.28 — Talyvor Chat's devices and delivery (Lens B68.21 and B68.22 through the BFF): every key and message is
     * base64url, made and opened on the phone; Lens keeps public keys and ciphertext only. */
    chatDeviceChallenge: (signatureKey: string) => call<ChatDeviceChallenge>('POST', '/api/chat/devices/challenge', { signature_key: signatureKey }),
    registerChatDevice: (device: ChatDeviceRegistration) => call<{ device: ChatDevice; version: number }>('POST', '/api/chat/devices', device),
    /** The person's chat devices, revoked ones included. */
    chatDevices: async () => (await call<{ version: number; devices: ChatDevice[] | null }>('GET', '/api/chat/devices')).devices ?? [],
    /** Revokes one of the person's chat devices at once, unsigned. */
    revokeChatDevice: (deviceId: string) => call<{ version: number }>('POST', `/api/chat/devices/${e(deviceId)}/revoke`, {}),
    /** B68.59 — a computer's pairing, read by the phone that scanned its code (Lens B68.55). */
    chatWebPairing: (pairingId: string) => call<ChatWebPairing>('GET', `/api/chat/web-pairings/${e(pairingId)}`),
    /** B68.59 — links the computer: this phone's chat device's signature over the pairing and the computer's key. */
    approveChatWebPairing: (pairingId: string, approval: { device_id: string; signature: string }) =>
      call<{ device: ChatDevice; version: number }>('POST', `/api/chat/web-pairings/${e(pairingId)}/approve`, approval),
    /** B68.59 — a site's sign-in, read by the phone that scanned its code (Lens B68.58). */
    signInRequest: (requestId: string) => call<SignInAsk>('GET', `/api/signin/requests/${e(requestId)}`),
    /** B68.59 — signs the person in: this phone's chat device's signature over the request, the site and its address. */
    approveSignIn: (requestId: string, approval: { device_id: string; signature: string }) =>
      call<{ status: 'approved' }>('POST', `/api/signin/requests/${e(requestId)}/approve`, approval),
    /** B68.59 — Cancel: the browser goes back to the site told no. */
    refuseSignIn: (requestId: string) => call<{ status: 'refused' }>('POST', `/api/signin/requests/${e(requestId)}/refuse`, {}),
    /** B68.61 — reads a scanned agent's code (Lens B68.60): what it is and asks for, and the challenge to sign. */
    readAgentConnect: (code: string) => call<AgentConnectView>('POST', '/api/agent-connects/read', { code }),
    /** B68.61 — connects it: the same code and this phone's signature over the read's challenge. */
    connectAgent: (code: string, assertion: DeviceAssertion) => call<AgentConnected>('POST', '/api/agent-connects', { code, assertion }),
    /** Keeps MLS key packages for this phone's device; answers how many unclaimed ones Lens holds. */
    uploadChatKeyPackages: (deviceId: string, keyPackages: string[]) =>
      call<{ held: number }>('POST', `/api/chat/devices/${e(deviceId)}/key-packages`, { key_packages: keyPackages }),
    /** Someone's live devices and one key package each: a one-time package is handed out once. */
    claimChatKeyPackages: (userId: string) => call<ChatPeople>('POST', `/api/chat/people/${e(userId)}/key-packages/claim`, {}),
    /** Someone's live devices, without a key package. */
    chatPeopleDevices: (userId: string) => call<ChatPeople>('GET', `/api/chat/people/${e(userId)}/devices`),
    createChatGroup: (deviceId: string, groupId: string) => deviceCall<{ epoch: number }>(deviceId, 'POST', '/api/chat/groups', { device_id: deviceId, group_id: groupId }),
    /** A message for the group; a Commit carries its Welcome. A Commit for an epoch the group has left is a 409. B68.30:
     * media names the encrypted media the message carries the keys of, so the chat's devices may fetch them. */
    postChatMessage: (deviceId: string, groupId: string, message: string, welcome?: string, media?: string[]) =>
      deviceCall<{ seq: number; epoch: number }>(deviceId, 'POST', `/api/chat/groups/${e(groupId)}/messages`, {
        device_id: deviceId,
        message,
        ...(welcome ? { welcome } : {}),
        ...(media?.length ? { media } : {}),
      }),
    /** B68.43 — the group as this member device reads it: its sealed name and its people with their roles. */
    chatGroup: (deviceId: string, groupId: string) => deviceCall<ChatGroupInfo>(deviceId, 'GET', `/api/chat/groups/${e(groupId)}?device_id=${e(deviceId)}`),
    /** B68.43 — the group's live member devices and their public keys (Lens B68.85), which the phone trusts. */
    chatGroupDevices: async (deviceId: string, groupId: string) =>
      (await deviceCall<{ devices: ChatGroupDevice[] | null }>(deviceId, 'GET', `/api/chat/groups/${e(groupId)}/devices?device_id=${e(deviceId)}`)).devices ?? [],
    /** B68.43 — the group's membership events after the id after, from the one that added this device on. */
    chatGroupEvents: async (deviceId: string, groupId: string, after: number) =>
      (await deviceCall<{ events: ChatGroupEvent[] | null }>(deviceId, 'GET', `/api/chat/groups/${e(groupId)}/events?device_id=${e(deviceId)}&after=${after}`)).events ?? [],
    /** B68.43 — an admin makes one of the group's people an admin or a member. */
    setChatGroupRole: (deviceId: string, groupId: string, person: string, role: 'admin' | 'member') =>
      deviceCall<{ person: string; role: string }>(deviceId, 'POST', `/api/chat/groups/${e(groupId)}/roles`, { device_id: deviceId, person, role }),
    /** B68.104 — an admin of the group sets who may ask one of its agents (Lens B68.102); a member's is Lens's 403. */
    setChatGroupAgentAsk: (deviceId: string, groupId: string, agentId: string, whoMayAsk: ChatWhoMayAsk) =>
      deviceCall<{ agent_id: string; who_may_ask: ChatWhoMayAsk }>(deviceId, 'PUT', `/api/chat/groups/${e(groupId)}/agents/${e(agentId)}`, { device_id: deviceId, who_may_ask: whoMayAsk }),
    /** B68.43 — an admin keeps the group's name and picture, each sealed on the phone, base64url. */
    setChatGroupProfile: (deviceId: string, groupId: string, name: string, picture = '') =>
      deviceCall<{ kept: boolean }>(deviceId, 'PUT', `/api/chat/groups/${e(groupId)}/profile`, { device_id: deviceId, name, picture }),
    /** B68.43 — the agent's owner, a member, gets what adds it to the group with a Commit. Someone else's agent: 403. */
    addChatGroupAgent: (deviceId: string, groupId: string, agentId: string) =>
      deviceCall<ChatAgentAdd>(deviceId, 'POST', `/api/chat/groups/${e(groupId)}/agents`, { device_id: deviceId, agent_id: agentId }),
    /** B68.43 — an admin makes an invite link lasting days for uses people; its token is in this answer only. */
    createChatGroupInvite: (deviceId: string, groupId: string, days = 0, uses = 0) =>
      deviceCall<ChatGroupInvite>(deviceId, 'POST', `/api/chat/groups/${e(groupId)}/invites`, { device_id: deviceId, days, uses }),
    /** B68.43 — the group's live links, without their tokens. */
    chatGroupInvites: async (deviceId: string, groupId: string) =>
      (await deviceCall<{ invites: ChatGroupInvite[] | null }>(deviceId, 'GET', `/api/chat/groups/${e(groupId)}/invites?device_id=${e(deviceId)}`)).invites ?? [],
    /** B68.43 — switches a link off at once. */
    switchOffChatGroupInvite: (deviceId: string, groupId: string, inviteId: number) =>
      deviceCall<unknown>(deviceId, 'DELETE', `/api/chat/groups/${e(groupId)}/invites/${inviteId}?device_id=${e(deviceId)}`),
    /** B68.43 — the asks to join waiting for the group's admins. */
    chatJoinRequests: async (deviceId: string, groupId: string) =>
      (await deviceCall<{ requests: ChatJoinRequest[] | null }>(deviceId, 'GET', `/api/chat/groups/${e(groupId)}/join-requests?device_id=${e(deviceId)}`)).requests ?? [],
    /** B68.43 — says no to an ask to join. */
    declineChatJoinRequest: (deviceId: string, groupId: string, requestId: number) =>
      deviceCall<unknown>(deviceId, 'POST', `/api/chat/groups/${e(groupId)}/join-requests/${requestId}/decline`, { device_id: deviceId }),
    /** B68.43 — what a link shows before asking: the group's member count and who invited. The token goes in the body. */
    openChatInvite: (token: string) => call<{ members: number; inviter: string }>('POST', '/api/chat/invites/open', { token }),
    /** B68.43 — asks to join the group a link is for; an admin's phone then adds this person's devices. */
    joinChatByInvite: (token: string) => call<unknown>('POST', '/api/chat/invites/join', { token }),
    /** The group's messages after the sequence number after; asking says the device has those up to it. */
    chatMessages: (deviceId: string, groupId: string, after: number) =>
      deviceCall<{ epoch: number; messages: ChatGroupMessage[] | null; more: boolean }>(
        deviceId,
        'GET',
        `/api/chat/groups/${e(groupId)}/messages?device_id=${e(deviceId)}&after=${after}`,
      ),
    /** The Welcomes waiting for the device after the id after. */
    chatWelcomes: async (deviceId: string, after: number) =>
      (await deviceCall<{ welcomes: { id: number; welcome: string; sent_at: string; group_id?: string }[] | null }>(deviceId, 'GET', `/api/chat/devices/${e(deviceId)}/welcomes?after=${after}`)).welcomes ?? [],
    /** B68.29 — the person's sealed chat backup (Lens B68.25), written from one of their chat devices over the version it
     * last saw (0: none yet). Lens can't open it. 409 when another of their devices wrote first. */
    putChatBackup: async (deviceId: string, baseVersion: number, sealed: Uint8Array<ArrayBuffer>) =>
      (await (
        await deviceSend(deviceId, 'PUT', `/api/chat/backup?device_id=${e(deviceId)}&base_version=${baseVersion}`, sealed, {
          Accept: 'application/json',
          'Content-Type': 'application/octet-stream',
        })
      ).json()) as { version: number },
    /** B68.29 — the sealed backup and its version; 404 when there is none. */
    chatBackup: async (deviceId: string) => {
      const res = await deviceSend(deviceId, 'GET', `/api/chat/backup?device_id=${e(deviceId)}`, undefined, { Accept: 'application/octet-stream' })
      return { version: Number(res.headers.get('Chat-Backup-Version') ?? 0), sealed: new Uint8Array(await res.arrayBuffer()) }
    },
    /** B68.30 — a photo, file or voice note's ciphertext for the encrypted media store (Lens B68.24), sealed on the phone
     * with a key only the chat's message carries. Lens keeps it 30 days and answers an id and the token that fetches it. */
    uploadChatMedia: async (deviceId: string, sealed: Uint8Array<ArrayBuffer>) =>
      (await (
        await deviceSend(deviceId, 'POST', `/api/chat/media?device_id=${e(deviceId)}`, sealed, { Accept: 'application/json', 'Content-Type': 'application/octet-stream' })
      ).json()) as { id: string; token: string; bytes: number },
    /** B68.30 — the ciphertext of media a message in one of this device's chats named. */
    chatMedia: async (deviceId: string, mediaId: string, token: string) =>
      new Uint8Array(
        await (await deviceSend(deviceId, 'GET', `/api/chat/media/${e(mediaId)}?device_id=${e(deviceId)}`, undefined, { Accept: 'application/octet-stream', 'Chat-Media-Token': token })).arrayBuffer(),
      ),
    /** B68.30 — the person's contacts on Talyvor (Lens B68.23). */
    chatContacts: () => call<ChatContacts>('GET', '/api/chat/contacts'),
    /** B68.32 — the person's own handle and name; 404 until they take a handle. */
    chatMe: () => call<ChatProfile>('GET', '/api/chat/me'),
    /** B68.32 — takes a handle (with a name, the first time) or changes them; a handle changes once a month (409). */
    setChatMe: (change: { handle?: string; name?: string }) => call<ChatProfile>('PUT', '/api/chat/me', change),
    /** B68.32 — the one person with exactly this handle; 404 when nobody has it. */
    findChatPerson: async (handle: string) => (await call<{ people: ChatPerson[] | null }>('POST', '/api/chat/people/find', { handle })).people?.[0] ?? null,
    /** B68.32 — asks them to be a contact, or accepts when they asked first. */
    askChatContact: (personId: string) => call<{ status: string }>('POST', '/api/chat/contacts', { person: personId }),
    /** B68.51 — the chat's last 100 calls, newest first (Lens B68.49). */
    chatGroupCalls: async (deviceId: string, groupId: string) =>
      (await deviceCall<{ calls: ChatCall[] | null }>(deviceId, 'GET', `/api/chat/groups/${e(groupId)}/calls?device_id=${e(deviceId)}`)).calls ?? [],
    /** B68.52 — starts a call in the chat groupId from this device and rings the chat's other devices (Lens B68.49):
     * the call and this device's token for its one room. Calls off: 503 "Calls aren't on yet." */
    startChatCall: (deviceId: string, groupId: string) => deviceCall<ChatCallJoin>(deviceId, 'POST', '/api/chat/calls', { device_id: deviceId, group_id: groupId }),
    /** B68.51 — answers a call that rings this device: Lens marks it answered and gives the device its token. Ended or
     * rung out: 410. */
    joinChatCall: (deviceId: string, callId: string) => deviceCall<ChatCallJoin>(deviceId, 'POST', `/api/chat/calls/${e(callId)}/join`, { device_id: deviceId }),
    /** B68.51 — ends a call: declined, or rung out on this phone. */
    endChatCall: (deviceId: string, callId: string) => deviceCall<ChatCall>(deviceId, 'POST', `/api/chat/calls/${e(callId)}/end`, { device_id: deviceId }),
    /** B68.51 — an iPhone's PushKit VoIP token, which its calls ring on; "" removes it. */
    setChatVoipToken: (deviceId: string, token: string) => deviceCall<{ has_token: boolean }>(deviceId, 'PUT', `/api/chat/devices/${e(deviceId)}/voip`, { token }),
    /** B68.51 — an Android phone's push token for its chat device (Lens B68.26), which its calls ring on; `off` keeps
     * new-message pushes off. */
    setChatDevicePush: (deviceId: string, platform: 'ios' | 'android', token: string, off: boolean) =>
      deviceCall<{ platform: string; has_token: boolean; on: boolean }>(deviceId, 'PUT', `/api/chat/devices/${e(deviceId)}/push`, { platform, token, off }),
    /** B68.19 — a Room, its members and who this workspace is in it. */
    room: (id: string) => call<RoomDetail>('GET', `/api/rooms/${e(id)}`),
    /** B68.44 — the rooms this workspace is in. */
    joinedRooms: async () => (await call<{ joined: RoomListed[] | null }>('GET', '/api/rooms')).joined ?? [],
    /** B68.44 — a Room's pot as one of its members reads it (Lens B68.41, BFF B68.45). */
    roomPot: (id: string) => call<RoomPotView>('GET', `/api/rooms/${e(id)}/pot`),
    /** B68.44 — the challenge an add to the pot is signed over: exactly pay-a-person's, over the same fields. */
    roomPotAddChallenge: (id: string, body: RoomPotAdd) =>
      call<{ challenge: string; allow_credentials: string[] | null }>('POST', `/api/rooms/${e(id)}/pot/add/challenge`, body),
    /** B68.44 — a member's add: a payment to the pot's owner into the room's wallet, recorded as their share. */
    addToRoomPot: (id: string, body: RoomPotAdd, assertion?: DeviceAssertion) =>
      call<{ payment: PersonPayment; split_line: string }>('POST', `/api/rooms/${e(id)}/pot/add`, assertion ? { ...body, assertion } : body),
    /** B68.44 — pays a person from the pot: the owner, or a member the owner lets spend, under the wallet's rules. */
    payFromRoomPot: (id: string, body: RoomPotPay) => call<PersonPayment>('POST', `/api/rooms/${e(id)}/pot/pay`, body),
    /** B68.46 — the challenge a gift drop is signed over (Lens B68.42): the group, the total, the currency, the shares and
     * the expiry, with the account, the note and the key. */
    giftDropChallenge: (group: string, draft: GiftDropDraft) =>
      call<{ challenge: string; allow_credentials: string[] | null }>('POST', `/api/chat/groups/${e(group)}/gifts/challenge`, draft),
    /** B68.46 — drops a gift in the group, signed once over its challenge. Nothing moves until a share is claimed. */
    dropGift: (group: string, draft: GiftDropDraft, assertion: DeviceAssertion) => call<GiftDrop>('POST', `/api/chat/groups/${e(group)}/gifts`, { ...draft, assertion }),
    /** B68.46 — a gift drop as Lens records it, for the card in the thread. */
    giftDrop: (id: string) => call<GiftDrop>('GET', `/api/chat/gifts/${e(id)}`),
    /** B68.46 — claims one share: a payment from the sender to this person. The claimer receives money, so nothing is signed. */
    claimGiftDrop: (id: string) => call<{ claim: GiftClaim; gift: GiftDrop }>('POST', `/api/chat/gifts/${e(id)}/claim`),
    /** B68.19 — a Room's tasks board. */
    roomTasks: async (id: string) => (await call<RoomTask[] | null>('GET', `/api/rooms/${e(id)}/tasks`)) ?? [],
    /** B68.19 — the payouts the workspace made or was paid, newest first. */
    earningsPayouts: async () => (await call<{ payouts: EarningsPayout[] | null }>('GET', '/api/money/earnings-payouts')).payouts ?? [],
    /** B68.16 — the newest page of an agent's thread, oldest first: its messages, requests, decisions and receipts (B68.4). */
    agentThread: (id: string) => call<ThreadTimeline>('GET', `/api/agents/${e(id)}/thread`),
    /** B68.16 — the owner writes to the agent; its reply lands in the thread later (B68.3). A message moves no money. */
    sendAgentMessage: (id: string, body: string, added?: { attachments: string[]; links: string[] }) =>
      call<ThreadMessage>('POST', `/api/agents/${e(id)}/messages`, added && added.attachments.length + added.links.length > 0 ? { body, ...added } : { body }),
    /** B69.30 — one photo or PDF for the agent's chat, as its bytes (Lens B69.5); its id goes with the message that sends it. */
    attachToAgent: async (id: string, bytes: Uint8Array<ArrayBuffer>) =>
      (await (await send('POST', `/api/agents/${e(id)}/attachments`, bytes, { Accept: 'application/json', 'Content-Type': 'application/octet-stream' })).json()) as ThreadAttachment,
    /** B69.30 — where a sent photo is read from, with this session's header, for an image to load. */
    attachmentSource: (id: string, attachment: string) => {
      const t = token()
      return { uri: `${baseUrl}/api/agents/${e(id)}/attachments/${e(attachment)}/file`, headers: t ? { Authorization: `Bearer ${t}` } : undefined }
    },
    /** B69.30 — every agent's plans (Lens B69.3). */
    plans: async () => (await call<{ plans: Plan[] | null }>('GET', '/api/plans')).plans ?? [],
    /** B69.30 — choose, shortlist or un-choose an item of a plan; Lens answers the plan as it is now. */
    setPlanItem: (plan: string, item: string, state: PlanItem['state']) => call<Plan>('PATCH', `/api/plans/${e(plan)}/items/${e(item)}`, { state }),
    /** B69.30 — two items of a plan side by side. */
    comparePlanItems: (plan: string, a: string, b: string) => call<PlanComparison>('GET', `/api/plans/${e(plan)}/compare?a=${e(a)}&b=${e(b)}`),
    /** B69.30 — a plan's live link, or null while it has none (Lens B69.4). */
    planShare: async (plan: string) => (await call<{ share: PlanShare | null }>('GET', `/api/plans/${e(plan)}/shares`)).share ?? null,
    /** B69.30 — switches the link on, or changes what its page shows; the token stays. */
    sharePlan: (plan: string, shows: PlanShareShows) => call<PlanShare>('POST', `/api/plans/${e(plan)}/shares`, shows),
    /** B69.30 — switches the link off: its page is gone. */
    unsharePlan: async (plan: string) => void (await send('DELETE', `/api/plans/${e(plan)}/shares`, undefined, { Accept: 'application/json' })),
    /** B69.35 — a plan's booked items with their booking codes and tickets (suite B69.33): the owner's only. */
    planBookings: async (plan: string) => (await call<{ bookings: PlanBooking[] | null }>('GET', `/api/plans/${e(plan)}/bookings`)).bookings ?? [],
    /** B69.35 — a ticket's file, in the type Lens read from its bytes. */
    ticketFile: async (plan: string, booking: string, ticket: string) => {
      const res = await send('GET', `/api/plans/${e(plan)}/bookings/${e(booking)}/tickets/${e(ticket)}`, undefined, { Accept: '*/*' })
      return { bytes: new Uint8Array(await res.arrayBuffer()), type: res.headers.get('Content-Type') ?? '' }
    },
    /** B69.35 — the workspace's travellers, masked (Lens B69.7). */
    travellers: async () => (await call<{ travellers: Traveller[] | null }>('GET', '/api/travellers')).travellers ?? [],
    /** B69.35 — keeps a traveller; Lens answers them masked. */
    addTraveller: (t: TravellerDetails) => call<Traveller>('POST', '/api/travellers', t),
    /** B69.35 — deletes a traveller and their details. */
    removeTraveller: async (id: string) => void (await send('DELETE', `/api/travellers/${e(id)}`, undefined, { Accept: 'application/json' })),
    /** B69.35 — "Who received them": each send of a traveller's details to a service. */
    travellerSends: async () => (await call<{ sends: TravellerSend[] | null }>('GET', '/api/traveller-sends')).sends ?? [],
    /** B69.35 — a challenge naming one traveller, for this phone's key to sign (Lens B69.48, through suite B69.50). */
    travellerShowChallenge: (id: string) => call<{ challenge: string }>('POST', `/api/travellers/${e(id)}/show/challenge`),
    /** B69.35 — that traveller's details, once, for a signature over their show challenge. */
    showTraveller: async (id: string, assertion: DeviceAssertion) =>
      (await call<{ traveller_id: string; details: TravellerDetails }>('POST', `/api/travellers/${e(id)}/show`, { assertion })).details,
    /** B69.31 — Lens's list of services (B69.1). */
    services: async () => (await call<{ services: ServiceProvider[] | null }>('GET', '/api/services')).services ?? [],
    /** B69.31 — an agent's connections in force. */
    agentServices: async (id: string) => (await call<{ agent_id: string; services: AgentService[] | null }>('GET', `/api/agents/${e(id)}/services`)).services ?? [],
    /** B69.31 — whether giving the agent exactly this widens what it holds there, and the challenge it is signed over. */
    serviceChallenge: (id: string, service: string, grant: ServiceGrant) => call<ServiceChallenge>('POST', `/api/agents/${e(id)}/services/${e(service)}/challenge`, grant),
    /** B69.31 — connect, widen or narrow; a widening carries this phone's signature over serviceChallenge's challenge. */
    connectService: (id: string, service: string, grant: ServiceGrant, assertion?: DeviceAssertion) =>
      call<AgentService>('PUT', `/api/agents/${e(id)}/services/${e(service)}/connection`, assertion ? { ...grant, assertion } : grant),
    /** B69.31 — disconnect, at once. */
    disconnectService: async (id: string, service: string) => void (await send('DELETE', `/api/agents/${e(id)}/services/${e(service)}/connection`, undefined, { Accept: 'application/json' })),
    /** B69.31 — "Tell me when" a service with no door yet opens. */
    tellMeWhen: (service: string) => call<ServiceProvider>('POST', `/api/services/${e(service)}/tell-me-when`),
    /** B69.38 — a shared plan as its link's page shows it, read with no session as anyone holding the link reads it;
     * null once the link is off, or was never a link. */
    publicPlan: async (token: string): Promise<PublicPlan | null> => {
      const path = `/api/public/plans/${e(token)}`
      const res = await fetchImpl(baseUrl + path, { method: 'GET', headers: { Accept: 'application/json' } })
      if (res.status === 404) return null
      if (!res.ok) throw new BffError(res.status, path, '')
      return (await res.json()) as PublicPlan
    },
    /** B69.46 — the owner answers one of the agent's questions with answer `answer` (from 0), once (Lens B69.44); the answer
     * reaches the agent as the owner's message. Answered already: 409. */
    answerQuestion: (id: string, question: string, answer: number) =>
      call<{ questions: ThreadQuestions; message: ThreadMessage }>('POST', `/api/agents/${e(id)}/questions/${e(question)}/answer`, { answer }),
    /** B68.16 — marks the agent's thread read for this person. */
    markAgentThreadRead: (id: string) => call<{ agent_id: string; read_at: string }>('POST', `/api/agents/${e(id)}/read`),
    helpChat: async () => (await call<{ messages: HelpMessage[] | null }>('GET', '/api/help/chat')).messages ?? [],
    /** Asks one question from `page`; answers the chat with the reply last. Past the day's questions: HelpLimitError. */
    askHelp: async (question: string, page: string) => (await call<{ messages: HelpMessage[] | null }>('POST', '/api/help/ask', { question, page })).messages ?? [],
    /** Files the chat so far in the help inbox, as Help's form does. */
    sendHelpToTeam: () => call<AccountRequest>('POST', '/api/help/team', {}),
    requestExport: async (id: number) => (await send('GET', `/api/workspace/requests/${id}/export`, undefined, { Accept: 'application/json' })).arrayBuffer(),
  }
}

export type BffClient = ReturnType<typeof createBffClient>

/** The answer in an OpenAI-shaped event stream, read whole; an error event is the refusal. */
export function answerOf(events: string): string {
  let text = ''
  for (const line of events.split('\n')) {
    const data = line.startsWith('data:') ? line.slice(5).trim() : ''
    if (data === '' || data === '[DONE]') continue
    const frame = JSON.parse(data) as { choices?: { delta?: { content?: string } }[]; error?: { message?: string } | string }
    if (frame.error) throw new BffError(400, '/api/ai/stream', typeof frame.error === 'string' ? frame.error : (frame.error.message ?? ''))
    text += frame.choices?.[0]?.delta?.content ?? ''
  }
  return text.trim()
}

/** 45000, USD → `$450.00`; 1250, GBP → `£12.50`; USDC counts six decimals, so 1,500,000 → `1.50 USDC`. */
export function formatMinor(minor: number, currency: string): string {
  if (currency === 'USDC') return `${(minor / 1_000_000).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 })} USDC`
  return (minor / 100).toLocaleString('en-US', { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

// B61.15 — Nick, 15 Nov: "get rid of the lxc at all for now ... it should only be in the actual account currency only."
// What Lens still counts in µLXC is written in the dollars it is worth at the peg, and never beside its LXC.

/** 900,000,000 µLXC at 0.1 USD per LXC → `$90.00`; `Reading…` while the peg is unread, as the phone says of any read. */
export function formatLXC(micros: number, peg: number | null): string {
  return writeLXC(micros, peg, Math.round)
}

/** B59.36 — a balance as formatLXC writes it, its dollars rounded down to the cent: 1,255,000 µLXC at 0.1 → `$0.12`. */
export function formatBalance(micros: number, peg: number | null): string {
  return writeLXC(micros, peg, Math.floor)
}

function writeLXC(micros: number, peg: number | null, toCents: (cents: number) => number): string {
  if (!peg) return 'Reading…'
  // Whole µUSD first, so 0.1's float error never pulls an exact cent down a cent.
  return formatMinor(toCents(Math.round(micros * peg) / 10_000), 'USD')
}

/** B61.15 — dollars typed, as the µLXC Lens counts at the peg: `12.34` at 0.1 → 123,400,000, which formatLXC writes back
 * as `$12.34`; null for anything that is not a positive amount with at most 2 decimals, and while the peg is unread. */
export function parseDollars(text: string, peg: number | null): number | null {
  const cents = parseMinor(text)
  if (cents === null || !peg) return null
  const micros = Math.round((cents * 10_000) / peg)
  return micros > 0 && Number.isSafeInteger(micros) ? micros : null
}

/** µLXC as the dollars to type in a field: 123,400,000 at 0.1 → `12.34`, 250,000,000 → `25`; empty for none. */
export function dollarsText(micros: number | undefined, peg: number | null): string {
  if (!micros || micros <= 0 || !peg) return ''
  return String(Math.round(Math.round(micros * peg) / 10_000) / 100)
}

/** `12.5` → 1250 minor units; null for anything that is not a positive amount with at most 2 decimals. */
export function parseMinor(text: string): number | null {
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text.trim())
  if (!m) return null
  const minor = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'))
  return minor > 0 && Number.isSafeInteger(minor) ? minor : null
}

/** B59.33 — "12.50" → 1250, or for USDC (six places) 12500000: a typed amount in the currency's minor units; null when
 * not positive. The web's Wallets reads amounts the same way (amountMinor in talyvor-suite Wallets.tsx). */
export function amountMinor(text: string, currency: string): number | null {
  const places = currency === 'USDC' ? 6 : 2
  const m = new RegExp(`^\\s*(\\d+)(?:\\.(\\d{1,${places}}))?\\s*$`).exec(text)
  if (m === null) return null
  const minor = Number(m[1]) * 10 ** places + Number((m[2] ?? '').padEnd(places, '0'))
  return Number.isSafeInteger(minor) && minor > 0 ? minor : null
}

/** What the owner can still spend: the workspace's balance less every approval still waiting. */
export function safeToSpend(book: AgentBook, approvals: AgentApproval[]): number {
  const held = approvals.filter((a) => a.status === 'pending').reduce((sum, a) => sum + a.amount_ulxc, 0)
  return Math.max(0, book.workspace_balance_ulxc - held)
}

/** The agent's rules as sentences a person reads; a zero limit or an empty list is no rule and says nothing. */
export function rulesInWords(r: AgentRules, peg: number | null = null): string[] {
  const out: string[] = []
  // B61.88 — each limit in the rules' own currency, as Lens holds it; rules Lens gives no currency, in dollars at the peg.
  const limit = (f: MinorLimit, words: (amount: string) => string) => {
    const v = r.currency ? (r[f] ?? 0) : (r[ULXC_OF[f]] ?? 0)
    if (v > 0) out.push(words(r.currency ? formatMinor(v, heldIn(r)) : formatLXC(v, peg)))
  }
  limit('max_per_payment_minor', (x) => `Spends at most ${x} on one request.`)
  limit('hourly_limit_minor', (x) => `Spends at most ${x} an hour.`)
  limit('daily_limit_minor', (x) => `Spends at most ${x} a day.`)
  limit('weekly_limit_minor', (x) => `Spends at most ${x} a week.`)
  limit('monthly_limit_minor', (x) => `Spends at most ${x} a month.`)
  limit('approval_above_minor', (x) => `Asks you first above ${x}.`)
  // B61.15: the requests-a-minute, model and provider rules are the parked gateway's, and are not drawn.
  if (r.allowed_payees?.length) out.push(`Pays only ${r.allowed_payees.length} named payee${r.allowed_payees.length === 1 ? '' : 's'}.`)
  if (r.blocked_payees?.length) out.push(`Never pays ${r.blocked_payees.length} blocked payee${r.blocked_payees.length === 1 ? '' : 's'}.`)
  if (r.active_from && r.active_until) out.push(`Works only from ${r.active_from} to ${r.active_until} (${r.timezone || 'UTC'}).`)
  return out.length ? out : ['No limits: it can spend everything it holds.']
}

// B61.88 — an agent's rules in the account's own currency, as the web's are (talyvor-suite rulesCurrency.ts, B61.87):
// Lens (B61.12) holds them in a currency, each amount limit in its minor units — pence, cents, and USDC to its six
// decimals. A save names the currency and every minor-unit limit and no µLXC limit, which Lens refuses on rules held in
// pounds or euros.

/** The currencies an agent's rules are held in, and the decimals of each one's minor units. */
export const RULES_DECIMALS: Readonly<Record<string, number>> = { GBP: 2, EUR: 2, USD: 2, USDC: 6 }

/** A currency in a sentence: "pounds". */
export const CURRENCY_WORDS: Readonly<Record<string, string>> = { GBP: 'pounds', EUR: 'euros', USD: 'dollars', USDC: 'USDC' }

/** The limits Lens holds in the rules' currency, as AgentRules names them. */
export type MinorLimit = 'max_per_payment_minor' | 'hourly_limit_minor' | 'daily_limit_minor' | 'weekly_limit_minor' | 'monthly_limit_minor' | 'approval_above_minor'

/** Each limit's µLXC form, which rules Lens gives no currency name alone: dollars at the peg. */
const ULXC_OF: Record<MinorLimit, 'max_per_request_ulxc' | 'hourly_limit_ulxc' | 'daily_limit_ulxc' | 'weekly_limit_ulxc' | 'monthly_limit_ulxc' | 'approval_above_ulxc'> = {
  max_per_payment_minor: 'max_per_request_ulxc',
  hourly_limit_minor: 'hourly_limit_ulxc',
  daily_limit_minor: 'daily_limit_ulxc',
  weekly_limit_minor: 'weekly_limit_ulxc',
  monthly_limit_minor: 'monthly_limit_ulxc',
  approval_above_minor: 'approval_above_ulxc',
}

/** The currency the rules are held in: dollars for rules Lens has not given one. */
export const heldIn = (r: Pick<AgentRules, 'currency'>): string => (r.currency && RULES_DECIMALS[r.currency] !== undefined ? r.currency : 'USD')

/** The currency of the agent's own account: USDC for a crypto agent, its fiat currency otherwise; null when Lens does not say. */
export function agentCurrency(a: Pick<Agent, 'wallet_kind' | 'fiat_currency'>): string | null {
  if (a.wallet_kind === 'crypto') return 'USDC'
  return a.fiat_currency && RULES_DECIMALS[a.fiat_currency] !== undefined ? a.fiat_currency : null
}

/** A limit as the rules hold it, in their own currency's minor units: from the µLXC form, cents at the peg, when Lens
 * names no currency, as Lens moves them (never below a cent for a limit there is). */
export function heldMinor(r: AgentRules, f: MinorLimit, peg: number): number {
  if (r.currency) return r[f] ?? 0
  const ulxc = r[ULXC_OF[f]] ?? 0
  return ulxc > 0 ? Math.max(Math.floor((ulxc * peg) / 10_000), 1) : 0
}

/** An amount typed in currency → its minor units, exact: `12.50` GBP → 1250, `0.000001` USDC → 1. Empty is 0 (no limit);
 * null for anything that is not an amount, or has more decimals than the currency's minor units. A leading £, € or $
 * and thousands commas are allowed. */
export function parseRuleAmount(text: string, currency: string): number | null {
  const places = RULES_DECIMALS[currency]
  if (places === undefined) return null
  const t = text.trim().replace(/^[£€$]/, '').replace(/,/g, '')
  if (t === '') return 0
  const m = /^(\d+)(?:\.(\d+))?$/.exec(t)
  if (!m || (m[2] ?? '').length > places) return null
  const minor = Number(m[1]) * 10 ** places + Number((m[2] ?? '').padEnd(places, '0') || '0')
  return Number.isSafeInteger(minor) ? minor : null
}

/** Minor units → the text a field shows for them, `12.5`; empty for none. Every minor unit kept, so it reads back exact. */
export function ruleAmountText(minor: number, currency: string): string {
  const places = RULES_DECIMALS[currency] ?? 2
  if (!(minor > 0)) return ''
  const whole = Math.floor(minor / 10 ** places)
  const part = String(minor % 10 ** places).padStart(places, '0').replace(/0+$/, '')
  return part === '' ? String(whole) : `${whole}.${part}`
}

/** What one unit of each currency is worth in euros' terms: units per euro, from the day's rates. */
function perEuro(currency: string, fx: FXRates): number | null {
  if (currency === 'EUR') return 1
  if (currency === 'GBP') return fx.gbp_per_eur
  if (currency === 'USD' || currency === 'USDC') return fx.usd_per_eur
  return null
}

/** Minor units of from in to's minor units, rounded down: dollars and USDC by their decimals with no rate, as Lens does;
 * pounds and euros at the day's rate. Null while a rate it needs is unknown. */
export function convertDown(minor: number, from: string, to: string, fx: FXRates | null): number | null {
  const [df, dt] = [RULES_DECIMALS[from], RULES_DECIMALS[to]]
  if (df === undefined || dt === undefined) return null
  if (minor <= 0) return 0
  const dollars = (c: string) => c === 'USD' || c === 'USDC'
  if (from === to || (dollars(from) && dollars(to))) return dt >= df ? minor * 10 ** (dt - df) : Math.floor(minor / 10 ** (df - dt))
  if (!fx) return null
  const [pf, pt] = [perEuro(from, fx), perEuro(to, fx)]
  if (!pf || !pt || !(pf > 0) || !(pt > 0)) return null
  // A hair over the float's own error, so 1250 × an exact rate never lands one below its whole.
  return Math.floor((minor / 10 ** df) * (pt / pf) * 10 ** dt + 1e-9)
}

/** The rules as a save names them: every rule as read, in currency with each limit in its minor units (limits; the
 * held ones when none are given), and no µLXC limit. */
export function rulesSave(r: AgentRules, peg: number, currency = heldIn(r), limits?: Record<MinorLimit, number>): AgentRulesSave {
  const out: AgentRules = { ...r }
  for (const f of Object.values(ULXC_OF)) delete (out as Partial<AgentRules>)[f]
  // B61.120 — the merchant categories go only in a save that changes them (merchantsSave); absent, Lens keeps them.
  delete out.allowed_merchant_categories
  delete out.blocked_merchant_categories
  const minor = (f: MinorLimit) => limits?.[f] ?? heldMinor(r, f, peg)
  return {
    ...out,
    currency,
    max_per_payment_minor: minor('max_per_payment_minor'),
    hourly_limit_minor: minor('hourly_limit_minor'),
    daily_limit_minor: minor('daily_limit_minor'),
    weekly_limit_minor: minor('weekly_limit_minor'),
    monthly_limit_minor: minor('monthly_limit_minor'),
    approval_above_minor: minor('approval_above_minor'),
  }
}

// B61.120 — the merchant categories an agent's rules name, as Lens's economy.MerchantCategories (B61.43) lists them, in
// its order, with the web's words (talyvor-suite merchantCategories.ts, B61.64). Lens also takes a four-digit merchant
// category code, which a summary names as its code.

export const MERCHANT_CATEGORIES = [
  { id: 'software', name: 'Software' },
  { id: 'hosting', name: 'Hosting' },
  { id: 'freight', name: 'Freight' },
  { id: 'advertising', name: 'Advertising' },
  { id: 'travel', name: 'Travel' },
  { id: 'telecoms', name: 'Telecoms' },
  { id: 'gambling', name: 'Gambling' },
] as const

/** A category's name, or "Code 5734" for a merchant category code. */
export function merchantCategoryName(id: string): string {
  return MERCHANT_CATEGORIES.find((c) => c.id === id)?.name ?? `Code ${id}`
}

/** The chosen categories in words and in the list's order: "Software, hosting, freight"; "" for none. */
export function merchantCategoriesText(ids: readonly string[]): string {
  const at = (id: string) => {
    const i = MERCHANT_CATEGORIES.findIndex((c) => c.id === id)
    return i < 0 ? MERCHANT_CATEGORIES.length : i
  }
  const names = [...ids].sort((a, b) => at(a) - at(b)).map(merchantCategoryName)
  return names.map((n, i) => (i === 0 ? n : n.toLowerCase())).join(', ')
}

/** The Merchants and categories row's summary: the categories it may pay in, "Any merchant" when none, and those it never may. */
export function merchantsSummary(r: Pick<AgentRules, 'allowed_merchant_categories' | 'blocked_merchant_categories'>): string {
  const allowed = r.allowed_merchant_categories?.length ? merchantCategoriesText(r.allowed_merchant_categories) : 'Any merchant'
  const blocked = r.blocked_merchant_categories ?? []
  return blocked.length ? `${allowed}. Never ${merchantCategoriesText(blocked).toLowerCase()}` : allowed
}

/** The save of `allowed` as the categories it may pay in: allowing one takes it off the blocked list. Null when nothing changed. */
export function merchantsSave(r: AgentRules, peg: number, allowed: string[]): AgentRulesSave | null {
  const blocked = (r.blocked_merchant_categories ?? []).filter((b) => !allowed.includes(b))
  const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x))
  if (same(allowed, r.allowed_merchant_categories ?? []) && same(blocked, r.blocked_merchant_categories ?? [])) return null
  return { ...rulesSave(r, peg), allowed_merchant_categories: allowed, blocked_merchant_categories: blocked }
}

/** Each capability's label, by key, from the workspace's capabilities; one without a label is left out. */
export function workspaceLabels(caps: WalletCapability[] | null): Record<string, string> {
  return Object.fromEntries((caps ?? []).flatMap((c) => (c.label ? [[c.capability, c.label]] : [])))
}

/** Live only when Lens says live for every key; Sandbox when each is live or sandbox and one is sandbox; null while the
 * labels are unread, or when a key has no label or an answer that is neither, because a label not backed is worse than none. */
export function labelOf(labels: Record<string, string> | undefined, keys: readonly string[]): 'live' | 'sandbox' | null {
  const states = keys.map((k) => labels?.[k])
  if (!states.length || states.some((l) => l !== 'live' && l !== 'sandbox')) return null
  return states.every((l) => l === 'live') ? 'live' : 'sandbox'
}

/** Why a write did not happen, in Lens's words where it gave some. */
export function refusalText(err: unknown): string {
  if (err instanceof BffError && err.status === 401) return 'Nothing changed. Sign in again.'
  if (err instanceof BffError && err.status < 500 && err.sentence) {
    const s = err.sentence.replace(/^economy: /, '')
    return `${s.charAt(0).toUpperCase()}${s.slice(1)}${s.endsWith('.') ? '' : '.'}`
  }
  return 'Nothing changed. You can try again.'
}
