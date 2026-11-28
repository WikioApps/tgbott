const DC = {
  1: 'DC 1 · Miami, US',
  2: 'DC 2 · Amsterdam, NL',
  3: 'DC 3 · Miami, US',
  4: 'DC 4 · Amsterdam, NL',
  5: 'DC 5 · Singapore, SG'
};

const esc = (v) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

const kv = (arr) =>
  arr
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([k, v]) => `<b>${esc(k)}:</b> ${v}`)
    .join('\n');

const card = (title, body, extra = '') =>
  `<b>${esc(title)}</b>\n\n${body}${extra ? `\n${extra}` : ''}`;

const fmtDate = (v) => {
  if (!v) return 'Not available';
  const d = new Date(v);
  return Number.isNaN(d.getTime())
    ? String(v).slice(0, 20)
    : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
};

const daysLeft = (v) => {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : Math.ceil((d.getTime() - Date.now()) / 86400000);
};

function decodeDc(fileId) {
  if (!fileId) return null;
  try {
    const b64 = fileId.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64);
    const out = [];
    for (let i = 0; i < bin.length; i++) {
      const code = bin.charCodeAt(i);
      if (code === 0 && i + 1 < bin.length) {
        const count = bin.charCodeAt(i + 1);
        for (let j = 0; j < count; j++) out.push(0);
        i++;
      } else {
        out.push(code);
      }
    }
    if (out.length < 8) return null;
    const dcId = out[4] | (out[5] << 8) | (out[6] << 16) | (out[7] << 24);
    return DC[dcId] || null;
  } catch {
    return null;
  }
}

function estAge(id) {
  const n = Number(id);
  if (n < 1e8) return '2013–2015';
  if (n < 3e8) return '2015–2017';
  if (n < 7e8) return '2017–2019';
  if (n < 13e8) return '2019–2020';
  if (n < 21e8) return '2020–2021';
  if (n < 55e8) return '2021–2022';
  if (n < 68e8) return '2023';
  if (n < 76e8) return '2024';
  if (n < 83e8) return '2025';
  return '2026+';
}

async function fetchJson(url, options = {}) {
  let timer;
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  try {
    const timeout = new Promise(resolve => {
      timer = setTimeout(() => {
        resolve(null);
        controller?.abort();
      }, 2500);
    });
    const read = async () => {
      const response = await fetch(url, controller ? { ...options, signal: controller.signal } : options);
      return response.ok ? response.json() : null;
    };
    return await Promise.race([read(), timeout]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function tgApi(token, method, payload = {}) {
  const data = await fetchJson(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  return data?.ok ? data.result : null;
}

async function getUserDc(token, uid) {
  const p = await tgApi(token, 'getUserProfilePhotos', { user_id: uid, offset: 0, limit: 1 });
  if (!p?.total_count || !p.photos?.length) return 'Not available (no photo)';
  const last = p.photos[0][p.photos[0].length - 1];
  return decodeDc(last?.file_id) || 'Unknown';
}

const getChatDc = (c) =>
  c?.photo ? decodeDc(c.photo.big_file_id || c.photo.small_file_id) || 'Unknown' : 'Not available (no photo)';

async function userCard(token, u, title = 'User Info') {
  const name = [u.first_name, u.last_name].filter(Boolean).join(' ') || 'Unknown';
  const [dc, full] = await Promise.all([
    getUserDc(token, u.id),
    tgApi(token, 'getChat', { chat_id: u.id })
  ]);
  const body = kv([
    ['Name', esc(name)],
    ['ID', `<code>${u.id}</code>`],
    ['Username', u.username ? `@${esc(u.username)}` : 'None'],
    ['Photo data center', `<code>${esc(dc)}</code>`],
    ['Account', u.is_bot ? 'Bot' : u.is_premium ? 'User · Premium' : 'User'],
    ['Estimated join period', estAge(u.id)],
    ['Profile', `<a href="tg://user?id=${u.id}">Open Link</a>`]
  ]);
  const bio = full?.bio ? `<blockquote expandable><b>Bio</b>\n${esc(full.bio)}</blockquote>` : '';
  return card(title, body, bio);
}

async function chatCard(token, chatOrId, title = 'Chat Info', postId = null) {
  const id = typeof chatOrId === 'object' ? chatOrId.id : chatOrId;
  const fallback = typeof chatOrId === 'object' ? chatOrId : { id, type: 'unknown' };
  const [full, count] = await Promise.all([
    tgApi(token, 'getChat', { chat_id: id }),
    tgApi(token, 'getChatMemberCount', { chat_id: id })
  ]);
  const c = full || fallback;
  const chatTitle = c.title || [c.first_name, c.last_name].filter(Boolean).join(' ') || 'Untitled';
  const body = kv([
    ['Title', esc(chatTitle)],
    ['ID', `<code>${c.id}</code>`],
    ['Type', esc(c.type || 'chat')],
    ['Username', c.username ? `@${esc(c.username)}` : 'Private'],
    ['Photo data center', `<code>${esc(getChatDc(c))}</code>`],
    ['Members', count !== null ? String(count) : 'Hidden'],
    ['Original Post', postId ? `<code>${postId}</code>` : null],
    ['Linked Chat', c.linked_chat_id ? `<code>${c.linked_chat_id}</code>` : null]
  ]);
  const desc = c.description ? `<blockquote expandable><b>About</b>\n${esc(c.description)}</blockquote>` : '';
  return card(title, body, desc);
}

async function inspectForward(token, origin, idOnly = false, currentChatId = null) {
  if (origin.type === 'user' && origin.sender_user) {
    if (idOnly) {
      return card('Forwarded User ID', kv([
        ['User ID', `<code>${origin.sender_user.id}</code>`],
        ['Name', esc(origin.sender_user.first_name)],
        ['Chat ID', `<code>${currentChatId}</code>`]
      ]));
    }
    return userCard(token, origin.sender_user, 'Forwarded User');
  }
  if (origin.type === 'hidden_user') {
    return card('Forwarded User', kv([
      ['Name', esc(origin.sender_user_name || 'Hidden')],
      ['ID', 'Hidden by privacy settings'],
      ['Photo data center', 'Not available']
    ]));
  }
  if (origin.type === 'channel' && origin.chat) {
    if (idOnly) {
      return card('Forwarded Channel ID', kv([
        ['Channel ID', `<code>${origin.chat.id}</code>`],
        ['Title', esc(origin.chat.title)],
        ['Post ID', origin.message_id ? `<code>${origin.message_id}</code>` : null],
        ['Current Chat', `<code>${currentChatId}</code>`]
      ]));
    }
    return chatCard(token, origin.chat, 'Forwarded Channel', origin.message_id);
  }
  if (origin.type === 'chat' && origin.sender_chat) {
    if (idOnly) {
      return card('Forwarded Group ID', kv([
        ['Group ID', `<code>${origin.sender_chat.id}</code>`],
        ['Title', esc(origin.sender_chat.title)],
        ['Current Chat', `<code>${currentChatId}</code>`]
      ]));
    }
    return chatCard(token, origin.sender_chat, 'Forwarded Group');
  }
  return null;
}

const cleanDomain = (s) => {
  const d = String(s || '').trim().toLowerCase().replace(/^https?:\/\//, '').split(/[/:?#]/)[0].replace(/\.$/, '');
  return d.length <= 253 && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(d) ? d : null;
};

async function domainReport(domain) {
  const [rdapRes, dnsRes] = await Promise.all([
    fetchJson(`https://rdap.org/domain/${encodeURIComponent(domain)}`, { headers: { Accept: 'application/rdap+json' } }),
    Promise.all(['A', 'AAAA', 'MX', 'NS', 'TXT'].map(type =>
      fetchJson(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=${type}`, { headers: { Accept: 'application/dns-json' } })
    ))
  ]);

  let registrar = 'Not available', created = null, updated = null, expires = null, dnssec = 'Not available', rdapNs = [];
  if (rdapRes) {
    const ev = (a) => rdapRes.events?.find((e) => e.eventAction === a)?.eventDate || null;
    const reg = rdapRes.entities?.find((e) => e.roles?.includes('registrar'));
    registrar = reg?.vcardArray?.[1]?.find((i) => i[0] === 'fn')?.[3] || reg?.handle || 'Not available';
    created = ev('registration');
    updated = ev('last changed');
    expires = ev('expiration');
    dnssec = rdapRes.secureDNS ? (rdapRes.secureDNS.delegationSigned ? 'Signed' : 'Unsigned') : 'Not available';
    rdapNs = (rdapRes.nameservers || []).map((n) => n.ldhName?.toLowerCase()).filter(Boolean);
  }

  const exp = daysLeft(expires);
  const expStr = expires ? `${fmtDate(expires)}${exp !== null ? ` (${exp >= 0 ? `${exp}d left` : 'Expired'})` : ''}` : 'Not available';

  const body = kv([
    ['Domain', `<code>${esc(domain)}</code>`],
    ['Registrar', esc(String(registrar).slice(0, 200))],
    ['Created', esc(fmtDate(created))],
    ['Updated', esc(fmtDate(updated))],
    ['Expires', esc(expStr)],
    ['DNSSEC', esc(dnssec)]
  ]);

  const recordTypes = [1, 28, 15, 2, 16];
  const ans = idx => (Array.isArray(dnsRes[idx]?.Answer) ? dnsRes[idx].Answer : [])
    .filter(a => a?.type === recordTypes[idx] && typeof a.data === 'string')
    .map(a => a.data.replace(/^"|"$/g, ''));
  const a = ans(0), aaaa = ans(1), mx = ans(2), ns = ans(3).length ? ans(3) : rdapNs, txt = ans(4).slice(0, 5);

  const lines = [];
  if (a.length) lines.push(`IPv4 : ${a.join(', ')}`);
  if (aaaa.length) lines.push(`IPv6 : ${aaaa.join(', ')}`);
  if (ns.length) lines.push(`NS   : ${ns.join(', ')}`);
  if (mx.length) lines.push(`MX   :\n  ${mx.join('\n  ')}`);
  if (txt.length) lines.push(`TXT  :\n  ${txt.map((t) => t.slice(0, 100)).join('\n  ')}`);

  const dnsBlock = lines.length ? `<blockquote expandable><b>DNS Records</b>\n${esc(lines.join('\n').slice(0, 2400))}</blockquote>` : '<i>No DNS answers available for this lookup.</i>';
  return card('Domain report', body, dnsBlock);
}

const menuButton = { text: 'Main menu', callback_data: 'ui:home' };
const homeKb = { inline_keyboard: [
  [{ text: 'My profile', callback_data: 'ui:me' }, { text: 'Test latency', callback_data: 'ui:ping' }],
  [{ text: 'Command guide', callback_data: 'ui:help' }]
] };
const backKb = { inline_keyboard: [[menuButton]] };
const domainKb = domain => ({
  inline_keyboard: [[{ text: 'Refresh records', callback_data: domain.length <= 60 ? `dom:${domain}` : 'dom:' }, menuButton]]
});

const homeText = (name, first) => card(name,
  `Hi ${esc(first || 'there')}. Look up a Telegram profile, inspect a forwarded message, or check a domain.`,
  '<i>Choose a tool below, or send /help for examples.</i>');

// This static guide uses MarkdownV2. Dynamic reports use escaped HTML.
const guideText = [
  '*Command guide*',
  '',
  '*People and chats*',
  '/info · View a profile or reply to inspect the sender',
  '/id · Get copyable user and chat IDs',
  '/chat · Inspect the current conversation',
  '',
  '*Network*',
  '/domain · Look up registration dates and DNS records',
  '`/domain example.com`',
  '/ping · Measure Telegram API response time',
  '',
  '*Navigation*',
  '/start · Main menu     /help · This guide',
  '',
  '>Forward a message in private chat to inspect its origin',
  '>Telegram may hide the original sender'
].join('\n');

export async function onRequest(context) {
  const { request } = context;
  const TOKEN = (context.env?.BOT_TOKEN || '').trim();
  const NAME = (context.env?.BOT_NAME || '').trim() || 'Zyro Bot';

  if (request.method === 'GET') {
    const url = new URL(request.url);
    if (url.searchParams.get('open') === '1') {
      const me = TOKEN && await tgApi(TOKEN, 'getMe');
      if (me?.username && /^[a-zA-Z0-9_]+$/.test(me.username)) {
        return Response.redirect(`https://t.me/${me.username}`, 302);
      }
      return Response.redirect(`${url.origin}/?launch=unavailable#commands`, 302);
    }
    if (url.searchParams.get('setup') === '1' && TOKEN) {
      const hookUrl = `${url.origin}/webhook`;
      const res = await tgApi(TOKEN, 'setWebhook', { url: hookUrl, drop_pending_updates: true });
      const commands = await tgApi(TOKEN, 'setMyCommands', {
        commands: [
          { command: 'start', description: 'Open menu' },
          { command: 'help', description: 'Browse commands and examples' },
          { command: 'info', description: 'User or forwarded info & DC' },
          { command: 'chat', description: 'Group or channel info' },
          { command: 'id', description: 'Quick ID lookup' },
          { command: 'domain', description: 'Domain RDAP & DNS' },
          { command: 'ping', description: 'Response speed' }
        ]
      });
      return new Response(JSON.stringify({ ok: Boolean(res && commands), webhook: hookUrl }), {
        headers: { 'Content-Type': 'application/json' }
      });
    }
    return new Response(JSON.stringify({ alive: true, runtime: 'edgeone' }), {
      headers: { 'Content-Type': 'application/json' }
    });
  }

  if (request.method !== 'POST' || !TOKEN) {
    return new Response('OK', { status: 200 });
  }

  try {
    const update = await request.json();
    const work = handleUpdate(TOKEN, NAME, update).catch(() => {});
    if (typeof context.waitUntil === 'function') context.waitUntil(work);
    else await work;
  } catch {
    // Telegram should receive an acknowledgment even for malformed updates.
  }
  return new Response('OK');
}

async function handleUpdate(TOKEN, NAME, update) {
  if (!update) return;
  if (update.callback_query) {
    const cq = update.callback_query;
    const d = cq.data || '';
    const chatId = cq.message?.chat?.id;
    const msgId = cq.message?.message_id;

    if (d.startsWith('dom:')) {
      const domain = cleanDomain(d.slice(4) || cq.message?.text?.match(/^Domain: (\S+)$/m)?.[1]);
      await tgApi(TOKEN, 'answerCallbackQuery', { callback_query_id: cq.id, text: 'Refreshing...' });
      if (domain && chatId && msgId) {
        await tgApi(TOKEN, 'editMessageText', {
          chat_id: chatId,
          message_id: msgId,
          text: await domainReport(domain),
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
          reply_markup: domainKb(domain)
        });
      }
    } else if (d === 'ui:me') {
      await tgApi(TOKEN, 'answerCallbackQuery', { callback_query_id: cq.id });
      await tgApi(TOKEN, 'editMessageText', {
        chat_id: chatId,
        message_id: msgId,
        text: await userCard(TOKEN, cq.from, 'Your Info'),
        parse_mode: 'HTML',
        reply_markup: backKb
      });
    } else if (d === 'ui:ping') {
      await tgApi(TOKEN, 'answerCallbackQuery', { callback_query_id: cq.id, text: 'Testing...' });
      const t0 = Date.now();
      const measured = await tgApi(TOKEN, 'getMe');
      const ms = Date.now() - t0;
      await tgApi(TOKEN, 'editMessageText', {
        chat_id: chatId,
        message_id: msgId,
        text: card('Speed Test', kv([['Telegram API', measured ? `<code>${ms} ms</code>` : 'Unavailable']])),
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[{ text: 'Test Again', callback_data: 'ui:ping' }, { text: 'Menu', callback_data: 'ui:home' }]] }
      });
    } else if (d === 'ui:home' || d === 'ui:help') {
      await tgApi(TOKEN, 'answerCallbackQuery', { callback_query_id: cq.id });
      await tgApi(TOKEN, 'editMessageText', {
        chat_id: chatId,
        message_id: msgId,
        text: d === 'ui:help' ? guideText : homeText(NAME, cq.from?.first_name),
        parse_mode: d === 'ui:help' ? 'MarkdownV2' : 'HTML',
        reply_markup: d === 'ui:help' ? backKb : homeKb
      });
    }
    return;
  }

  const msg = update.message;
  if (!msg) return;

  const chatId = msg.chat.id;
  const text = (msg.text || '').trim();
  const cmd = text.split(/\s+/)[0].split('@')[0].toLowerCase();
  const rep = msg.reply_to_message;

  if (cmd === '/start' || cmd === '/help') {
    await tgApi(TOKEN, 'sendMessage', {
      chat_id: chatId,
      text: cmd === '/help' ? guideText : homeText(NAME, msg.from?.first_name),
      parse_mode: cmd === '/help' ? 'MarkdownV2' : 'HTML',
      reply_markup: cmd === '/help' ? backKb : homeKb
    });
  } else if (cmd === '/id') {
    let out = null;
    if (rep?.forward_origin) out = await inspectForward(TOKEN, rep.forward_origin, true, chatId);
    else if (rep?.sender_chat) {
      out = card('Channel / Chat ID', kv([
        ['Channel ID', `<code>${rep.sender_chat.id}</code>`],
        ['Title', esc(rep.sender_chat.title)],
        ['Current Chat', `<code>${chatId}</code>`]
      ]));
    } else {
      const t = rep?.from || msg.from;
      out = card('Quick IDs', kv([['User ID', `<code>${t.id}</code>`], ['Chat ID', `<code>${chatId}</code>`]]));
    }
    if (out) await tgApi(TOKEN, 'sendMessage', { chat_id: chatId, text: out, parse_mode: 'HTML' });
  } else if (cmd === '/info') {
    let out = null;
    if (rep?.forward_origin) out = await inspectForward(TOKEN, rep.forward_origin, false, chatId);
    else if (rep?.sender_chat) out = await chatCard(TOKEN, rep.sender_chat, 'Channel Info');
    else out = await userCard(TOKEN, rep?.from || msg.from, rep ? 'User Info' : 'Your Info');
    if (out) await tgApi(TOKEN, 'sendMessage', { chat_id: chatId, text: out, parse_mode: 'HTML' });
  } else if (cmd === '/chat') {
    await tgApi(TOKEN, 'sendMessage', {
      chat_id: chatId,
      text: await chatCard(TOKEN, chatId, 'Chat Info'),
      parse_mode: 'HTML'
    });
  } else if (cmd === '/domain') {
    const domain = cleanDomain(text.split(/\s+/).slice(1).join(' '));
    if (!domain) {
      await tgApi(TOKEN, 'sendMessage', {
        chat_id: chatId,
        text: 'Send a domain like: <code>/domain wikram.in</code>',
        parse_mode: 'HTML'
      });
    } else {
      const sent = await tgApi(TOKEN, 'sendMessage', {
        chat_id: chatId,
        text: `<code>Checking ${esc(domain)}...</code>`,
        parse_mode: 'HTML'
      });
      const report = await domainReport(domain);
      if (sent?.message_id) {
        await tgApi(TOKEN, 'editMessageText', {
          chat_id: chatId,
          message_id: sent.message_id,
          text: report,
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
          reply_markup: domainKb(domain)
        });
      }
    }
  } else if (cmd === '/ping') {
    const t0 = Date.now();
    const sent = await tgApi(TOKEN, 'sendMessage', {
      chat_id: chatId,
      text: '<code>Checking speed...</code>',
      parse_mode: 'HTML'
    });
    const msgMs = Date.now() - t0;
    const t1 = Date.now();
    const measured = await tgApi(TOKEN, 'getMe');
    const apiMs = Date.now() - t1;
    if (sent?.message_id) {
      await tgApi(TOKEN, 'editMessageText', {
        chat_id: chatId,
        message_id: sent.message_id,
        text: card('Speed Test', kv([['Message Speed', `<code>${msgMs} ms</code>`], ['Telegram API', measured ? `<code>${apiMs} ms</code>` : 'Unavailable']])),
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[{ text: 'Test Again', callback_data: 'ui:ping' }]] }
      });
    }
  } else if (msg.forward_origin && msg.chat.type === 'private') {
    const out = await inspectForward(TOKEN, msg.forward_origin, false, chatId);
    if (out) await tgApi(TOKEN, 'sendMessage', { chat_id: chatId, text: out, parse_mode: 'HTML' });
  }

}
