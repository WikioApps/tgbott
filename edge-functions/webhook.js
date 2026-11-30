// Style only bot-authored English. Slash commands, link targets and returned data stay literal.
const letters = Array.from('ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀѕᴛᴜᴠᴡxʏᴢ');
const caps = text => String(text).replace(/\/[a-z][a-z0-9_]*|[a-z]/gi, token =>
  token.startsWith('/') ? token : letters[token.toLowerCase().charCodeAt(0) - 97]);
const md = value => String(value ?? '').replace(/([\\_*\[\]()~\x60>#+\-=|{}.!])/g, '\\$1');
const mono = value => '\x60' + String(value).replace(/([\\\x60])/g, '\\$1') + '\x60';
const bold = value => '*' + md(value) + '*';
const copy = text => md(caps(text));
const label = text => bold(caps(text));
const row = (label, value) => value == null || value === '' ? '' : bold(caps(label)) + '  ' + md(value);
const idRow = (label, id) => id == null ? '' : bold(caps(label)) + '  ' + mono(id);
const lines = (...parts) => parts.filter(Boolean).join('\n');
const icons = {
  'Your profile':'🪪', 'Sender profile':'🪪', 'Original sender':'🪪', 'Sender':'🪪',
  'Your Telegram ID':'🪪', 'Sender’s Telegram ID':'🪪', 'Forwarded user':'🪪',
  'Original chat':'💬', 'Original channel':'📣', 'Chat details':'💬', 'Forwarded chat':'💬', 'Sender chat':'💬',
  'Forwarded message':'↪️', 'Message source':'↪️', 'Domain report':'🌐', 'Check a domain':'🌐',
  'Response time':'⚡', 'Photo storage':'🖼️', 'Media storage':'📁', 'What can I check?':'📋',
  'What would you like to check?':'📋'
};
const card = (title, ...parts) => [(icons[title] || '👋') + ' ' + label(title), ...parts.filter(Boolean)].join('\n\n');
const limit = (s, n) => Array.from(String(s ?? '')).slice(0, n).join('');
const block = text => '**' + String(text).split('\n').map(line => '>' + md(line)).join('\n') + '||';
const list = value => Array.isArray(value) ? value : [];
const time = n => Number.isSafeInteger(n) && n > 0
  ? '![' + md(new Date(n * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC') + '](tg://time?unix=' + n + '&format=wDT)' : '';
const btn = (icon, title, data, style) => ({
  text: icon + ' ' + caps(title), callback_data: data, ...(style && {style})
});
const menu = btn('‹','Menu','ui:home');
const keyboard = (...rows) => ({inline_keyboard:rows});
const back = keyboard([menu]);
const home = keyboard(
  [btn('🪪','My ID','ui:id','primary'),btn('👤','My profile','ui:me')],
  [btn('💬','This chat','ui:chat'),btn('🌐','Domain','ui:domain')],
  [btn('⚡','Speed','ui:ping'),btn('📋','Help','ui:help')]
);
const pingKeys = keyboard([btn('↻','Check again','ui:ping','primary')],[menu]);
const domainKeys = d => keyboard([btn('↻','Refresh records',d.length <= 60 ? 'dom:'+d : 'dom:','primary')],[menu]);
const commands = [
  ['start','Open the menu'], ['help','Show commands and examples'], ['info','Look up a profile or a forward'],
  ['chat','Show details about this chat'], ['id','Copy a user or chat ID'], ['domain','Check registration and DNS records'],
  ['ping','Measure Telegram response time'], ['dc','Find the storage DC of a photo or file']
].map(([command,description])=>({command,description}));
const dcNote = 'Telegram does not share the account’s data center with bots. A photo’s storage location cannot tell us where the account is hosted.';

const greeting = (name,first) => card(name,
  copy('Hi ') + md(first || caps('there')) + copy('! What would you like to check?'),
  copy('Tap My ID to copy your number. Send a domain to see its records, or forward a message here to see who sent it.'));
const help = card('What can I check?',
  lines(label('🪪 People and chats'),copy('/id — Copy a user or chat ID.'),copy('/info — Check a profile or a forward.'),copy('/chat — Get this chat’s details.'),copy('/dc — Reply to a file to check its storage DC.')),
  lines(label('🌐 Domains and speed'),copy('/domain — Check dates and DNS records.'),mono('/domain example.com'),copy('/ping — Check how fast Telegram replies.')),
  lines(label('📋 Menu'),copy('/start — Open the menu.'),copy('/help — Show this guide.')));
const prompt = card('Check a domain',copy('Send a domain in private, or use this command in a group:'),mono('/domain example.com'));

async function readJson(url, options = {}, ms = 4500) {
  let timer;
  const abort = typeof AbortController === 'function' ? new AbortController() : null;
  const failed = {status:0,data:null};
  try {
    const read = async () => {
      const r = await fetch(url, {...options, ...(abort ? {signal:abort.signal} : {})});
      return {status:r.status,data:r.ok ? await r.json() : null};
    };
    return await Promise.race([read(), new Promise(resolve => {
      timer = setTimeout(() => { resolve(failed); abort?.abort(); }, ms);
    })]);
  } catch { return failed; }
  finally { clearTimeout(timer); }
}

async function tg(token, method, payload = {}) {
  const {data} = await readJson('https://api.telegram.org/bot'+token+'/'+method, {
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)
  });
  if (!data?.ok) console.warn('Telegram request failed', method, data?.error_code || 'upstream');
  return data?.ok ? data.result : null;
}

const who = u => [u?.first_name,u?.last_name].filter(Boolean).join(' ');
const handle = u => u?.username ? '@'+u.username : null;
// Bot API file IDs are opaque. Recognize the v2/v4 storage header only;
// an unfamiliar layout should produce no number, never an account location.
function fileDc(id) {
  if (typeof id !== 'string' || id.length > 4096 || !/^[\w-]+$/.test(id)) return null;
  try {
    const bytes = atob(id.replace(/-/g,'+').replace(/_/g,'/'));
    const raw = [];
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes.charCodeAt(i);
      if (b) raw.push(b);
      else {
        const count = bytes.charCodeAt(++i);
        if (!count || raw.length + count > 4096) return null;
        for (let j = 0; j < count; j++) raw.push(0);
      }
    }
    if (raw.length < 17 || ![2,4].includes(raw.at(-1))) return null;
    const view = new DataView(Uint8Array.from(raw).buffer);
    const type = view.getUint32(0,true) & ~(1 << 25);
    const dc = view.getInt32(4,true);
    return type <= 17 && dc >= 1 && dc <= 5 ? dc : null;
  } catch { return null; }
}

function attachedFile(msg) {
  const photo = list(msg?.photo).at(-1);
  if (photo) return photo.file_id;
  for (const kind of ['video','document','animation','audio','voice','video_note','sticker']) {
    if (msg?.[kind]?.file_id) return msg[kind].file_id;
  }
  return null;
}

async function photoStorage(token, target, full) {
  const chat = full === undefined ? await tg(token,'getChat',{chat_id:target.id}) : full;
  let id = chat?.photo?.big_file_id || chat?.photo?.small_file_id;
  if (!id && target.id > 0) {
    const photos = await tg(token,'getUserProfilePhotos',{user_id:target.id,limit:1});
    id = list(photos?.photos?.[0]).at(-1)?.file_id;
  }
  const dc = fileDc(id);
  return dc ? 'DC '+dc : id ? 'Unknown file format' : 'No accessible photo';
}

async function dcReport(token,msg,reply,origin) {
  const file = attachedFile(reply) || attachedFile(msg.external_reply);
  if (file) {
    const dc = fileDc(file);
    return card('Media storage',row('File data center',dc ? 'DC '+dc : 'Unknown file format'),copy(dcNote));
  }
  const target = origin ? origin.sender_user || origin.sender_chat || origin.chat :
    (reply || msg).sender_chat || (reply || msg).from || msg.chat;
  if (!target) return card('Photo storage',copy('Telegram hid the original sender. Reply to a photo or file to check its storage DC.'));
  return card('Photo storage', row('Photo for',target.title || who(target) || String(target.id)),
    row('Photo data center',await photoStorage(token,target)),copy(dcNote),
    copy('Reply to a photo, video or document with /dc to check that file instead.'));
}

async function profile(token,u,title) {
  const full = await tg(token,'getChat',{chat_id:u.id});
  return card(title, lines(row('Name',who(u)),idRow('User ID',u.id),row('Username',handle(u)),
    row('Account',u.is_bot ? 'Bot' : u.is_premium ? 'Telegram Premium' : 'Telegram user'),
    row('Language',u.language_code),row('Photo storage',await photoStorage(token,u,full))),
    full?.bio && block(caps('Bio')+'\n'+limit(full.bio,500)),
    '['+caps('Open profile')+'](tg://user?id='+Number(u.id)+')');
}

async function chatInfo(token,chat,title,role) {
  const [full,count] = await Promise.all([tg(token,'getChat',{chat_id:chat.id}),tg(token,'getChatMemberCount',{chat_id:chat.id})]);
  const c = {...chat,...full};
  const photoDc = fileDc(c.photo?.big_file_id) || fileDc(c.photo?.small_file_id);
  const additional = lines(row('Other usernames',list(c.active_usernames).filter(n=>n!==c.username).slice(0,8).map(n=>'@'+n).join(', ')),
    idRow('Linked chat ID',c.linked_chat_id),row('Topics',c.is_forum ? 'On' : null),
    row('Slow mode',c.slow_mode_delay ? c.slow_mode_delay+' seconds' : null),
    row('Auto-delete',c.message_auto_delete_time ? c.message_auto_delete_time+' seconds' : null),
    row('Join requests',c.join_by_request ? 'Required' : null),row('Protected content',c.has_protected_content ? 'On' : null),
    row('Member list',c.has_hidden_members ? 'Hidden' : null),idRow('Pinned message ID',c.pinned_message?.message_id),
    row('Sticker set',c.sticker_set_name), row('Bot role',role?.status),
    role?.status==='administrator' && row('Bot permissions',Object.entries(role).filter(([k,v])=>k.startsWith('can_') && v===true).map(([k])=>k.slice(4).replaceAll('_',' ')).join(', ')));
  return card(title,lines(row('Name',c.title || who(c)),idRow('Chat ID',c.id),row('Type',c.type),
    row('Chat photo storage',photoDc ? 'DC '+photoDc : null),
    row('Username',handle(c)),row('Members',c.type==='private' ? null : count)),additional,
    c.description && block(caps('About')+'\n'+limit(c.description,500)));
}

function ids(user,chatId,own) {
  const keys = [{text:'📋 '+caps('Copy user ID'),copy_text:{text:String(user.id)},style:'success'}];
  if (chatId !== user.id) keys.push({text:'📋 '+caps('Copy chat ID'),copy_text:{text:String(chatId)}});
  return {text:card(own?'Your Telegram ID':'Sender’s Telegram ID',mono(user.id),chatId!==user.id && idRow('Chat ID',chatId)),reply_markup:keyboard(keys,[menu])};
}
async function forward(token,o,brief,chatId) {
  const meta = lines(o.date && label('Originally sent')+'  '+time(o.date),row('Signed by',o.author_signature));
  const source = o.chat || o.sender_chat;
  let body;
  if (o.type==='hidden_user') body=card('Original sender',row('Name',o.sender_user_name),copy('The sender keeps their ID private.'));
  else if(o.type==='user' && o.sender_user) body=brief ? card('Forwarded user',row('Name',who(o.sender_user)),idRow('User ID',o.sender_user.id)) : await profile(token,o.sender_user,'Original sender');
  else if(source) body=brief ? card('Forwarded chat',row('Name',source.title),idRow('Chat ID',source.id)) : await chatInfo(token,source,o.type==='channel'?'Original channel':'Original chat');
  else body=card('Forwarded message',copy('Telegram did not include the original sender.'));
  const link=o.type==='channel' && source?.username && o.message_id ? '['+caps('Open original post')+'](https://t.me/'+source.username+'/'+Number(o.message_id)+')' : '';
  return lines(body,meta,idRow('Original post ID',o.message_id),brief && idRow('Current chat',chatId),link);
}

function hostname(input) {
  const raw = String(input ?? '').trim();
  if (!raw || /[\s\\]/.test(raw) || raw.length > 2500) return null;
  try {
    const url = new URL(/^\w+:\/\//.test(raw) ? raw : 'https://'+raw);
    const host = url.hostname.toLowerCase().replace(/\.$/,'');
    if (!['https:','http:'].includes(url.protocol) || url.username || url.password || host.length>253) return null;
    return /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/.test(host) ? host : null;
  } catch { return null; }
}
const types = {A:1,AAAA:28,MX:15,NS:2,TXT:16,CNAME:5,SOA:6};
async function dnsRecord(host,type) {
  const {data} = await readJson('https://cloudflare-dns.com/dns-query?name='+host+'&type='+type,{headers:{Accept:'application/dns-json'}});
  const answers = list(data?.Answer).filter(a=>a?.type===types[type] && typeof a.data==='string');
  return {type,status:data?.Status ?? null,answers:answers.slice(0,12).map(a=>({value:limit(a.data,320),ttl:a.TTL})),total:answers.length};
}
const isoDay = value => typeof value === 'string' && Number.isFinite(Date.parse(value))
  ? new Date(value).toISOString().slice(0,10) : null;
const verifiedDomain = (name,host) => {
  const d = typeof name === 'string' && hostname(name);
  return d && (host === d || host.endsWith('.'+d)) ? d : null;
};

async function registryRecord(host) {
  const parts = host.split('.');
  // IANA's .IN delegation lists NIXI as the authoritative RDAP service.
  const inRegistry = parts.at(-1) === 'in';
  const base = inRegistry ? 'https://rdap.nixiregistry.in/rdap/domain/' : 'https://rdap.org/domain/';
  const deadline = Date.now()+4700;
  let note = 'No registration record was returned for the names checked.';
  for (let i=0; i<Math.min(parts.length-1,4); i++) {
    const domain = parts.slice(i).join('.');
    const source = base+domain;
    const remaining = deadline-Date.now();
    if (remaining<=0) return {note:'The registry took too long to reply.'};
    const {status,data} = await readJson(source,{headers:{Accept:'application/rdap+json, application/json'},redirect:'follow'},remaining);
    if (status===404) continue;
    const returned = verifiedDomain(data?.ldhName || data?.unicodeName,host);
    if (!returned || returned!==domain || (data.objectClassName && data.objectClassName!=='domain')) {
      note = status===429 ? 'The registry is busy. Try again later.' : 'The registry did not return a matching record.';
      break;
    }
    const registrar=list(data.entities).find(e=>list(e?.roles).includes('registrar'));
    const field=key=>list(registrar?.vcardArray?.[1]).find(v=>v?.[0]===key)?.[3];
    const event=key=>isoDay(list(data.events).find(e=>e?.eventAction===key)?.eventDate);
    return {domain,source,provider:inRegistry?'NIXI registry':'Registry via RDAP.org',
      registrar:limit(field('fn') || field('org') || registrar?.handle,140),
      created:event('registration'),updated:event('last changed'),expires:event('expiration'),
      statuses:list(data.status).slice(0,10).map(v=>limit(v,48)).join(', '),
      dnssec:typeof data.secureDNS?.delegationSigned==='boolean' ? (data.secureDNS.delegationSigned?'Signed':'Unsigned') : null,
      nameservers:list(data.nameservers).map(n=>n?.ldhName).filter(Boolean).slice(0,8).join(', ')};
  }
  return {note};
}

async function registration(host) {
  const registry = await registryRecord(host);
  if (registry.domain && (registry.created || registry.expires || registry.registrar)) return registry;
  const source = 'https://who-dat.as93.net/'+host;
  const {data} = await readJson(source,{headers:{Accept:'application/json'}},4200);
  const domain = verifiedDomain(data?.domain,host);
  if (data?.isRegistered===true && domain) {
    return {domain,source,provider:'Who Dat ('+(data.meta?.source==='whois'?'WHOIS':'registration lookup')+')',
      registrar:limit(data.registrar?.name,140),created:isoDay(data.dates?.created),updated:isoDay(data.dates?.updated),
      expires:isoDay(data.dates?.expires),statuses:list(data.status).slice(0,10).map(v=>limit(v,48)).join(', '),
      dnssec:data.dnssec?.signed===true?'Signed':null,
      nameservers:list(data.nameservers).map(n=>n?.name).filter(Boolean).slice(0,8).join(', ')};
  }
  return registry.domain ? registry : {note:registry.note+' The backup lookup also returned no usable record.'};
}
async function lookup(host) {
  const [reg,...records]=await Promise.all([registration(host),...Object.keys(types).map(t=>dnsRecord(host,t))]);
  return {host,registration:reg,records};
}
const regFields = r => [['Registered name',r.domain],['Registrar',r.registrar],['Registered',r.created],['Updated',r.updated],
  ['Expires',r.expires],['Registry status',r.statuses],['DNSSEC',r.dnssec],['Registry nameservers',limit(r.nameservers,260)]];
function dnsLine(r) {
  if(r.status===3) return r.type+'  —  Name not found';
  if(r.status!==0) return r.type+'  —  Lookup failed';
  if(!r.answers.length) return r.type+'  —  No record';
  const details=r.answers.map(a=>a.value+(Number.isInteger(a.ttl)?' (TTL '+a.ttl+'s)':'')).join(', ');
  return r.type+'  '+limit(details,200)+(details.length>200 || r.total>r.answers.length?'…':'');
}
function domainText(result) {
  const r=result.registration;
  return card('Domain report',label('Domain:')+' '+mono(result.host),
    r.note ? copy(r.note) : lines(...regFields(r).map(([k,v])=>row(k,v))),
    bold(caps('DNS records for ')+result.host)+'\n'+block(result.records.map(dnsLine).join('\n')),
    r.source && '['+md(r.provider)+']('+r.source+')');
}

const json = (value,status=200) => new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
const member = m => ['member','administrator','creator'].includes(m?.status) || (m?.status==='restricted' && m.is_member);
function canPost(chat,m) {
  if(!member(m)) return false;
  if(chat.type==='channel') return m.status==='creator' || (m.status==='administrator' && m.can_post_messages===true);
  if(m.status==='restricted') return m.can_send_messages===true;
  return m.status!=='member' || chat.permissions?.can_send_messages!==false;
}
const send = (token,chatId,text,keys,extra={}) => tg(token,'sendMessage',{chat_id:chatId,text,parse_mode:'MarkdownV2',
  link_preview_options:{is_disabled:true},...(keys && {reply_markup:keys}),...extra});
export async function onRequest(context) {
  const token=(context.env?.BOT_TOKEN || '').trim(), name=(context.env?.BOT_NAME || '').trim() || 'Zyro Bot';
  const request=context.request;
  if(request.method==='GET') {
    const url=new URL(request.url), q=url.searchParams;
    const origin=context.publicOrigin || url.origin;
    const runtime=context.runtime || 'edgeone';
    if(q.has('domain')) {
      const host=hostname(q.get('domain'));
      return host ? json(await lookup(host)) : json({error:'Enter a domain such as example.com.'},400);
    }
    if(q.get('status')==='1') {
      const me=token && await tg(token,'getMe');
      const label={shpyrd:'Shpyrd (Bun)',shiprr:'Shiprr (Bun)',edgeone:'EdgeOne Edge Functions'}[runtime];
      return json({runtime:label,telegram:Boolean(me),name:me?.first_name || null,username:me?.username || null});
    }
    if(q.get('open')==='1') {
      const me=token && await tg(token,'getMe');
      if(me?.username && /^\w+$/.test(me.username)) return Response.redirect('https://t.me/'+me.username,302);
      return new Response(null,{status:302,headers:{Location:'/?launch=unavailable#commands'}});
    }
    if(q.get('setup')==='1') {
      if(runtime==='shpyrd' && !context.publicOrigin) return json({ok:false,error:'Set PUBLIC_ORIGIN to the public HTTPS address of this app.'},503);
      if(!token) return json({ok:false,error:'BOT_TOKEN is missing.'},503);
      const webhook=origin+'/webhook';
      const registered=await tg(token,'setWebhook',{url:webhook,drop_pending_updates:false,allowed_updates:['message','channel_post','my_chat_member','callback_query']});
      const menuSaved=await tg(token,'setMyCommands',{commands});
      return json({ok:Boolean(registered && menuSaved),webhook,commands_registered:Boolean(menuSaved)});
    }
    return json({alive:true,runtime,version:'smallcaps-1'});
  }
  if(request.method==='POST' && token) {
    try {
      const update=await request.json();
      const work=handleUpdate(token,name,update).catch(()=>console.warn('Could not process Telegram update'));
      if(typeof context.waitUntil==='function') context.waitUntil(work); else await work;
    } catch { /* Invalid updates still get an acknowledgment. */ }
  }
  return new Response('OK');
}
async function handleUpdate(token,name,u) {
  if(!u) return;
  const change=u.my_chat_member;
  if(change) {
    const c=change.chat;
    if(c?.type!=='private' && c && canPost(c,change.new_chat_member) && !canPost(c,change.old_chat_member))
      await send(token,c.id,await chatInfo(token,c,'Chat details',change.new_chat_member));
    return;
  }
  const cb=u.callback_query;
  if(cb) {
    await tg(token,'answerCallbackQuery',{callback_query_id:cb.id});
    const msg=cb.message, d=cb.data || '';
    if(!msg?.chat || !msg.message_id) return;
    let text,keys=back;
    if(d.startsWith('dom:')) {
      const host=hostname(d.slice(4) || msg.text?.match(/^(?:Domain|ᴅᴏᴍᴀɪɴ):?[^\S\n]+(\S+)$/m)?.[1]);
      if(!host) return;
      text=domainText(await lookup(host));keys=domainKeys(host);
    } else if(d==='ui:id') {
      const result=ids(cb.from,msg.chat.id,true);text=result.text;keys=result.reply_markup;
    } else if(d==='ui:me') text=await profile(token,cb.from,'Your profile');
    else if(d==='ui:chat') text=await chatInfo(token,msg.chat,'Chat details');
    else if(d==='ui:domain') text=prompt;
    else if(d==='ui:help') text=help;
    else if(d==='ui:home') {text=greeting(name,cb.from.first_name);keys=home;}
    else if(d==='ui:ping') {
      const start=Date.now(), ok=await tg(token,'getMe');
      text=card('Response time',copy(ok?'Telegram replied in '+(Date.now()-start)+' ms.':'Telegram did not reply in time.'));keys=pingKeys;
    } else return;
    await tg(token,'editMessageText',{chat_id:msg.chat.id,message_id:msg.message_id,text,reply_markup:keys,parse_mode:'MarkdownV2',link_preview_options:{is_disabled:true}});
    return;
  }
  const msg=u.message || u.channel_post;
  if(!msg?.chat) return;
  const c=msg.chat, privateChat=c.type==='private';
  const extra=msg.is_topic_message ? {message_thread_id:msg.message_thread_id} : {};
  const say=(text,keys)=>send(token,c.id,text,keys,extra);
  if(msg.forward_origin) {
    if(privateChat) await say(await forward(token,msg.forward_origin,false,c.id),back);
    return;
  }
  const text=(msg.text || msg.caption || '').trim();
  const [first,...args]=text.split(/\s+/);
  const [command,mention]=first.toLowerCase().split('@');
  if(mention && first.startsWith('/')) {
    const me=await tg(token,'getMe');
    if(me?.username?.toLowerCase()!==mention) return;
  }
  const reply=msg.reply_to_message;
  const origin=reply?.forward_origin || msg.external_reply?.origin;
  if(command==='/start') return say(greeting(name,msg.from?.first_name),home);
  if(command==='/help') return say(help,back);
  if(command==='/dc') return say(await dcReport(token,msg,reply,origin),back);
  if(command==='/chat') return say(await chatInfo(token,c,'Chat details'),back);
  if(command==='/id' || command==='/info') {
    if(origin) return say(await forward(token,origin,command==='/id',c.id),back);
    const source=(reply || msg).sender_chat || (!reply && c.type==='channel' ? c : null);
    if(source) return say(command==='/id' ? card('Sender chat',idRow('Sender chat ID',source.id),idRow('Current chat',c.id)) : await chatInfo(token,source,'Sender chat'),back);
    const user=(reply || msg).from;
    if(!user) return say(card('Sender',copy('Telegram didn’t include a sender for this message.')),back);
    if(command==='/info') return say(await profile(token,user,reply?'Sender profile':'Your profile'),back);
    const info=ids(user,c.id,!reply);
    return say(info.text,info.reply_markup);
  }
  if(command==='/ping') {
    const start=Date.now();
    const sent=await say(copy('Checking Telegram…'));
    const sentMs=Date.now()-start, t=Date.now(), ok=await tg(token,'getMe');
    const result=card('Response time',lines(row('Send a message',sent?sentMs+' ms':'Unavailable'),row('Ask Telegram',ok?(Date.now()-t)+' ms':'Unavailable')));
    if(sent?.message_id) return tg(token,'editMessageText',{chat_id:c.id,message_id:sent.message_id,text:result,parse_mode:'MarkdownV2',reply_markup:pingKeys});
    return say(result,pingKeys);
  }
  const host=hostname(command==='/domain'?args.join(' '):privateChat?text:'');
  if(host) return say(domainText(await lookup(host)),domainKeys(host));
  if(command==='/domain') return say(prompt,back);
  if(privateChat && (msg.photo || msg.video || msg.document || msg.audio || msg.voice || msg.sticker)) return say(card('Message source',copy('Telegram didn’t include a forward label. Use Forward on the original message to check its source.')),back);
  if(privateChat && text) return say(card('What would you like to check?',copy('Pick a button or forward a message to see its source.')),home);
}
