// Local-dev sample chats for the design; index.jsx only uses them under import.meta.env.DEV.
import type { Convo, Message } from "./MessagesParts";

const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60000).toISOString();
const row = (id: string, channel: Convo["channel"], name: string, last_body: string, mins: number, unread_count: number, assignee_name: string | null): Convo =>
  ({ id: `sample-${id}`, channel, name, customer_id: null, status: "open", unread_count, last_message_at: at(mins), last_body, came_from: null, assignee_name });

export const SAMPLE_ROWS: Convo[] = [
  row("1", "marketplace", "Sabin Yadav", "Can I book a 60 min deep tissue tomorrow at 4pm?", 2, 2, "Tara G."),
  row("2", "website", "Jamuna Silwal", "Do you have a couple package for Saturday?", 60, 1, "Sami R."),
  row("3", "instagram", "Vivan Roy", "Thanks! See you at 11.", 180, 0, "Tara G."),
  row("4", "facebook", "Aasha Sah", "I want to move my booking to Friday.", 1440, 0, "Sami R."),
  row("5", "whatsapp", "Kamal Yadav", "Is the Patan branch open on Sunday?", 2880, 0, null),
];

export const SAMPLE_MESSAGES: Record<string, Message[]> = Object.fromEntries(SAMPLE_ROWS.map((r) => [r.id, [{ id: `${r.id}-m`, direction: "in", body: r.last_body || "", status: "received", created_at: r.last_message_at }]]));
