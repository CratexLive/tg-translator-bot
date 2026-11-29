import crypto from "node:crypto";

const DATA_URLS = [
  "https://sonujson-v6.pages.dev/Data/events/allinone.json",
  "https://raw.githubusercontent.com/sm-monirulislam/Upcoming-and-Live-Sports-Data/main/Sports_data.json"
];

const BASE_WATCH_URL = "https://footxcrate.pages.dev/45#watch";
const BOT_DISPLAY_NAME = "CXC STREAM HELPER";

const REQUIRED_CHANNELS = [
  {
    id: String(process.env.CRICXCRATE_CHANNEL_ID || "-1003215553013").trim(),
    url: String(process.env.CRICXCRATE_CHANNEL_URL || "https://t.me/+vjCGYgxHRMhhNGI1").trim(),
    label: "CRICXCRATE"
  },
  {
    id: String(process.env.FOOTBALL_CHANNEL_ID || "-1003973221958").trim(),
    url: String(process.env.FOOTBALL_CHANNEL_URL || "https://t.me/+URLJF2-HXW44ZWU1").trim(),
    label: "FOOT X CRATE"
  }
];

const BOT_TOKEN = String(process.env.BOT_TOKEN || "").trim();
const WEBHOOK_SECRET = String(process.env.WEBHOOK_SECRET || "").trim();

function parseDate(value) {
  if (!value) return new Date(Date.now() + 3600000);
  let s = String(value).trim();
  if (!s || s === "null" || s === "undefined") return new Date(Date.now() + 3600000);

  const ist = /\bIST\b/i.test(s);
  if (ist) s = s.replace(/\s*IST\s*$/i, "").trim();

  const m1 = s.match(/^(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})[T\s](\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (m1) {
    const [, y, mo, d, h, mi, se = "00"] = m1;
    const dt = new Date(
      `${y}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}T${h.padStart(2, "0")}:${mi}:${se}${ist ? "+05:30" : "Z"}`
    );
    if (!isNaN(dt.getTime())) return dt;
  }

  const m2 = s.match(/^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2}):(\d{2})/);
  if (m2) {
    const [, d, mo, y, h, mi, se] = m2;
    const dt = new Date(`${y}-${mo}-${d}T${h}:${mi}:${se}Z`);
    if (!isNaN(dt.getTime())) return dt;
  }

  const dt = new Date(s);
  return isNaN(dt.getTime()) ? new Date(Date.now() + 3600000) : dt;
}

function getEventStatus(event, now = Date.now()) {
  if (now < event.st.getTime()) return "soon";
  if (now <= event.en.getTime()) return "live";
  return "done";
}

function buildStreamId(channelName) {
  return String(channelName || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "_");
}

function buildWatchUrl(eventId, streamId) {
  return `${BASE_WATCH_URL}?id=${encodeURIComponent(eventId)}&stream_id=${encodeURIComponent(streamId)}`;
}

async function fetchJson(url) {
  try {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) return null;
    const text = await res.text();
    if (!text || text.trim().startsWith("<")) return null;
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function parseEventsFromPayload(data) {
  const list = Array.isArray(data)
    ? data
    : Array.isArray(data?.events)
    ? data.events
    : Array.isArray(data?.matches)
    ? data.matches
    : Object.values(data || {});

  if (!Array.isArray(list)) return [];

  const events = [];
  for (const item of list) {
    try {
      if (!item || typeof item !== "object") continue;

      const info = item.event || item.eventInfo || item.matchInfo || item;
      const st = parseDate(info.startTimeIST || info.startTime || item.startTime || item.time);
      let en = parseDate(info.endTimeIST || info.endTime || item.endTime);
      if (!en || en <= st) en = new Date(st.getTime() + 3 * 3600000);

      const seenLinks = new Set();
      const streams = [];
      const rawStreams = Array.isArray(item.streams)
        ? item.streams
        : Array.isArray(info.streams)
        ? info.streams
        : [];

      rawStreams.forEach((s, idx) => {
        if (!s || typeof s !== "object") return;
        const link = String(s.stream_url || s.link || s.url || s.src || "").split("|")[0].trim();
        if (!/^https?:\/\//i.test(link) || seenLinks.has(link)) return;
        seenLinks.add(link);

        const title = String(s.channel_name || s.title || s.name || `Stream ${idx + 1}`).trim();
        const id = buildStreamId(title);
        streams.push({ id, title, link });
      });

      const teamA = String(info.teamA || info.home || item.homeTeam || item.title || "Match").trim();
      const teamB = String(info.teamB || info.away || item.awayTeam || "").trim();
      const matchTitle = String(
        item.title ||
          item.event_name ||
          (teamA && teamB ? `${teamA} vs ${teamB}` : info.eventName || item.name || "Match")
      ).trim();

      const eventId = String(item.id || matchTitle.toLowerCase().replace(/[^a-z0-9]/g, ""));

      events.push({
        id: eventId,
        title: matchTitle,
        sport: String(item.Category || item.sport || info.category || info.name || item.cat || "Other").trim(),
        comp: String(info.type || info.eventName || item.title || item.tournament || "").trim(),
        a: teamA,
        b: teamB,
        st,
        en,
        streams
      });
    } catch {
      continue;
    }
  }

  return events;
}

async function loadMergedEvents() {
  const payloads = await Promise.all(DATA_URLS.map(fetchJson));
  let allEvents = [];
  for (const payload of payloads) {
    if (payload) allEvents = allEvents.concat(parseEventsFromPayload(payload));
  }

  const merged = new Map();
  for (const ev of allEvents) {
    const mergeKey = ev.a && ev.b ? `${ev.a.toLowerCase()}_vs_${ev.b.toLowerCase()}` : ev.title.toLowerCase();
    if (merged.has(mergeKey)) {
      const existing = merged.get(mergeKey);
      for (const st of ev.streams) {
        if (!existing.streams.some((item) => item.link === st.link)) {
          existing.streams.push(st);
        }
      }
    } else {
      merged.set(mergeKey, { ...ev, streams: [...ev.streams] });
    }
  }

  const order = { live: 0, soon: 1, done: 2 };
  const now = Date.now();
  return Array.from(merged.values()).sort((a, b) => {
    const diff = order[getEventStatus(a, now)] - order[getEventStatus(b, now)];
    return diff || a.st.getTime() - b.st.getTime();
  });
}

function formatMatchStreamsMessage(ev) {
  if (!Array.isArray(ev.streams) || ev.streams.length === 0) {
    return `${ev.title}\n\nNo streams available\n\nOPEN IN CHROME BROWSER`;
  }

  const lines = [ev.title, ""];
  for (const stream of ev.streams) {
    lines.push(stream.title);
    lines.push(buildWatchUrl(ev.id, stream.id));
    lines.push("");
  }
  lines.push("OPEN IN CHROME BROWSER");
  return lines.join("\n");
}

function findMatchingEvents(events, query) {
  const q = String(query || "").toLowerCase().trim();
  if (!q) return [];
  return events.filter((ev) =>
    [ev.title, ev.a, ev.b, ev.comp, ev.sport, ev.id].some((field) =>
      String(field || "").toLowerCase().includes(q)
    )
  );
}

async function telegramApi(method, body) {
  if (!BOT_TOKEN) return null;
  const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  return res.json().catch(() => null);
}

async function isUserJoinedRequiredChannels(userId) {
  for (const ch of REQUIRED_CHANNELS) {
    if (!ch.id) continue;
    const data = await telegramApi("getChatMember", { chat_id: ch.id, user_id: userId });
    const status = data?.result?.status;
    if (!status || !["member", "administrator", "creator"].includes(status)) {
      return false;
    }
  }
  return true;
}

async function sendJoinPrompt(chatId, replyToMessageId = null) {
  const buttons = REQUIRED_CHANNELS.filter((c) => c.url).map((c) => [
    { text: `JOIN ${c.label}`, url: c.url }
  ]);
  buttons.push([{ text: "CHECK JOINED", callback_data: "check_joined" }]);

  const payload = {
    chat_id: chatId,
    text: `${BOT_DISPLAY_NAME}\n\nJoin required channels first to get match links:`,
    reply_markup: { inline_keyboard: buttons }
  };
  if (replyToMessageId) payload.reply_to_message_id = replyToMessageId;
  await telegramApi("sendMessage", payload);
}

async function sendMessage(chatId, text, replyToMessageId = null) {
  const payload = {
    chat_id: chatId,
    text,
    disable_web_page_preview: true
  };
  if (replyToMessageId) payload.reply_to_message_id = replyToMessageId;
  await telegramApi("sendMessage", payload);
}

function verifySecret(req) {
  if (!WEBHOOK_SECRET) return true;
  const header = req.headers["x-telegram-bot-api-secret-token"];
  return typeof header === "string" &&
    header.length === WEBHOOK_SECRET.length &&
    crypto.timingSafeEqual(Buffer.from(header), Buffer.from(WEBHOOK_SECRET));
}

export default async function handler(req, res) {
  if (req.method === "GET") {
    return res.status(200).send("OK");
  }
  if (req.method !== "POST") {
    return res.status(405).send("Method Not Allowed");
  }
  if (!verifySecret(req)) {
    return res.status(401).send("Unauthorized");
  }

  const update = req.body || {};

  if (update.callback_query) {
    const cq = update.callback_query;
    const chatId = cq.message?.chat?.id;
    const userId = cq.from?.id;
    if (cq.data === "check_joined" && chatId && userId) {
      const joined = await isUserJoinedRequiredChannels(userId);
      await telegramApi("answerCallbackQuery", {
        callback_query_id: cq.id,
        text: joined ? "Verified! Send match name or /matches" : "Join all channels first.",
        show_alert: !joined
      });
      if (joined) {
        await sendMessage(chatId, `${BOT_DISPLAY_NAME}\n\nSend match name or /matches`);
      }
    }
    return res.status(200).send("OK");
  }

  const msg = update.message || update.edited_message;
  if (!msg || !msg.chat || typeof msg.text !== "string") {
    return res.status(200).send("OK");
  }

  const chatId = msg.chat.id;
  const userId = msg.from?.id;
  const messageId = msg.message_id;
  const rawText = msg.text.trim();

  if (userId && !(await isUserJoinedRequiredChannels(userId))) {
    await sendJoinPrompt(chatId, messageId);
    return res.status(200).send("OK");
  }

  if (/^\/(?:start|help)(?:@\w+)?$/i.test(rawText)) {
    await sendMessage(
      chatId,
      `${BOT_DISPLAY_NAME}\n\n/matches - List matches\n/match <name> - Search match\nOr send match name directly.`,
      messageId
    );
    return res.status(200).send("OK");
  }

  const events = await loadMergedEvents();

  if (/^\/matches(?:@\w+)?$/i.test(rawText)) {
    const listText = events
      .slice(0, 25)
      .map((e, i) => `${i + 1}. ${e.title} (${e.streams.length} streams)`)
      .join("\n");
    await sendMessage(chatId, listText || "No matches found.", messageId);
    return res.status(200).send("OK");
  }

  const cmdMatch = rawText.match(/^\/(?:match|watch|link)(?:@\w+)?\s+(.+)$/i);
  const query = cmdMatch ? cmdMatch[1].trim() : rawText.startsWith("/") ? "" : rawText;

  if (!query) {
    return res.status(200).send("OK");
  }

  const matches = findMatchingEvents(events, query);
  if (!matches.length) {
    await sendMessage(chatId, `No match found for "${query}".`, messageId);
    return res.status(200).send("OK");
  }

  for (const ev of matches.slice(0, 3)) {
    await sendMessage(chatId, formatMatchStreamsMessage(ev), messageId);
  }

  return res.status(200).send("OK");
}

