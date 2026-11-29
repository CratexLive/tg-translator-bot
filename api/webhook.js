import crypto from "node:crypto";

const DATA_URLS = [
  "https://sonujson-v6.pages.dev/Data/events/allinone.json",
  "https://raw.githubusercontent.com/sm-monirulislam/Upcoming-and-Live-Sports-Data/main/Sports_data.json"
];

const BASE_WATCH_URL = "https://footxcrate.pages.dev/45#watch";
const BOT_DISPLAY_NAME = "CXC STREAM HELPER";

function getEnv(name) {
  try {
    return String(process?.env?.[name] || "").trim();
  } catch {
    return "";
  }
}

function getBotToken() {
  return getEnv("BOT_TOKEN");
}

function getWebhookSecret() {
  return getEnv("WEBHOOK_SECRET");
}

function buildWelcomeMessage() {
  return [
    `WELCOME • ${BOT_DISPLAY_NAME}`,
    "",
    "Send any match name, team name, or command to get all available stream links.",
    "",
    "Commands:",
    "• hi — Replies Hello",
    "• /start or /help — Show this welcome & guide",
    "• /matches — List all available matches",
    "• /live — List currently live matches",
    "• /match <name> — Search a match",
    "• Or type team/match name directly (example: liverpool vs everton)"
  ].join("\n");
}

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

function formatDuration(ms) {
  const totalMins = Math.max(0, Math.round(ms / 60000));
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hours >= 24) return `${Math.floor(hours / 24)}d ${hours % 24}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

function buildStreamId(channelName) {
  return String(channelName || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "_");
}

function buildWatchUrl(eventId, streamId) {
  return `${BASE_WATCH_URL}?id=${encodeURIComponent(eventId)}&stream_id=${encodeURIComponent(streamId)}`;
}

async function fetchJsonWithError(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      return { data: null, error: `${url} -> HTTP ${res.status}` };
    }
    const text = await res.text();
    if (!text || text.trim().startsWith("<")) {
      return { data: null, error: `${url} -> Invalid/HTML response` };
    }
    try {
      return { data: JSON.parse(text), error: null };
    } catch (parseErr) {
      return { data: null, error: `${url} -> JSON parse error: ${parseErr?.message || parseErr}` };
    }
  } catch (err) {
    return { data: null, error: `${url} -> Fetch error: ${err?.message || String(err)}` };
  } finally {
    clearTimeout(timer);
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
    } catch (itemErr) {
      events.push({
        id: `parse_err_${events.length}`,
        title: `Parse Error: ${itemErr?.message || itemErr}`,
        sport: "Error",
        comp: "",
        a: "",
        b: "",
        st: new Date(),
        en: new Date(),
        streams: []
      });
    }
  }

  return events;
}

async function loadMergedEvents() {
  const results = await Promise.all(DATA_URLS.map(fetchJsonWithError));
  let allEvents = [];
  const errors = [];

  for (const r of results) {
    if (r.error) errors.push(r.error);
    if (r.data) allEvents = allEvents.concat(parseEventsFromPayload(r.data));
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
  const sorted = Array.from(merged.values()).sort((a, b) => {
    const diff = order[getEventStatus(a, now)] - order[getEventStatus(b, now)];
    return diff || a.st.getTime() - b.st.getTime();
  });

  return { events: sorted, errors };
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

async function sendMessage(chatId, text, replyToMessageId = null) {
  const token = getBotToken();
  if (!token) {
    throw new Error("BOT_TOKEN missing in environment variables.");
  }

  const payload = {
    chat_id: chatId,
    text: String(text || "").slice(0, 4096),
    disable_web_page_preview: true
  };
  if (replyToMessageId) {
    payload.reply_to_message_id = replyToMessageId;
  }

  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });

  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) {
    throw new Error(`Telegram sendMessage failed: ${data?.description || `HTTP ${res.status}`}`);
  }
  return data;
}

async function handleHiReply(chatId, text, replyToMessageId = null) {
  if (String(text || "").trim().toLowerCase() !== "hi") return false;
  await sendMessage(chatId, "Hello", replyToMessageId);
  return true;
}

function verifySecret(req) {
  const secret = getWebhookSecret();
  if (!secret) return true;
  const header = req?.headers?.["x-telegram-bot-api-secret-token"];
  return (
    typeof header === "string" &&
    header.length === secret.length &&
    crypto.timingSafeEqual(Buffer.from(header), Buffer.from(secret))
  );
}

async function readRequestBody(req) {
  if (req?.body !== undefined && req?.body !== null) {
    if (typeof req.body === "string") {
      return req.body.trim() ? JSON.parse(req.body) : {};
    }
    return req.body;
  }

  const chunks = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  return raw ? JSON.parse(raw) : {};
}

export default async function handler(req, res) {
  try {
    if (req.method === "GET") {
      return res.status(200).json({
        ok: true,
        bot: BOT_DISPLAY_NAME,
        hasToken: Boolean(getBotToken()),
        hasWebhookSecret: Boolean(getWebhookSecret())
      });
    }

    if (req.method !== "POST") {
      return res.status(405).json({ error: "Method Not Allowed", method: req.method });
    }

    if (!verifySecret(req)) {
      return res.status(401).json({ error: "Unauthorized: Invalid x-telegram-bot-api-secret-token" });
    }

    let update;
    try {
      update = await readRequestBody(req);
    } catch (parseErr) {
      return res.status(400).json({ error: "Invalid JSON body", details: parseErr?.message || String(parseErr) });
    }

    if (!update || typeof update !== "object") {
      return res.status(400).json({ error: "Empty or non-object webhook body" });
    }

    const msg = update.message || update.edited_message;
    if (!msg || !msg.chat || typeof msg.text !== "string") {
      return res.status(200).json({ ok: true, ignored: "No text message in update" });
    }

    const chatId = msg.chat.id;
    const messageId = msg.message_id;
    const rawText = msg.text.trim();

    if (!getBotToken()) {
      return res.status(500).json({ error: "BOT_TOKEN environment variable is not set" });
    }

    if (await handleHiReply(chatId, rawText, messageId)) {
      return res.status(200).json({ ok: true, reply: "Hello" });
    }

    if (/^\/(?:start|help)(?:@\w+)?$/i.test(rawText)) {
      await sendMessage(chatId, buildWelcomeMessage(), messageId);
      return res.status(200).json({ ok: true });
    }

    const { events, errors } = await loadMergedEvents();

    if (/^\/(?:matches|live)(?:@\w+)?$/i.test(rawText)) {
      const onlyLive = /^\/live/i.test(rawText);
      const now = Date.now();
      const list = onlyLive ? events.filter((e) => getEventStatus(e, now) === "live") : events;

      if (!list.length) {
        const errBlock = errors.length ? `\n\nErrors:\n${errors.join("\n")}` : "";
        await sendMessage(
          chatId,
          `${onlyLive ? "No live matches right now." : "No matches found."}${errBlock}`,
          messageId
        );
        return res.status(200).json({ ok: true, count: 0, errors });
      }

      const lines = list.slice(0, 25).map((e, i) => {
        const st = getEventStatus(e, now);
        const tag =
          st === "live" ? "LIVE" : st === "soon" ? `in ${formatDuration(e.st.getTime() - now)}` : "DONE";
        return `${i + 1}. ${e.title} [${tag}] (${e.streams.length} streams)`;
      });

      const errBlock = errors.length ? `\n\nFeed Warnings:\n${errors.join("\n")}` : "";
      await sendMessage(chatId, `${lines.join("\n")}${errBlock}`, messageId);
      return res.status(200).json({ ok: true, count: list.length, errors });
    }

    const cmdMatch = rawText.match(/^\/(?:match|watch|link)(?:@\w+)?\s+(.+)$/i);
    const query = cmdMatch
      ? cmdMatch[1].trim()
      : rawText.startsWith("/")
      ? rawText.slice(1).split("@")[0].trim()
      : rawText;

    if (!query) {
      await sendMessage(
        chatId,
        `Error: Empty query.\n\nUse /match <name> or send a team/match name.`,
        messageId
      );
      return res.status(200).json({ ok: true });
    }

    const matches = findMatchingEvents(events, query);
    if (!matches.length) {
      const errBlock = errors.length ? `\n\nFeed Errors:\n${errors.join("\n")}` : "";
      await sendMessage(chatId, `Error: No match found for "${query}".${errBlock}`, messageId);
      return res.status(200).json({ ok: true, matches: 0, errors });
    }

    for (const ev of matches.slice(0, 3)) {
      await sendMessage(chatId, formatMatchStreamsMessage(ev), messageId);
    }

    return res.status(200).json({ ok: true, matches: matches.length });
  } catch (err) {
    const detailedError = [
      "BOT ERROR",
      `Message: ${err?.message || String(err)}`,
      err?.stack ? `Stack: ${String(err.stack).slice(0, 2500)}` : ""
    ]
      .filter(Boolean)
      .join("\n\n");

    try {
      const fallbackChatId = req?.body?.message?.chat?.id || req?.body?.edited_message?.chat?.id;
      if (fallbackChatId && getBotToken()) {
        await sendMessage(fallbackChatId, detailedError.slice(0, 3900));
      }
    } catch {}

    return res.status(500).json({
      ok: false,
      error: err?.message || String(err),
      stack: err?.stack || null
    });
  }
}

