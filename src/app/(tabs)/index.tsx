import { type ChatPerson } from "@talyvor/bff-client";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { useAccount } from "@/account";
import { type PaidRecord, paymentRecords } from "@/chat-money";
import {
  CHAT_FILTERS,
  ChatList,
  ChatSearch,
  MoneyStrip,
  NewSheet,
  RoundButton,
  type ChatFilter,
} from "@/components/chat-list";
import { HOME_MONEY } from "@/components/home";
import { DecidedApprovals } from "@/components/approval-card";
import { KeyEnrolmentCards } from "@/components/key-enrolment-cards";
import { KeyRecoveryCard } from "@/components/key-recovery-card";
import {
  MoneyLabel,
  paymentRequestCapabilities,
} from "@/components/money-label";
import { PhoneKeyCard } from "@/components/phone-key-card";
import {
  PreparedPaymentCard,
  decidedPrepared,
  pendingPrepared,
} from "@/components/prepared-payment-card";
import {
  EveryAgentPausedStrip,
  StartEveryAgentSheet,
  useSigns,
} from "@/components/start-every-agent";
import { LoadState, Screen, useLoad } from "@/components/ui";
import {
  catchUpPersonChats,
  type PersonChatSummary,
  personChatSummaries,
} from "@/person-chat";
import { personRows, withPeople, type PersonChatRow } from "@/person-rows";
import { useSession } from "@/session";
import { fonts, useTheme } from "@/theme";
import { setWaiting } from "@/waiting";

/** B68.15 — Chats, the first screen after the passcode, drawn as the chat list (CHAT-DESIGN.md section 2, its Phase 1
 * form): the header (Chats, Sandbox, Search, New), the money strip (your total, which opens Money, and Pay), the filters
 * All, Agents and Rooms, and one frosted card of rows from /api/chats, Talyvor Help last. An agent's request waiting
 * is its row's "Needs your yes", first in the list; its row opens the agent's page, where the request is approved,
 * until B68.16 draws its chat. A payment an assistant prepared, a key asking to join and a recovery have no row, so
 * they stay above the list, and what was decided and this phone's key stay under it. A link to Agents opens the Agents filter (B68.14).
 * B68.72 — screen 23: Pause every agent has a second door here, beside Search, for an account with an agent; while every
 * agent is paused it starts them again, and a strip above the list says they are paused, read from the book as Money reads it.
 * B68.34 — people's chats among the rows and the People filter: each of the person's contacts, its line and unread count
 * read on this phone from the chat it decrypted (person-rows.ts), drawn at once from what the phone holds and again once
 * the phone has read what is new. New gains New chat and Scan a code. */
export default function ChatsScreen() {
  const { c } = useTheme();
  const { client } = useSession();
  const { shows } = useAccount(client);
  // B57.69 — a key_enrolment push names the waiting key whose sheet opens.
  const params = useLocalSearchParams<{
    filter?: string;
    enrolment?: string;
  }>();
  // The filter a link asked for, until you pick another; a new link asks again.
  const asked: ChatFilter =
    params.filter === "people" ||
    params.filter === "agents" ||
    params.filter === "rooms"
      ? params.filter
      : "all";
  const [picked, setPicked] = useState<{
    asked: ChatFilter;
    filter: ChatFilter;
  }>({ asked, filter: asked });
  const filter = picked.asked === asked ? picked.filter : asked;
  const setFilter = (f: ChatFilter) => setPicked({ asked, filter: f });
  const [search, setSearch] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const load = useCallback(async () => {
    const [chats, accounts, prepared, book, approvals, preparedDecided] =
      await Promise.all([
        client.chats(),
        // The list never waits on the balances: a failed read draws the total as nothing held.
        client.moneyAccounts().catch(() => ({ accounts: [] })),
        pendingPrepared(client),
        // Nor on what was decided: a failed read leaves Decided off.
        client.book().catch(() => null),
        client.approvals().catch(() => null),
        decidedPrepared(client).catch(() => []),
      ]);
    const decided = (approvals?.approvals ?? []).filter(
      (a) => a.status !== "pending",
    );
    return {
      chats,
      accounts: accounts.accounts ?? [],
      prepared,
      agents: book?.agents ?? [],
      allPaused: !!book?.all_paused_at,
      decided,
      preparedDecided,
    };
  }, [client]);
  const { data, error, loading, reload } = useLoad(load);
  // People's chats never hold up the list: no contacts, or a chat that can't be read, draws no person's row.
  const [contacts, setContacts] = useState<ChatPerson[] | null>(null);
  const [people, setPeople] = useState<PersonChatRow[]>([]);
  const readPeople = useCallback(async () => {
    const got = (await client.chatContacts().catch(() => null))?.contacts ?? [];
    setContacts(got);
    const draw = async () => {
      const chats: Record<string, PersonChatSummary> =
        await personChatSummaries().catch(() => ({}));
      // A payment's record is looked up chat by chat: a line's key names it only within its own chat.
      const paid: Record<string, PaidRecord | undefined> = {};
      for (const p of got) {
        const last = chats[p.id]?.last;
        if (last?.said.t === "paid")
          paid[p.id] = (
            await paymentRecords(client, [last]).catch(
              (): Record<string, PaidRecord> => ({}),
            )
          )[last.key];
      }
      setPeople(personRows(got, chats, paid));
    };
    await draw();
    if (got.length) {
      await catchUpPersonChats(
        client,
        got.map((p) => p.id),
      ).catch(() => undefined);
      await draw();
    }
  }, [client]);
  useEffect(() => {
    const first = setTimeout(() => void readPeople(), 0);
    return () => clearTimeout(first);
  }, [readPeople]);
  // Back from a sheet over the list (Pause every agent, an agent's chat), the list reads again: what was paused or
  // started there shows here. The first focus is the first read's.
  const focused = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (focused.current) {
        reload();
        void readPeople();
      }
      focused.current = true;
    }, [reload, readPeople]),
  );
  const signs = useSigns();
  const [starting, setStarting] = useState(false);
  const hasAgents = !!data?.agents.some((a) => !a.archived_at);
  const allPaused = hasAgents && !!data?.allPaused;
  const waiting = data
    ? data.chats.reduce((n, r) => n + r.waiting, 0) + data.prepared.length
    : 0;
  useEffect(() => {
    if (data) setWaiting(waiting);
  }, [data, waiting]);
  const capabilities = [
    ...new Set([
      ...HOME_MONEY,
      ...paymentRequestCapabilities(data?.prepared ?? []),
    ]),
  ];
  const all = filter === "all";

  return (
    <Screen
      onRefresh={() => {
        reload();
        void readPeople();
      }}
      refreshing={loading && !!data}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          minHeight: 56,
        }}
      >
        <Text
          accessibilityRole="header"
          style={{
            flex: 1,
            fontFamily: fonts.display,
            fontSize: 26,
            letterSpacing: -0.4,
            color: c.ink,
          }}
        >
          Chats
        </Text>
        <View style={{ justifyContent: "center" }}>
          <MoneyLabel capability={capabilities} />
        </View>
        {hasAgents ? (
          allPaused ? (
            <RoundButton
              icon="play"
              label="Start every agent again"
              onPress={() => setStarting(true)}
            />
          ) : (
            <RoundButton
              icon="pause"
              label="Pause every agent"
              onPress={() => router.push("/pause-all")}
            />
          )
        ) : null}
        <RoundButton
          icon="search"
          label="Search chats"
          onPress={() => setSearch((s) => (s === null ? "" : null))}
        />
        <RoundButton icon="plus" label="New" onPress={() => setMaking(true)} />
      </View>
      {search !== null ? (
        <ChatSearch value={search} onChange={setSearch} />
      ) : null}
      {data && shows ? (
        <MoneyStrip shows={shows} accounts={data.accounts} />
      ) : null}
      {/* A recovery of this account's key started without the code is said on the first screen too, not only on Money. */}
      <KeyRecoveryCard />
      <Filters on={filter} onPick={setFilter} />
      {allPaused ? (
        <EveryAgentPausedStrip
          signs={signs}
          onSheet={() => setStarting(true)}
          onStarted={reload}
        />
      ) : null}
      {/* Mounted on every filter, so the count of keys waiting and a push's sheet do not wait for All. */}
      <View style={all ? undefined : { display: "none" }}>
        <KeyEnrolmentCards
          onWaiting={() => undefined}
          open={params.enrolment}
        />
      </View>
      {all
        ? data?.prepared.map((r) => (
            <PreparedPaymentCard key={r.id} request={r} label={false} />
          ))
        : null}
      <LoadState loading={loading && !data} error={error} />
      {data ? (
        <ChatList
          rows={withPeople(data.chats, people)}
          filter={filter}
          search={search ?? ""}
        />
      ) : null}
      {/* What was decided stays a record under the list until each decision is drawn in its agent's chat (B68.16). */}
      {all && !search && data ? (
        <DecidedApprovals
          decided={data.decided}
          agents={data.agents}
          prepared={data.preparedDecided}
        />
      ) : null}
      {all && !search ? <PhoneKeyCard /> : null}
      <NewSheet
        open={making}
        onClose={() => setMaking(false)}
        people={contacts}
      />
      <StartEveryAgentSheet
        visible={starting}
        signs={signs}
        onClose={() => setStarting(false)}
        onStarted={() => {
          setStarting(false);
          reload();
        }}
      />
    </Screen>
  );
}

/** The filters, one row of 44-high pills: the one you are on in ink, the others glass. */
function Filters({
  on,
  onPick,
}: {
  on: ChatFilter;
  onPick: (f: ChatFilter) => void;
}) {
  const { c } = useTheme();
  return (
    <View accessibilityRole="tablist" style={{ flexDirection: "row", gap: 8 }}>
      {CHAT_FILTERS.map((f) => {
        const selected = f.id === on;
        return (
          <Pressable
            key={f.id}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={f.label}
            onPress={() => onPick(f.id)}
            style={{
              height: 44,
              paddingHorizontal: 18,
              borderRadius: 22,
              justifyContent: "center",
              backgroundColor: selected ? c.ink : c.card,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: selected ? c.ink : c.line,
            }}
          >
            <Text
              style={{
                fontFamily: fonts.uiBold,
                fontSize: 15,
                color: selected ? c.page : c.ink,
              }}
            >
              {f.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
