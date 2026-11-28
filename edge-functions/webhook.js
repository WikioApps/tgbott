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
  `<b>${esc(title)}</b>\n<blockquote>${body}</blockquote>${extra ? `\n${extra}` : ''}`;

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

async function tgApi(token, method, payload = {}) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  return data.ok ? data.result : null;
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
    ['Server', `<code>${esc(dc)}</code>`],
    ['Account', u.is_bot ? 'Bot' : u.is_premium ? 'User · Premium' : 'User'],
    ['Joined', estAge(u.id)],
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
    ['Server', `<code>${esc(getChatDc(c))}</code>`],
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
      ['Server', 'Not available']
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
  return /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(d) ? d : null;
};

async function domainReport(domain) {
  const [rdapRes, dnsRes] = await Promise.all([
    fetch(`https://rdap.org/domain/${encodeURIComponent(domain)}`, { headers: { Accept: 'application/rdap+json' } }).then(r => r.ok ? r.json() : null).catch(() => null),
    Promise.all(['A', 'AAAA', 'MX', 'NS', 'TXT'].map(type =>
      fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=${type}`, { headers: { Accept: 'application/dns-json' } })
        .then(r => r.ok ? r.json() : null)
        .catch(() => null)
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
    ['Registrar', esc(registrar)],
    ['Created', esc(fmtDate(created))],
    ['Updated', esc(fmtDate(updated))],
    ['Expires', esc(expStr)],
    ['DNSSEC', esc(dnssec)]
  ]);

  const ans = (idx) => (dnsRes[idx]?.Answer || []).map((a) => a.data.replace(/^"|"$/g, ''));
  const a = ans(0), aaaa = ans(1), mx = ans(2), ns = ans(3).length ? ans(3) : rdapNs, txt = ans(4).slice(0, 5);

  const lines = [];
  if (a.length) lines.push(`IPv4 : ${a.join(', ')}`);
  if (aaaa.length) lines.push(`IPv6 : ${aaaa.join(', ')}`);
  if (ns.length) lines.push(`NS   : ${ns.join(', ')}`);
  if (mx.length) lines.push(`MX   :\n  ${mx.join('\n  ')}`);
  if (txt.length) lines.push(`TXT  :\n  ${txt.map((t) => t.slice(0, 100)).join('\n  ')}`);

  const dnsBlock = lines.length ? `<blockquote expandable><b>DNS Records</b>\n<pre>${esc(lines.join('\n'))}</pre></blockquote>` : '';
  return card('Domain Info', body, dnsBlock);
}

const homeKb = {
  inline_keyboard: [
    [{ text: 'My Info', callback_data: 'ui:me' }, { text: 'Speed', callback_data: 'ui:ping' }],
    [{ text: 'Menu', callback_data: 'ui:home' }]
  ]
};

const homeText = (botName, first) => card(botName, [
  `Hey <b>${esc(first || 'there')}</b>, here is what I can check:`,
  '',
  kv([
    ['/info', 'User or forwarded chat info &amp; DC (reply works)'],
    ['/chat', 'Current group or channel info &amp; DC'],
    ['/id', 'Quick ID lookup (works on forwarded replies)'],
    ['/domain', 'RDAP &amp; DNS lookup (e.g. <code>/domain wikram.in</code>)'],
    ['/ping', 'Real Telegram API speed in ms']
  ])
].join('\n'), '<i>Tip: Forward any message here or reply with /info or /id in any chat.</i>');

export async function onRequest(context) {
  const { request, env } = context;
  const TOKEN = (env.BOT_TOKEN || '').trim();
  const NAME = (env.BOT_NAME || 'Zyro Bot').trim();

  if (request.method === 'GET') {
    const url = new URL(request.url);
    if (url.searchParams.get('setup') === '1' && TOKEN) {
      const hookUrl = `${url.origin}/webhook`;
      const res = await tgApi(TOKEN, 'setWebhook', { url: hookUrl, drop_pending_updates: true });
      await tgApi(TOKEN, 'setMyCommands', {
        commands: [
          { command: 'start', description: 'Open menu' },
          { command: 'info', description: 'User or forwarded info & DC' },
          { command: 'chat', description: 'Group or channel info' },
          { command: 'id', description: 'Quick ID lookup' },
          { command: 'domain', description: 'Domain RDAP & DNS' },
          { command: 'ping', description: 'Response speed' }
        ]
      });
      return new Response(JSON.stringify({ ok: Boolean(res), webhook: hookUrl }), {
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

  const update = await request.json().catch(() => null);
  if (!update) return new Response('Bad Request', { status: 400 });

  if (update.callback_query) {
    const cq = update.callback_query;
    const d = cq.data || '';
    const chatId = cq.message?.chat?.id;
    const msgId = cq.message?.message_id;

    if (d.startsWith('dom:')) {
      const domain = cleanDomain(d.slice(4));
      await tgApi(TOKEN, 'answerCallbackQuery', { callback_query_id: cq.id, text: 'Refreshing...' });
      if (domain && chatId && msgId) {
        await tgApi(TOKEN, 'editMessageText', {
          chat_id: chatId,
          message_id: msgId,
          text: await domainReport(domain),
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          reply_markup: { inline_keyboard: [[{ text: 'Refresh', callback_data: `dom:${domain}` }]] }
        });
      }
    } else if (d === 'ui:me') {
      await tgApi(TOKEN, 'answerCallbackQuery', { callback_query_id: cq.id });
      await tgApi(TOKEN, 'editMessageText', {
        chat_id: chatId,
        message_id: msgId,
        text: await userCard(TOKEN, cq.from, 'Your Info'),
        parse_mode: 'HTML',
        reply_markup: homeKb
      });
    } else if (d === 'ui:ping') {
      await tgApi(TOKEN, 'answerCallbackQuery', { callback_query_id: cq.id, text: 'Testing...' });
      const t0 = Date.now();
      await tgApi(TOKEN, 'getMe');
      const ms = Date.now() - t0;
      await tgApi(TOKEN, 'editMessageText', {
        chat_id: chatId,
        message_id: msgId,
        text: card('Speed Test', kv([['Telegram API', `<code>${ms} ms</code>`]])),
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[{ text: 'Test Again', callback_data: 'ui:ping' }, { text: 'Menu', callback_data: 'ui:home' }]] }
      });
    } else if (d === 'ui:home') {
      await tgApi(TOKEN, 'answerCallbackQuery', { callback_query_id: cq.id });
      await tgApi(TOKEN, 'editMessageText', {
        chat_id: chatId,
        message_id: msgId,
        text: homeText(NAME, cq.from?.first_name),
        parse_mode: 'HTML',
        reply_markup: homeKb
      });
    }
    return new Response('OK');
  }

  const msg = update.message;
  if (!msg) return new Response('OK');

  const chatId = msg.chat.id;
  const text = (msg.text || '').trim();
  const cmd = text.split(/\s+/)[0].split('@')[0].toLowerCase();
  const rep = msg.reply_to_message;

  if (cmd === '/start' || cmd === '/help') {
    await tgApi(TOKEN, 'sendMessage', {
      chat_id: chatId,
      text: homeText(NAME, msg.from?.first_name),
      parse_mode: 'HTML',
      reply_markup: homeKb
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
          disable_web_page_preview: true,
          reply_markup: { inline_keyboard: [[{ text: 'Refresh', callback_data: `dom:${domain}` }]] }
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
    await tgApi(TOKEN, 'getMe');
    const apiMs = Date.now() - t1;
    if (sent?.message_id) {
      await tgApi(TOKEN, 'editMessageText', {
        chat_id: chatId,
        message_id: sent.message_id,
        text: card('Speed Test', kv([['Message Speed', `<code>${msgMs} ms</code>`], ['Telegram API', `<code>${apiMs} ms</code>`]])),
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[{ text: 'Test Again', callback_data: 'ui:ping' }]] }
      });
    }
  } else if (msg.forward_origin && msg.chat.type === 'private') {
    const out = await inspectForward(TOKEN, msg.forward_origin, false, chatId);
    if (out) await tgApi(TOKEN, 'sendMessage', { chat_id: chatId, text: out, parse_mode: 'HTML' });
  }

  return new Response('OK');
}
