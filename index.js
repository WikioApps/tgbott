require('dotenv').config();
const os = require('os');
const fs = require('fs');
const net = require('net');
const tls = require('tls');
const http = require('http');
const dns = require('dns').promises;
const { performance } = require('perf_hooks');
const { Telegraf, Markup } = require('telegraf');

const TOKEN = (process.env.BOT_TOKEN || '').trim();
const NAME = (process.env.BOT_NAME || 'Zyro Bot').trim();
const PORT = Number(process.env.PORT || 3000);
const HOOK = (process.env.WEBHOOK_DOMAIN || '').trim().replace(/\/+$/, '');

if (!TOKEN) {
  console.error('[BOOT] Missing BOT_TOKEN');
  process.exit(1);
}

const DC = {
  1: 'DC 1 · Miami, US',
  2: 'DC 2 · Amsterdam, NL',
  3: 'DC 3 · Miami, US',
  4: 'DC 4 · Amsterdam, NL',
  5: 'DC 5 · Singapore, SG'
};

const WHOIS = {
  com: 'whois.verisign-grs.com',
  net: 'whois.verisign-grs.com',
  org: 'whois.publicinterestregistry.org',
  in: 'whois.nixiregistry.in',
  io: 'whois.nic.io',
  co: 'whois.nic.co',
  me: 'whois.nic.me',
  xyz: 'whois.nic.xyz',
  dev: 'whois.nic.google',
  app: 'whois.nic.google',
  ai: 'whois.nic.ai',
  uk: 'whois.nic.uk',
  info: 'whois.nic.info',
  biz: 'whois.nic.biz',
  site: 'whois.nic.site',
  online: 'whois.nic.online',
  tech: 'whois.nic.tech',
  top: 'whois.nic.top',
  gg: 'whois.gg'
};

const stats = { checks: 0 };
const limits = new Map();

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

const fmtBytes = (b) => {
  if (!Number.isFinite(b) || b <= 0) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (b >= 1024 && i < u.length - 1) {
    b /= 1024;
    i++;
  }
  return `${b.toFixed(i ? 1 : 0)} ${u[i]}`;
};

const fmtTime = (s) => {
  s = Math.max(0, Math.floor(s));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return [d && `${d}d`, (h || d) && `${h}h`, (m || h || d) && `${m}m`, `${r}s`]
    .filter(Boolean)
    .join(' ');
};

const fmtDate = (v) => {
  if (!v) return 'Not available';
  const d = new Date(v);
  return Number.isNaN(d.getTime())
    ? String(v).slice(0, 20)
    : d.toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC'
      });
};

const daysLeft = (v) => {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : Math.ceil((d.getTime() - Date.now()) / 86400000);
};

const cooled = (uid, key, ms = 1200) => {
  const k = `${uid}:${key}`;
  const now = Date.now();
  if ((limits.get(k) || 0) > now) return true;
  limits.set(k, now + ms);
  return false;
};

setInterval(() => {
  const now = Date.now();
  for (const [k, exp] of limits) {
    if (exp <= now) limits.delete(k);
  }
}, 120000).unref();

function decodeDc(fileId) {
  if (!fileId) return null;
  try {
    const raw = Buffer.from(fileId.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    const out = [];
    for (let i = 0; i < raw.length; i++) {
      if (raw[i] === 0 && i + 1 < raw.length) {
        for (let j = 0; j < raw[i + 1]; j++) out.push(0);
        i++;
      } else {
        out.push(raw[i]);
      }
    }
    const buf = Buffer.from(out);
    return buf.length >= 8 ? DC[buf.readInt32LE(4)] || null : null;
  } catch {
    return null;
  }
}

async function getUserDc(tg, uid) {
  try {
    const p = await tg.getUserProfilePhotos(uid, 0, 1);
    if (!p?.total_count || !p.photos?.length) return 'Not available (no photo)';
    const last = p.photos[0][p.photos[0].length - 1];
    return decodeDc(last?.file_id) || 'Unknown';
  } catch {
    return 'Hidden by privacy';
  }
}

const getChatDc = (c) =>
  c?.photo ? decodeDc(c.photo.big_file_id || c.photo.small_file_id) || 'Unknown' : 'Not available (no photo)';

function estAge(id) {
  const n = Number(id);
  if (!Number.isFinite(n)) return 'Unknown';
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

async function userCard(tg, u, title = 'User Info') {
  const name = [u.first_name, u.last_name].filter(Boolean).join(' ') || 'Unknown';
  const [dc, full] = await Promise.all([getUserDc(tg, u.id), tg.getChat(u.id).catch(() => null)]);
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

async function chatCard(tg, chatOrId, title = 'Chat Info', postId = null) {
  const id = typeof chatOrId === 'object' ? chatOrId.id : chatOrId;
  const fallback = typeof chatOrId === 'object' ? chatOrId : null;
  const [full, count] = await Promise.all([
    tg.getChat(id).catch(() => fallback),
    tg.getChatMembersCount(id).catch(() => null)
  ]);
  const c = full || { id, type: 'unknown' };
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

async function inspectForwardOrigin(tg, origin, idOnly = false, currentChatId = null) {
  if (!origin) return null;
  if (origin.type === 'user' && origin.sender_user) {
    if (idOnly) {
      return card(
        'Forwarded User ID',
        kv([
          ['User ID', `<code>${origin.sender_user.id}</code>`],
          ['Name', esc(origin.sender_user.first_name)],
          ['Chat ID', `<code>${currentChatId}</code>`]
        ])
      );
    }
    return userCard(tg, origin.sender_user, 'Forwarded User');
  }
  if (origin.type === 'hidden_user') {
    return card(
      'Forwarded User',
      kv([
        ['Name', esc(origin.sender_user_name || 'Hidden')],
        ['ID', 'Hidden by privacy settings'],
        ['Server', 'Not available']
      ])
    );
  }
  if (origin.type === 'channel' && origin.chat) {
    if (idOnly) {
      return card(
        'Forwarded Channel ID',
        kv([
          ['Channel ID', `<code>${origin.chat.id}</code>`],
          ['Title', esc(origin.chat.title)],
          ['Post ID', origin.message_id ? `<code>${origin.message_id}</code>` : null],
          ['Current Chat', `<code>${currentChatId}</code>`]
        ])
      );
    }
    return chatCard(tg, origin.chat, 'Forwarded Channel', origin.message_id);
  }
  if (origin.type === 'chat' && origin.sender_chat) {
    if (idOnly) {
      return card(
        'Forwarded Group ID',
        kv([
          ['Group ID', `<code>${origin.sender_chat.id}</code>`],
          ['Title', esc(origin.sender_chat.title)],
          ['Current Chat', `<code>${currentChatId}</code>`]
        ])
      );
    }
    return chatCard(tg, origin.sender_chat, 'Forwarded Group');
  }
  return null;
}

const cleanDomain = (s) => {
  const d = String(s || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .split(/[/:?#]/)[0]
    .replace(/\.$/, '');
  return /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(d) ? d : null;
};

function tcpWhois(server, query, ms = 4000) {
  return new Promise((res, rej) => {
    let data = '';
    const s = net.createConnection({ host: server, port: 43 });
    s.setTimeout(ms);
    s.on('connect', () => s.write(`${query}\r\n`));
    s.on('data', (c) => {
      data += c.toString('utf8');
    });
    s.on('end', () => res(data));
    s.on('timeout', () => {
      s.destroy();
      rej(new Error('timeout'));
    });
    s.on('error', (e) => {
      s.destroy();
      rej(e);
    });
  });
}

function parseWhois(raw) {
  const pick = (arr) => {
    for (const r of arr) {
      const m = raw.match(r);
      if (m?.[1]?.trim()) return m[1].trim();
    }
    return null;
  };
  const ns = [...raw.matchAll(/^\s*(?:Name Server|nserver)\s*:\s*([^\s\r\n]+)/gim)].map((m) =>
    m[1].toLowerCase()
  );
  return {
    registrar: pick([
      /^\s*Registrar\s*:\s*(.+)$/im,
      /^\s*Sponsoring Registrar\s*:\s*(.+)$/im
    ]),
    created: pick([/^\s*(?:Creation Date|Created On|Registered On|Registration Time)\s*:\s*(.+)$/im]),
    updated: pick([/^\s*(?:Updated Date|Last Updated On|Last Modified)\s*:\s*(.+)$/im]),
    expires: pick([
      /^\s*(?:Registry Expiry Date|Registrar Registration Expiration Date|Expiration Date|Expiry Date|Paid-till)\s*:\s*(.+)$/im
    ]),
    dnssec: pick([/^\s*DNSSEC\s*:\s*(.+)$/im]),
    ns: [...new Set(ns)]
  };
}

async function fetchWhois(domain) {
  const tld = domain.split('.').pop();
  let server = WHOIS[tld];
  try {
    if (!server) {
      const iana = await tcpWhois('whois.iana.org', tld, 3000);
      const m = iana.match(/^\s*(?:refer|whois)\s*:\s*([^\s\r\n]+)/im);
      if (m) server = m[1].trim();
    }
    if (server) {
      const p = parseWhois(await tcpWhois(server, domain, 4000));
      if (p.registrar || p.created || p.expires) return p;
    }
  } catch {}
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 4500);
    const res = await fetch(`https://rdap.org/domain/${encodeURIComponent(domain)}`, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'ZyroBot/3.1', Accept: 'application/rdap+json' }
    });
    clearTimeout(t);
    if (res.ok) {
      const r = await res.json();
      const ev = (a) => r.events?.find((e) => e.eventAction === a)?.eventDate || null;
      const reg = r.entities?.find((e) => e.roles?.includes('registrar'));
      return {
        registrar: reg?.vcardArray?.[1]?.find((i) => i[0] === 'fn')?.[3] || reg?.handle || null,
        created: ev('registration'),
        updated: ev('last changed'),
        expires: ev('expiration'),
        dnssec: r.secureDNS ? (r.secureDNS.delegationSigned ? 'Signed' : 'Unsigned') : null,
        ns: (r.nameservers || []).map((n) => n.ldhName?.toLowerCase()).filter(Boolean)
      };
    }
  } catch {}
  return null;
}

function getSsl(domain) {
  return new Promise((res) => {
    const s = tls.connect(
      { host: domain, port: 443, servername: domain, rejectUnauthorized: false },
      () => {
        try {
          const c = s.getPeerCertificate();
          s.end();
          res(
            c?.valid_to
              ? { issuer: c.issuer?.O || c.issuer?.CN || 'Valid', days: daysLeft(c.valid_to) }
              : null
          );
        } catch {
          res(null);
        }
      }
    );
    s.setTimeout(3000, () => {
      s.destroy();
      res(null);
    });
    s.on('error', () => res(null));
  });
}

async function getDns(domain) {
  const [a, aaaa, mx, ns, txt] = await Promise.all([
    dns.resolve4(domain).catch(() => []),
    dns.resolve6(domain).catch(() => []),
    dns.resolveMx(domain).catch(() => []),
    dns.resolveNs(domain).catch(() => []),
    dns.resolveTxt(domain).catch(() => [])
  ]);
  return {
    a,
    aaaa,
    ns,
    mx: mx.sort((x, y) => x.priority - y.priority).map((r) => `${r.priority} ${r.exchange}`),
    txt: txt.map((p) => p.join('')).slice(0, 5)
  };
}

async function domainReport(domain) {
  const [w, d, ssl] = await Promise.all([fetchWhois(domain), getDns(domain), getSsl(domain)]);
  const exp = daysLeft(w?.expires);
  const expStr = w?.expires
    ? `${fmtDate(w.expires)}${exp !== null ? ` (${exp >= 0 ? `${exp}d left` : 'Expired'})` : ''}`
    : 'Not available';
  const body = kv([
    ['Domain', `<code>${esc(domain)}</code>`],
    ['Registrar', esc(w?.registrar || 'Not available')],
    ['Created', esc(fmtDate(w?.created))],
    ['Updated', esc(fmtDate(w?.updated))],
    ['Expires', esc(expStr)],
    ['DNSSEC', esc(w?.dnssec || 'Not available')],
    ['SSL', ssl ? `${esc(ssl.issuer)} (${ssl.days}d left)` : 'No HTTPS']
  ]);
  const nsList = d.ns.length ? d.ns : w?.ns || [];
  const lines = [];
  if (d.a.length) lines.push(`IPv4 : ${d.a.join(', ')}`);
  if (d.aaaa.length) lines.push(`IPv6 : ${d.aaaa.join(', ')}`);
  if (nsList.length) lines.push(`NS   : ${nsList.join(', ')}`);
  if (d.mx.length) lines.push(`MX   :\n  ${d.mx.join('\n  ')}`);
  if (d.txt.length) lines.push(`TXT  :\n  ${d.txt.map((t) => t.slice(0, 100)).join('\n  ')}`);
  const dnsBlock = lines.length
    ? `<blockquote expandable><b>DNS Records</b>\n<pre>${esc(lines.join('\n'))}</pre></blockquote>`
    : '';
  return card('Domain Info', body, dnsBlock);
}

const getCpu = () =>
  new Promise((res) => {
    const st = process.cpuUsage();
    const t0 = performance.now();
    setTimeout(() => {
      const df = process.cpuUsage(st);
      const el = Math.max(1, performance.now() - t0);
      res(
        Math.min(
          100,
          ((df.user + df.system) / 1000 / (el * Math.max(1, os.cpus().length))) * 100
        ).toFixed(1)
      );
    }, 100);
  });

function getDisk() {
  try {
    if (typeof fs.statfsSync !== 'function') return 'Not available';
    const s = fs.statfsSync('/');
    return `${fmtBytes((s.blocks - s.bavail) * s.bsize)} / ${fmtBytes(s.blocks * s.bsize)}`;
  } catch {
    return 'Not available';
  }
}

async function usageCard() {
  const cpu = await getCpu();
  const usedRam = os.totalmem() - os.freemem();
  return card(
    'Server & Bot Status',
    kv([
      ['Bot RAM', `<code>${fmtBytes(process.memoryUsage().rss)}</code>`],
      ['Server RAM', `<code>${fmtBytes(usedRam)} / ${fmtBytes(os.totalmem())}</code>`],
      ['CPU Load', `<code>${cpu}%</code>`],
      ['Disk Space', `<code>${getDisk()}</code>`],
      ['Online For', `<code>${fmtTime(process.uptime())}</code>`],
      ['Checks Done', `<code>${stats.checks}</code>`]
    ])
  );
}

const bot = new Telegraf(TOKEN);

const homeKb = () =>
  Markup.inlineKeyboard([
    [Markup.button.callback('My Info', 'ui:me'), Markup.button.callback('Speed', 'ui:ping')],
    [Markup.button.callback('Status', 'ui:usage'), Markup.button.callback('Menu', 'ui:home')]
  ]);

const homeText = (first) =>
  card(
    NAME,
    [
      `Hey <b>${esc(first || 'there')}</b>, here is what I can check:`,
      '',
      kv([
        ['/info', 'User or forwarded chat info &amp; DC (reply works)'],
        ['/chat', 'Current group or channel info &amp; DC'],
        ['/id', 'Quick ID lookup (works on forwarded replies)'],
        ['/domain', 'WHOIS, DNS &amp; SSL (e.g. <code>/domain wikram.in</code>)'],
        ['/ping', 'Real response speed in ms'],
        ['/usage', 'RAM, CPU, disk &amp; uptime']
      ])
    ].join('\n'),
    '<i>Tip: Forward any message here or reply with /info or /id in any chat.</i>'
  );

bot.on('my_chat_member', async (ctx) => {
  const st = ctx.myChatMember?.new_chat_member?.status;
  if (st === 'member' || st === 'administrator') {
    try {
      await ctx.telegram.sendMessage(
        ctx.chat.id,
        await chatCard(ctx.telegram, ctx.chat.id, 'Group Info'),
        { parse_mode: 'HTML' }
      );
    } catch {}
  }
});

bot.command(['start', 'help'], async (ctx) => {
  stats.checks++;
  await ctx.replyWithHTML(homeText(ctx.from?.first_name), homeKb());
});

bot.command('id', async (ctx) => {
  if (cooled(ctx.from?.id, 'id')) return;
  stats.checks++;
  const rep = ctx.message?.reply_to_message;
  if (rep?.forward_origin) {
    const fwd = await inspectForwardOrigin(ctx.telegram, rep.forward_origin, true, ctx.chat.id);
    if (fwd) return ctx.replyWithHTML(fwd);
  }
  if (rep?.sender_chat) {
    return ctx.replyWithHTML(
      card(
        'Channel / Chat ID',
        kv([
          ['Channel ID', `<code>${rep.sender_chat.id}</code>`],
          ['Title', esc(rep.sender_chat.title)],
          ['Current Chat', `<code>${ctx.chat.id}</code>`]
        ])
      )
    );
  }
  const t = rep?.from || ctx.from;
  await ctx.replyWithHTML(
    card(
      'Quick IDs',
      kv([
        ['User ID', `<code>${t?.id}</code>`],
        ['Chat ID', `<code>${ctx.chat.id}</code>`]
      ])
    )
  );
});

bot.command('info', async (ctx) => {
  if (cooled(ctx.from?.id, 'info')) return;
  stats.checks++;
  const rep = ctx.message?.reply_to_message;
  if (rep?.forward_origin) {
    const fwd = await inspectForwardOrigin(ctx.telegram, rep.forward_origin, false, ctx.chat.id);
    if (fwd) return ctx.replyWithHTML(fwd);
  }
  if (rep?.sender_chat) {
    return ctx.replyWithHTML(await chatCard(ctx.telegram, rep.sender_chat, 'Channel Info'));
  }
  await ctx.replyWithHTML(
    await userCard(ctx.telegram, rep?.from || ctx.from, rep ? 'User Info' : 'Your Info')
  );
});

bot.command('chat', async (ctx) => {
  if (cooled(ctx.from?.id, 'chat')) return;
  stats.checks++;
  await ctx.replyWithHTML(await chatCard(ctx.telegram, ctx.chat.id, 'Chat Info'));
});

bot.command('domain', async (ctx) => {
  if (cooled(ctx.from?.id, 'domain', 1800)) return;
  const domain = cleanDomain((ctx.message?.text || '').split(/\s+/).slice(1).join(' '));
  if (!domain) return ctx.replyWithHTML('Send a domain like: <code>/domain wikram.in</code>');
  stats.checks++;
  const msg = await ctx.replyWithHTML(`<code>Checking ${esc(domain)}...</code>`);
  const html = await domainReport(domain);
  await ctx.telegram.editMessageText(ctx.chat.id, msg.message_id, undefined, html, {
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...Markup.inlineKeyboard([[Markup.button.callback('Refresh', `dom:${domain}`)]])
  });
});

bot.command('ping', async (ctx) => {
  if (cooled(ctx.from?.id, 'ping')) return;
  stats.checks++;
  const t0 = performance.now();
  const msg = await ctx.replyWithHTML('<code>Checking speed...</code>');
  const msgMs = performance.now() - t0;
  const t1 = performance.now();
  await ctx.telegram.getMe();
  const apiMs = performance.now() - t1;
  const html = card(
    'Speed Test',
    kv([
      ['Message Speed', `<code>${msgMs.toFixed(0)} ms</code>`],
      ['Telegram API', `<code>${apiMs.toFixed(0)} ms</code>`]
    ])
  );
  await ctx.telegram.editMessageText(ctx.chat.id, msg.message_id, undefined, html, {
    parse_mode: 'HTML',
    ...Markup.inlineKeyboard([
      [Markup.button.callback('Test Again', 'ui:ping'), Markup.button.callback('Status', 'ui:usage')]
    ])
  });
});

bot.command('usage', async (ctx) => {
  if (cooled(ctx.from?.id, 'usage')) return;
  stats.checks++;
  await ctx.replyWithHTML(
    await usageCard(),
    Markup.inlineKeyboard([
      [Markup.button.callback('Refresh', 'ui:usage'), Markup.button.callback('Speed', 'ui:ping')]
    ])
  );
});

bot.on('message', async (ctx) => {
  const o = ctx.message?.forward_origin;
  if (!o || ctx.chat?.type !== 'private' || cooled(ctx.from?.id, 'fwd')) return;
  stats.checks++;
  const html = await inspectForwardOrigin(ctx.telegram, o, false, ctx.chat.id);
  if (html) await ctx.replyWithHTML(html);
});

bot.on('callback_query', async (ctx) => {
  const d = ctx.callbackQuery?.data || '';
  try {
    if (d.startsWith('dom:')) {
      const domain = cleanDomain(d.slice(4));
      if (!domain) return ctx.answerCbQuery();
      await ctx.answerCbQuery('Refreshing...');
      return ctx.editMessageText(await domainReport(domain), {
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        ...Markup.inlineKeyboard([[Markup.button.callback('Refresh', `dom:${domain}`)]])
      });
    }
    if (d === 'ui:me') {
      await ctx.answerCbQuery();
      return ctx.editMessageText(await userCard(ctx.telegram, ctx.from, 'Your Info'), {
        parse_mode: 'HTML',
        ...homeKb()
      });
    }
    if (d === 'ui:ping') {
      await ctx.answerCbQuery('Testing...');
      const t0 = performance.now();
      await ctx.telegram.getMe();
      const html = card(
        'Speed Test',
        kv([['Telegram API', `<code>${(performance.now() - t0).toFixed(0)} ms</code>`]])
      );
      return ctx.editMessageText(html, {
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([
          [Markup.button.callback('Test Again', 'ui:ping'), Markup.button.callback('Menu', 'ui:home')]
        ])
      });
    }
    if (d === 'ui:usage') {
      await ctx.answerCbQuery('Refreshing...');
      return ctx.editMessageText(await usageCard(), {
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([
          [Markup.button.callback('Refresh', 'ui:usage'), Markup.button.callback('Menu', 'ui:home')]
        ])
      });
    }
    if (d === 'ui:home') {
      await ctx.answerCbQuery();
      return ctx.editMessageText(homeText(ctx.from?.first_name), {
        parse_mode: 'HTML',
        ...homeKb()
      });
    }
  } catch {
    try {
      await ctx.answerCbQuery('Up to date');
    } catch {}
  }
});

bot.catch((e) => console.error('[ERR]', e?.message || e));

const webhookHandler = HOOK ? bot.webhookCallback('/webhook') : null;

const server = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];
  if (webhookHandler && url === '/webhook' && req.method === 'POST') {
    return webhookHandler(req, res);
  }
  if (url === '/alive' || url === '/') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ alive: true, uptime: Math.floor(process.uptime()) }));
  }
  res.writeHead(404);
  res.end();
});

async function boot() {
  await new Promise((resolve) => server.listen(PORT, '0.0.0.0', resolve));
  console.log(`[HTTP] Alive on :${PORT}/alive`);

  bot.telegram
    .setMyCommands([
      { command: 'start', description: 'Open menu' },
      { command: 'info', description: 'User or forwarded info & DC' },
      { command: 'chat', description: 'Group or channel info' },
      { command: 'id', description: 'Quick ID lookup' },
      { command: 'domain', description: 'Domain WHOIS, DNS & SSL' },
      { command: 'ping', description: 'Response speed' },
      { command: 'usage', description: 'RAM, CPU & disk status' }
    ])
    .catch((e) => console.warn('[CMD]', e?.message || e));

  if (HOOK) {
    await bot.telegram.setWebhook(`${HOOK}/webhook`, { drop_pending_updates: true });
    console.log(`[BOT] Webhook active at ${HOOK}/webhook`);
  } else {
    await bot.telegram.deleteWebhook({ drop_pending_updates: true }).catch(() => {});
    bot.launch({ drop_pending_updates: true }).catch((e) => {
      console.error('[POLL]', e?.message || e);
      process.exit(1);
    });
    console.log('[BOT] Polling active');
  }
}

const stop = (sig) => {
  try {
    if (!HOOK) bot.stop(sig);
  } catch {}
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
};

process.once('SIGINT', () => stop('SIGINT'));
process.once('SIGTERM', () => stop('SIGTERM'));

boot().catch((e) => {
  console.error('[BOOT]', e?.message || e);
  process.exit(1);
});
