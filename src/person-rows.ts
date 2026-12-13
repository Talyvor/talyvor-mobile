import {
  formatMinor,
  type ChatPerson,
  type ChatRow,
} from "@talyvor/bff-client";

import type { PaidRecord } from "./chat-money";
import type { IconName } from "./components/icon";
import type { Line, PersonChatSummary } from "./person-chat";

// B68.34 — people in the chat list (CHAT-DESIGN.md section 2). Lens's /api/chats has agents, Rooms and Talyvor Help; a
// person's chat is end to end encrypted, so its row is made on the phone: the person's name from their contacts, and
// the second line and the unread count from the chat this phone decrypted and holds (person-chat.ts).

// Said as the chat itself says them (components/person-thread.tsx), which the list doesn't load: it plays voice notes.
const firstName = (name: string) => name.split(/\s+/)[0] || name;
const minutes = (ms: number) => {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** A person's row in the chat list. */
export type PersonChatRow = {
  kind: "person";
  id: string;
  name: string;
  handle: string;
  preview: string;
  icon: IconName | null;
  at: string | null;
  waiting: 0;
  unread: number;
};

/** Any row of the chat list: Lens's, or a person's made on the phone. */
export type ListRow = ChatRow | PersonChatRow;

/** What a person's row says on its second line, and its icon (section 2's table). A payment is said from Lens's record
 * of it; until that is read, the line says only that there was one. */
export function personPreview(
  line: Line,
  name: string,
  paid?: PaidRecord,
): { words: string; icon: IconName | null } {
  const mine = line.from === "me";
  const s = line.said;
  switch (s.t) {
    case "text":
      return {
        words: s.words.replace(/\s+/g, " ").trim(),
        icon: mine ? "ticks" : null,
      };
    case "photo":
      return { words: "Photo", icon: "image" };
    case "voice":
      return { words: `Voice note · ${minutes(s.ms)}`, icon: "mic" };
    case "file":
      return { words: s.name, icon: "doc" };
    case "paid": {
      if (!paid) return { words: "Payment", icon: mine ? "send" : "arrowDown" };
      const amount = formatMinor(
        Math.abs(paid.line.amount_minor),
        paid.currency,
      );
      return mine
        ? { words: `You sent ${amount}`, icon: "send" }
        : { words: `${firstName(name)} sent you ${amount}`, icon: "arrowDown" };
    }
    case "ask": {
      const amount = formatMinor(s.amount_minor, s.currency);
      return mine
        ? { words: `You asked for ${amount}`, icon: "send" }
        : {
            words: `${firstName(name)} asked for ${amount}`,
            icon: "arrowDown",
          };
    }
    case "decline":
      return {
        words: mine ? "You declined" : `${firstName(name)} declined`,
        icon: null,
      };
    default:
      return { words: "", icon: null };
  }
}

/** One row for each of the person's contacts: a chat this phone holds says its last line, one it doesn't yet holds
 * their handle. Whom they blocked, and asks not yet answered, have no row. paid is Lens's record of the payment a
 * chat's last line names, by person. */
export function personRows(
  contacts: readonly ChatPerson[],
  chats: Record<string, PersonChatSummary>,
  paid: Record<string, PaidRecord | undefined> = {},
): PersonChatRow[] {
  return contacts.map((p) => {
    const name = p.name || p.handle;
    const chat = chats[p.id];
    const last = chat?.last;
    const said = last
      ? personPreview(last, name, paid[p.id])
      : { words: `@${p.handle}`, icon: null };
    return {
      kind: "person",
      id: p.id,
      name,
      handle: p.handle,
      preview: said.words,
      icon: said.icon,
      at: last?.at ?? null,
      waiting: 0,
      unread: chat?.unread ?? 0,
    };
  });
}

/** Lens's rows with the people's in, in section 2's order: requests waiting first (Lens's own order), then the newest,
 * Talyvor Help last. A person's chat with nothing in it yet comes after every chat that has. */
export function withPeople(
  rows: readonly ChatRow[],
  people: readonly PersonChatRow[],
): ListRow[] {
  const time = (r: ListRow) => (r.at ? Date.parse(r.at) : -Infinity);
  const waiting = rows.filter((r) => r.waiting > 0);
  const help = rows.filter((r) => r.kind === "help");
  const rest: ListRow[] = rows.filter(
    (r) => r.waiting === 0 && r.kind !== "help",
  );
  // Lens's rows keep the order Lens gave them; each person's row, newest first, goes before the first of them it is newer
  // than, so the people stay newest first among themselves.
  const out: ListRow[] = [...rest];
  for (const p of [...people].sort((a, b) => time(b) - time(a))) {
    const i = out.findIndex((r) => r.kind !== "person" && time(r) < time(p));
    if (i < 0) out.push(p);
    else out.splice(i, 0, p);
  }
  return [...waiting, ...out, ...help];
}
