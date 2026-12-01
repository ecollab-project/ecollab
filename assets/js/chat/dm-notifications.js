/**
 * dm-notifications.js — Ecollab DM Feature & Live Notifications
 *
 * DROP-IN: Add <script src="<?= BASE_URL ?>/assets/js/chat/dm-notifications.js"></script>
 * after chat.js and chat-features.js in chat.php.
 *
 * Requires:
 *  - window.ECOLLAB.baseUrl    (already set in chat.php)
 *  - window.ECOLLAB.userId     (already set in chat.php)
 *  - window.apiFetch           (already defined in chat.js)
 *  - window.showToast          (already defined in chat.js)
 *  - window._wsSocket          (the Ratchet WebSocket from socket.js)
 *
 * Overrides:
 *  - window.openNewDMModal()    — was "DMs coming soon"
 *  - window.toggleNotifications()
 *  - window.markAllRead()
 */

'use strict';

// ═══════════════════════════════════════════════════════════════
//  UTILITIES
// ═══════════════════════════════════════════════════════════════

const BASE  = () => window.ECOLLAB?.baseUrl || '';
const ME_ID = () => window.ECOLLAB?.userId  || 0;

function _esc(s) {
  return String(s ?? '')
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}

function _parseUtcDate(dateStr) {
  if (!dateStr) return null;
  const raw = String(dateStr).trim();

  if (/[zZ]$|[+-]\d{2}:\d{2}$/.test(raw)) {
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const d = new Date(raw.replace(' ', 'T') + 'Z');
  return Number.isNaN(d.getTime()) ? null : d;
}

function _timeAgo(dateStr) {
  const date = _parseUtcDate(dateStr);
  if (!date) return '';

  const diff = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (diff < 60) return 'just now';
  if (diff < 3600) return Math.floor(diff / 60) + 'm ago';
  if (diff < 86400) return Math.floor(diff / 3600) + 'h ago';
  return Math.floor(diff / 86400) + 'd ago';
}

function _avatar(name, gradient, size = 34, avatarUrl = '') {
  const [c1,c2] = (gradient || '#a855f7,#ec4899').split(',');
  const init = String(name||'?').charAt(0).toUpperCase();
  const bg = avatarUrl ? `url("&quot;${_esc(avatarUrl)}&quot;")` : `linear-gradient(135deg,${c1},${c2})`;
  const style = avatarUrl ? `background-image:url('${_esc(avatarUrl)}');background-size:cover;background-position:center;` : `background:${bg};`;
  return `<div style="width:${size}px;height:${size}px;border-radius:50%;${style}display:flex;align-items:center;justify-content:center;font-size:${Math.floor(size*0.4)}px;font-weight:800;color:#fff;flex-shrink:0;">${avatarUrl?'':init}</div>`;
}

// ═══════════════════════════════════════════════════════════════
//  STATE
// ═══════════════════════════════════════════════════════════════

const DM = {
  conversations: [],       // [{conversation_id, partner_id, partner_name, ...}]
  activeConvId: null,
  activePartnerId: null,
  activePartnerName: '',
  activePartnerIsAI: false,
  groups: [],               // [{id, name, display_name, members, last_message, ...}]
  activeGroupId: null,
  aiPending: new Set(),
  aiJobs: new Map(),
  sending: new Set(),
  typingTimers: {},         // conversation_id => clearTimeout handle
};

const NOTIF = {
  items: [],               // [{id, type, title, body, is_read, created_at}]
  unreadCount: 0,
  pollInterval: null,
  hasMore: false,
  nextOffset: 0,
  loadingMore: false,
};

// ═══════════════════════════════════════════════════════════════
//  WEBSOCKET — hook into the existing socket from socket.js
// ═══════════════════════════════════════════════════════════════

/**
 * Called once after socket.js has opened the WS connection.
 * We piggyback on the existing _wsSocket.
 */
function _hookWebSocket() {
  window.addEventListener('ecollab:socket-message', event => {
    const data = event.detail;
    switch (data.type) {
      case 'auth_ok': _syncOpenDmMessages(); break;
      case 'dm_message': _onWsDmMessage(data); break;
      case 'dm_typing': _onWsDmTyping(data); break;
      case 'dm_group_message': _onWsDmGroupMessage(data); break;
      case 'dm_group_typing': _onWsDmGroupTyping(data); break;
      case 'connection_request': _onWsConnRequest(data); break;
      case 'connection_accepted': _onWsConnAccepted(data); break;
      case 'notification': _onWsNotification(data); break;
    }
  });
}
function _wsSend(payload) {
  if (['dm_message', 'dm_group_message'].includes(payload.type)) {
    return window.sendPersistedChatMessage?.(payload);
  }
  return window.wsSend?.(payload);
}

let dmSyncBusy = false, dmSyncDirty = false;
const dmDeliveryCursors = new Map();
async function _syncOpenDmMessages() {
  dmSyncDirty = true;
  if (dmSyncBusy || document.hidden) return;
  dmSyncBusy = true;
  try {
    do {
      dmSyncDirty = false;
      const groupId = DM.activeGroupId, partnerId = DM.activePartnerId;
      if (!groupId && !partnerId) break;
      const key = groupId ? 'group:' + groupId : 'dm:' + partnerId;
      const visibleIds = [...document.querySelectorAll('#dmMessagesArea [data-msg-id]')].map(el => Number(el.dataset.msgId)).filter(n => Number.isSafeInteger(n) && n > 0);
      let cursor = dmDeliveryCursors.get(key) ?? Math.max(0, ...visibleIds);
      for (let page = 0; page < 20; page++) {
        const url = groupId ? `/API/dm/group-message.php?group_id=${groupId}` : `/API/dm/open-conversation.php?partner_id=${partnerId}`;
        const data = await apiFetch(BASE() + url + '&after=' + cursor+'&read='+(window.EcollabTimeline?.canRead(document.getElementById('dmMessagesArea'))===false?0:1));
        if (groupId !== DM.activeGroupId || partnerId !== DM.activePartnerId) {dmSyncDirty = true; break;}
        const previous = cursor;
        (data.messages || []).forEach(message => {_appendDmMessage(message); cursor = Math.max(cursor, Number(message.id) || 0);});
        if(!groupId){_renderDmReadReceipt(data.partner_last_read_id);_applyJarredJob(DM.activeConvId,data.ai_job,data.ai_retry_message_id);}
        dmDeliveryCursors.set(key, cursor);
        if (!data.has_more || cursor <= previous) break;
        if (page === 19) setTimeout(_syncOpenDmMessages, 0);
      }
    } while (dmSyncDirty && !document.hidden);
  } catch (_) {if (window.ECOLLAB?.centrifugoEnabled) setTimeout(_syncOpenDmMessages, 3000);} finally {dmSyncBusy = false;}
}
window.addEventListener('ecollab:delivery-sync', ({detail}) => {
  if (detail?.kind === 'all' || (detail?.kind === 'dm' && Number(detail.target_id) === Number(DM.activeConvId))
    || (detail?.kind === 'group' && Number(detail.target_id) === Number(DM.activeGroupId))) _syncOpenDmMessages();
});

// ═══════════════════════════════════════════════════════════════
//  WEBSOCKET INBOUND HANDLERS
// ═══════════════════════════════════════════════════════════════

function _onWsDmMessage(data) {
  const convId = Number(data.conversation_id);

  // Update conversation list preview
  const conv = DM.conversations.find(c => c.conversation_id == convId);
  if (conv) {
    conv.last_message = data.body;
    conv.last_msg_at  = data.created_at;
    // Increment unread if not viewing this conversation
    if (Number(DM.activeConvId) !== convId) {
      conv.unread_count = (parseInt(conv.unread_count) || 0) + 1;
    }
    _renderDmList();
  } else {
    // New conversation appeared — refresh list
    loadDmList();
  }

  // If this conversation is open, append message
  if (Number(DM.activeConvId) === convId) {
    _appendDmMessage(data);
  } else if (window.EcollabDmSettings?.alertsEnabled('dm', conv?.partner_id) !== false) {
    // Show floating toast
    const name = data.sender_name || 'Someone';
    showToast(`💬 ${name}: ${String(data.body || '').slice(0, 60)}`, 'info');
  }

  // Don't notify yourself about your own message (this event fires for
  // both sender and recipient)
  if (typeof showDesktopNotification === 'function' && data.sender_id != ME_ID() && window.EcollabDmSettings?.alertsEnabled('dm', conv?.partner_id) !== false) {
    showDesktopNotification('notification_messages', data.sender_name || 'New message', String(data.body || '').slice(0, 100));
  }

  if (Number(data.sender_id) !== Number(ME_ID())) _pollNotifications();
}

function _onWsDmTyping(data) {
  if (DM.activeConvId !== data.conversation_id || DM.activePartnerIsAI || DM.activeGroupId) return;
  const indicator = document.getElementById('dmTypingIndicator');
  if (!indicator) return;

  if (data.is_typing) {
    delete indicator.dataset.aiConversation;
    indicator.style.display = 'flex';
    indicator.textContent   = `${String(data.sender_name||'Someone')} is typing…`;
    clearTimeout(DM.typingTimers[data.conversation_id]);
    DM.typingTimers[data.conversation_id] = setTimeout(() => {
      if (DM.activeConvId === data.conversation_id && !DM.activeGroupId && !DM.activePartnerIsAI) indicator.style.display = 'none';
    }, 3000);
  } else {
    indicator.style.display = 'none';
    clearTimeout(DM.typingTimers[data.conversation_id]);
  }
}

function _onWsDmGroupMessage(data) {
  const groupId = data.group_id;

  const grp = DM.groups.find(g => g.id == groupId);
  if (grp) {
    grp.last_message = data.body;
    grp.last_msg_at  = data.created_at;
    if (DM.activeGroupId != groupId) {
      grp.unread_count = (parseInt(grp.unread_count) || 0) + 1;
    }
    _renderGroupList();
  } else {
    loadDmList();
  }

  if (DM.activeGroupId == groupId) {
    _appendDmMessage(data);
  } else if (window.EcollabDmSettings?.alertsEnabled('group', groupId) !== false) {
    const name = data.sender_name || 'Someone';
    showToast(`💬 ${name} (${grp ? grp.display_name : 'Group'}): ${String(data.body || '').slice(0, 60)}`, 'info');
  }

  // Don't notify yourself about your own message (this event fires for
  // every group member, including the sender)
  if (typeof showDesktopNotification === 'function' && data.sender_id != ME_ID() && window.EcollabDmSettings?.alertsEnabled('group', groupId) !== false) {
    const groupName = grp ? grp.display_name : 'Group';
    showDesktopNotification('notification_groups', `${data.sender_name || 'Someone'} (${groupName})`, String(data.body || '').slice(0, 100));
  }
  if (Number(data.sender_id) !== Number(ME_ID())) _pollNotifications();
}

function _onWsDmGroupTyping(data) {
  if (DM.activeGroupId != data.group_id) return;
  const indicator = document.getElementById('dmTypingIndicator');
  if (!indicator) return;

  const key = 'group_' + data.group_id;
  if (data.is_typing) {
    delete indicator.dataset.aiConversation;
    indicator.style.display = 'flex';
    indicator.textContent   = `${String(data.sender_name||'Someone')} is typing…`;
    clearTimeout(DM.typingTimers[key]);
    DM.typingTimers[key] = setTimeout(() => { if (DM.activeGroupId == data.group_id) indicator.style.display = 'none'; }, 3000);
  } else {
    indicator.style.display = 'none';
    clearTimeout(DM.typingTimers[key]);
  }
}

function _onWsConnRequest(data) {
  // Show connection request banner (same UI as before, but now real-time)
  if (typeof window._showConnectionRequestBanner === 'function') {
    window._showConnectionRequestBanner(data);
  }
  _addInlineNotification({
    type: 'connection_request',
    title: (data.requester?.fullName || 'Someone') + ' wants to connect',
    body: 'Tap to accept or decline',
    ref_id: data.request_id,
    created_at: new Date().toISOString(),
  });
}

function _onWsConnAccepted(data) {
  const name = data.accepted_by?.fullName || 'Someone';
  showToast(`🤝 ${name} accepted your connection!`, 'success');
  _addInlineNotification({
    type: 'connection_accepted',
    title: name + ' accepted your connection',
    body: 'You are now connected',
    created_at: new Date().toISOString(),
  });
}

function _onWsNotification(data) {
  _addInlineNotification(data);
}

// ═══════════════════════════════════════════════════════════════
//  NOTIFICATION SYSTEM
// ═══════════════════════════════════════════════════════════════

/** Add a notification item to the in-memory list + update badge + dropdown */
function _addInlineNotification(notif) {
  if(notif.id&&NOTIF.items.some(item=>String(item.id)===String(notif.id)))return;
  const category=notif.type==='message'&&String(notif.link_url||'').includes('group_id=')?'notification_groups':{group_message:'notification_groups',connection_request:'notification_connections',connection_accepted:'notification_connections',class_update:'notification_announcements',announcement:'notification_announcements',mention:'notification_mentions',reply:'notification_replies',thread:'notification_threads',thread_comment:'notification_threads',thread_reply:'notification_replies',reaction:'notification_reactions',match:'notification_matches'}[notif.type]||'notification_messages';
  if(typeof showDesktopNotification==='function')showDesktopNotification(category,notif.title||'Ecollab notification',String(notif.body||'').slice(0,100));
  NOTIF.items.unshift({
    id:         notif.id || Date.now(),
    type:       notif.type,
    title:      notif.title,
    body:       notif.body || '',
    is_read:    0,
    created_at: notif.created_at || new Date().toISOString(),
    ref_id:     notif.ref_id || 0,
    link_url:   notif.link_url || '',
    actor_id:   notif.actor_id || 0,
    icon:       notif.icon || '',
  });
  if (NOTIF.items.length > 30) NOTIF.items.pop();
  NOTIF.unreadCount++;
  _updateNotifBadge();
  _renderNotifDropdown();
}

function _updateNotifBadge() {
  const badge = document.getElementById('notifBadge');
  if (!badge) return;
  if (NOTIF.unreadCount > 0) {
    badge.style.display = 'flex';
    badge.textContent   = NOTIF.unreadCount > 99 ? '99+' : String(NOTIF.unreadCount);
  } else {
    badge.style.display = 'none';
  }
}

function _notifIcon(notif) {
  const type = String(notif.type || '');
  const link = String(notif.link_url || '');
  let kind = 'bell';
  if (/missed_call/.test(link) || type === 'missed_call') kind = 'call';
  else if (/thread/.test(link) || /thread/.test(type)) kind = 'thread';
  else if (/group_id=/.test(link) || type === 'group_message') kind = 'group';
  else if (/invite/.test(type) || /[?&](?:invite|channel_invite)=/.test(link)) kind = 'invite';
  else if (type === 'connection_accepted') kind = 'accepted';
  else if (type === 'connection_request') kind = 'group';
  else if (['dm','message','dm_message'].includes(type)) kind = 'message';
  const paths = {
    bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/>',
    message: '<path d="M21 11a8 8 0 0 1-8 8H8l-5 3v-6a8 8 0 0 1-1-5 8 8 0 0 1 8-8h3a8 8 0 0 1 8 8Z"/><path d="M7 10h9M7 14h6"/>',
    thread: '<path d="M4 4h16v11H9l-5 4V4Z"/><path d="M8 8h8M8 11h5"/>',
    group: '<circle cx="9" cy="8" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3M16 5a3 3 0 0 1 0 6M18 21v-3a6 6 0 0 0-2-4"/>',
    invite: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V6a4 4 0 0 1 8 0v4M12 14v3"/>',
    accepted: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
    call: '<path d="m6 3 3 4-2 3a15 15 0 0 0 7 7l3-2 4 3c-1 5-5 4-8 2A24 24 0 0 1 4 11C2 8 1 4 6 3Z"/><path d="m16 3 5 5m0-5-5 5"/>'
  };
  return '<span class="notif-icon notif-icon--' + kind + '" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + paths[kind] + '</svg></span>';
}

function _renderNotifDropdown() {
  const list = document.getElementById('notifList');
  if (!list) return;

  if (NOTIF.items.length === 0) {
    list.innerHTML = '<div style="padding:24px 16px;text-align:center;color:var(--text-muted);font-size:13px;">No notifications yet</div>';
    return;
  }

  list.innerHTML = NOTIF.items.map(n => `
    <div class="notif-item ${n.is_read ? '' : 'unread'}" data-notif-id="${_esc(n.id)}" role="button" tabindex="0">
      ${_notifIcon(n)}
      <div class="notif-content">
        <div class="notif-text">${_esc(n.title)}</div>
        ${n.body ? `<div class="notif-body">${_esc(String(n.body).slice(0,160))}</div>` : ''}
        <div class="notif-time">${_timeAgo(n.created_at)}</div>
      </div>
      ${n.is_read ? '' : '<span class="notif-dot" aria-label="Unread"></span>'}
    </div>`).join('') + (NOTIF.hasMore ? '<button type="button" class="notif-load-more" data-notif-more>Load more notifications</button>' : '');
}

function _notificationUrl(link) {
  if (!link || !/^(?:\/|https?:\/\/)/i.test(link)) return null;
  try {
    const url = new URL(link, window.location.origin);
    const root = new URL(BASE() || '/', window.location.origin);
    if (url.origin !== root.origin || url.username || url.password) return null;
    const prefix = root.pathname.replace(/\/$/, '');
    return url.pathname.startsWith(prefix + '/modules/') ? url : null;
  } catch (_) { return null; }
}
function _focusNotificationMessage(id) {
  const messageId = Number(id);
  if (messageId > 0) document.querySelector('[data-msg-id="' + messageId + '"]')?.scrollIntoView({block:'center'});
}

window._handleNotifClick = async function(notifId, type, refId, destination = null) {
  const notif = destination || NOTIF.items.find(n => String(n.id) === String(notifId));
  if (notif && !notif.is_read) {
    notif.is_read = 1;
    NOTIF.unreadCount = Math.max(0, NOTIF.unreadCount - 1);
    _updateNotifBadge();
    _renderNotifDropdown();
    apiFetch(BASE() + '/API/notifications/mark-read.php', {
      method: 'POST',
      body: JSON.stringify({ ids: [notifId] }),
    }).catch(() => {});
  }

  const dd = document.getElementById('notifDropdown');
  if (dd) { dd.style.display = 'none'; dd.classList.remove('open'); }

  const t = String(type || '').toLowerCase();
  const link = String(notif?.link_url || '');

  // Temporary private voice invitation.
  if (t === 'temporary_voice_invite') {
    const m = link.match(/[?&]temp_voice=(\d+)/i);
    const channelId = Number(m?.[1] || refId || 0);
    if (channelId > 0 && typeof window.joinVoice === 'function') {
      window.joinVoice('temp-voice-' + channelId, null, channelId, 'Private Temporary Voice');
    } else if (channelId > 0 && typeof joinVoice === 'function') {
      joinVoice('temp-voice-' + channelId, null, channelId, 'Private Temporary Voice');
    }
    return;
  }

  // Connection notifications belong to the Study Partners workflow.
  if (t === 'connection_request' || t === 'connection_accepted' ||
      /friend_request|connection/i.test(link)) {
    if (typeof window.openPeerMatchingModal === 'function') {
      window.openPeerMatchingModal();
      if (typeof window._pmShowTab === 'function') {
        setTimeout(() => window._pmShowTab('requests'), 60);
      }
    }
    return;
  }

  const url = _notificationUrl(link);
  if (link && !url) { showToast('This notification has an invalid destination.', 'error'); return; }
  const params = url?.searchParams || new URLSearchParams();
  const groupId = Number(params.get('group_id') || params.get('group') || (t === 'group_message' ? refId : 0));
  const threadId = Number(params.get('thread_id') || params.get('thread') || (['thread','thread_reply','thread_mention'].includes(t) ? refId : 0));
  if (groupId > 0) {
    if (!DM.groups.some(group => Number(group.id) === groupId)) await loadDmList();
    await window.openGroupConversation?.(groupId);
    _focusNotificationMessage(params.get('message_id'));
    return;
  }
  if (threadId > 0) {
    window.switchView?.('threads', document.querySelector('[onclick*="threads"]'));
    await window.openThreadDetail?.(threadId);
    const replyId = Number(params.get('reply_id'));
    if (replyId > 0) document.querySelector('[data-reply-id="' + replyId + '"]')?.scrollIntoView({block:'center'});
    return;
  }
  const conversationId = Number(params.get('dm') || params.get('conversation_id'));
  const explicitPartner = Number(params.get('partner_id') || params.get('user_id'));
  if (conversationId > 0 || explicitPartner > 0 || ['dm','dm_message','message','missed_call'].includes(t)) {
    await loadDmList();
    const conv = DM.conversations.find(c => conversationId > 0 && Number(c.conversation_id) === conversationId);
    const partnerId = explicitPartner || Number(conv?.partner_id) ||
      (['dm','dm_message','message','missed_call'].includes(t) ? Number(notif?.actor_id) : 0);
    if (partnerId > 0) {
      const partner = conv || DM.conversations.find(c => Number(c.partner_id) === partnerId);
      await window.openDmConversation?.(partnerId, partner?.partner_name || 'User', partner?.partner_gradient || '');
      _focusNotificationMessage(params.get('message_id'));
    } else showToast('This conversation is no longer available.', 'info');
    return;
  }
  if (url) window.location.href = url.href;
  else showToast('This notification has no destination.', 'info');

};

// Poll notifications from DB on a slow cadence (backup to WebSocket)
let notificationPoll=null,notificationPollAt=0,notificationPollTimer=null,notificationPollDirty=false;
async function _pollNotifications() {
  if(notificationPoll){notificationPollDirty=true;return notificationPoll;}
  if(Date.now()-notificationPollAt<1000){clearTimeout(notificationPollTimer);notificationPollTimer=setTimeout(_pollNotifications,1000-(Date.now()-notificationPollAt));return;}
  notificationPollAt=Date.now();
  notificationPoll=(async()=>{try {
    const data = await apiFetch(BASE() + '/API/notifications/get.php');
    if (data.notifications) {
      const old = NOTIF.items.slice(30);
      const freshIds = new Set(data.notifications.map(n=>String(n.id)));
      NOTIF.items = data.notifications.concat(old.filter(n=>!freshIds.has(String(n.id))));
      NOTIF.unreadCount = data.unread_count;
      NOTIF.nextOffset = NOTIF.items.length;
      NOTIF.hasMore = data.total_count ? NOTIF.items.length < data.total_count : !!data.has_more;
      _updateNotifBadge();
      _renderNotifDropdown();
    }
  } catch (_) {} })();
  try{return await notificationPoll;}finally{notificationPoll=null;if(notificationPollDirty){notificationPollDirty=false;clearTimeout(notificationPollTimer);notificationPollTimer=setTimeout(_pollNotifications,250);}}
}

async function _loadMoreNotifications() {
  if (NOTIF.loadingMore || !NOTIF.hasMore) return;
  NOTIF.loadingMore = true;
  try {
    const data = await apiFetch(BASE() + '/API/notifications/get.php?offset=' + NOTIF.nextOffset);
    if (data.success === false) throw new Error(data.error);
    const ids = new Set(NOTIF.items.map(n=>String(n.id)));
    NOTIF.items.push(...(data.notifications || []).filter(n=>!ids.has(String(n.id))));
    NOTIF.nextOffset = data.next_offset;
    NOTIF.hasMore = !!data.has_more;
    NOTIF.unreadCount = data.unread_count;
    _updateNotifBadge(); _renderNotifDropdown();
  } catch (_) { showToast('Could not load older notifications. Try again.', 'error'); }
  finally { NOTIF.loadingMore = false; }
}

// ═══════════════════════════════════════════════════════════════
//  OVERRIDE: toggleNotifications & markAllRead
// ═══════════════════════════════════════════════════════════════

window.toggleNotifications = function() {
  const dd = document.getElementById('notifDropdown');
  if (!dd) return;
  const isOpen = dd.style.display === 'block';
  dd.style.display = isOpen ? 'none' : 'block';
  dd.classList.toggle('open', !isOpen);
  if (!isOpen) {
    _renderNotifDropdown();
    _pollNotifications();
  }
};

window.markAllRead = function(event) {
  if (event) event.stopPropagation();
  NOTIF.items.forEach(n => { n.is_read = 1; });
  NOTIF.unreadCount = 0;
  _updateNotifBadge();
  _renderNotifDropdown();
  apiFetch(BASE() + '/API/notifications/mark-read.php', {
    method: 'POST',
    body: JSON.stringify({ ids: null }),
  }).catch(() => {});
  if (window.showToast) showToast('✓ All notifications marked as read', 'info');
};

window.__real_toggleNotifications = window.toggleNotifications;
window.__real_markAllRead = window.markAllRead;

// ═══════════════════════════════════════════════════════════════
//  DM LIST
// ═══════════════════════════════════════════════════════════════

async function loadDmList() {
  try {
    const data = await apiFetch(BASE() + '/API/dm/get-conversations.php');
    if (data.conversations) {
      DM.conversations = data.conversations;
      _renderDmList();
    }
  } catch (_) {}
  try {
    const gdata = await apiFetch(BASE() + '/API/dm/groups.php?action=list');
    if (gdata.groups) {
      DM.groups = gdata.groups;
      _renderGroupList();
    }
  } catch (_) {}
}

function _renderGroupList() {
  const container = document.getElementById('groupList');
  if (!container) return;

  if (!DM.groups.length) {
    container.innerHTML = `<div style="padding:8px 16px;font-size:12px;color:var(--text-muted);">No group messages yet</div>`;
    return;
  }

  container.innerHTML = DM.groups.map(g => {
    const isActive = DM.activeGroupId === g.id;
    const members = g.members || [];
    const preview = g.last_message ? String(g.last_message).slice(0, 40) : 'No messages yet';
    return `
      <div class="channel-item dm-item ${isActive ? 'active' : ''}"
           data-group-id="${g.id}"
           onclick="openGroupConversation(${g.id})">
        <div style="width:28px;height:28px;border-radius:50%;background:linear-gradient(135deg,#a855f7,#ec4899);display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:800;color:#fff;flex-shrink:0;">${members.length}</div>
        <div style="flex:1;min-width:0;">
          <div style="font-size:13px;font-weight:600;color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${_esc(g.display_name)}</div>
          <div style="font-size:11px;color:var(--text-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${_esc(preview)}</div>
        </div>
      </div>`;
  }).join('');
}

function _renderDmList() {
  const container = document.getElementById('dmList');
  if (!container) return;

  if (DM.conversations.length === 0) {
    container.innerHTML = `<div style="padding:8px 16px;font-size:12px;color:var(--text-muted);">No direct messages yet</div>`;
    return;
  }

  container.innerHTML = DM.conversations.map(c => {
    const isActive  = DM.activeConvId === c.conversation_id;
    const isJarred  = c.partner_username === 'ecollab_ai' || c.partner_is_system == 1;
    const name      = isJarred ? 'Jarred' : (c.partner_name || c.partner_username || 'Unknown');
    const preview   = c.last_message ? String(c.last_message).slice(0, 40) : 'No messages yet';
    const unread    = parseInt(c.unread_count) || 0;

    return `
      <div class="channel-item dm-item ${isActive ? 'active' : ''}"
           data-conv-id="${c.conversation_id}"
           onclick="openDmConversation(${c.partner_id},'${_esc(name)}','${_esc(c.partner_gradient || '')}')">
        ${_avatar(name, c.partner_gradient, 28, c.partner_avatar_url || '')}
        <div style="flex:1;min-width:0;">
          <div style="font-size:13px;font-weight:${unread > 0 ? 700 : 500};color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${_esc(name)}</div>
          <div style="font-size:11px;color:var(--text-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${_esc(preview)}</div>
        </div>
        ${unread > 0 ? `<span style="background:var(--accent-purple);color:#fff;font-size:10px;font-weight:700;padding:2px 6px;border-radius:10px;flex-shrink:0;">${unread}</span>` : ''}
      </div>`;
  }).join('');
}

// ═══════════════════════════════════════════════════════════════
//  OPEN / CLOSE DM PANEL
// ═══════════════════════════════════════════════════════════════

window.openNewDMModal = function() {
  _dmPickerSelected = {};
  _ensureDmSearchModal();
  document.getElementById('dmSearchModal').style.display = 'flex';
  setTimeout(() => document.getElementById('dmSearchModal').classList.add('open'), 10);
  document.getElementById('dmSearchInput')?.focus();
  _loadDmSearchResults('');
  _renderDmPickerFooter();
};
window.openNewGroupModal = window.openNewDMModal;

let _dmPickerSelected = {}; // id => {id, name, gradient, username}
let _dmPickerConnectedOnly = false;

function _ensureDmSearchModal() {
  if (document.getElementById('dmSearchModal')) return;
  const modal = document.createElement('div');
  modal.id        = 'dmSearchModal';
  modal.className = 'modal-overlay';
  modal.onclick   = function(e) { if (e.target === modal) closeDmSearchModal(); };
  modal.innerHTML = `
    <div class="modal" style="max-width:440px;width:100%;max-height:80vh;">
      <div class="modal-header">
        <span style="font-size:16px;font-weight:800;">💬 New Message</span>
        <button class="modal-close" onclick="closeDmSearchModal()">×</button>
      </div>
      <div style="padding:12px 16px;">
        <input id="dmSearchInput" type="text" placeholder="Search people in your servers…"
          style="width:100%;background:var(--bg-tertiary);border:1px solid var(--border);border-radius:8px;padding:9px 12px;color:var(--text-primary);font-size:13px;font-family:inherit;outline:none;box-sizing:border-box;"
          oninput="_loadDmSearchResults(this.value)" />
      </div>
      <div style="padding:0 16px 10px;display:flex;gap:6px;"><button id="dmFilterAll" type="button" onclick="_setDmPickerFilter(false)" style="border:1px solid var(--border);background:var(--accent-purple);color:#fff;border-radius:999px;padding:5px 10px;font-size:11px;cursor:pointer;">All</button><button id="dmFilterConnected" type="button" onclick="_setDmPickerFilter(true)" style="border:1px solid var(--border);background:var(--bg-tertiary);color:var(--text-secondary);border-radius:999px;padding:5px 10px;font-size:11px;cursor:pointer;">Connected</button></div><div id="dmPickerChips" style="display:none;padding:0 16px 10px;gap:6px;flex-wrap:wrap;"></div>
      <div id="dmSearchResults" style="overflow-y:auto;max-height:300px;padding:0 8px 12px;"></div>
      <div id="dmPickerFooter" style="padding:10px 16px;border-top:1px solid var(--border);display:none;"></div>
    </div>`;
  document.body.appendChild(modal);
}

window._setDmPickerFilter = function(connectedOnly){_dmPickerConnectedOnly=!!connectedOnly;const a=document.getElementById('dmFilterAll'),b=document.getElementById('dmFilterConnected');if(a){a.style.background=!_dmPickerConnectedOnly?'var(--accent-purple)':'var(--bg-tertiary)';a.style.color=!_dmPickerConnectedOnly?'#fff':'var(--text-secondary)'}if(b){b.style.background=_dmPickerConnectedOnly?'var(--accent-purple)':'var(--bg-tertiary)';b.style.color=_dmPickerConnectedOnly?'#fff':'var(--text-secondary)'}_loadDmSearchResults(document.getElementById('dmSearchInput')?.value||'')};
window.closeDmSearchModal = function() {
  const modal = document.getElementById('dmSearchModal');
  if (!modal) return;
  modal.classList.remove('open');
  setTimeout(() => { modal.style.display = ''; }, 200);
  _dmPickerSelected = {};
};

function _togglePickerUser(u) {
  const name = (u.username === 'ecollab_ai' || u.is_system == 1) ? 'Jarred' : (u.full_name || u.fullName || u.name || u.username || 'User');
  if (_dmPickerSelected[u.id]) {
    delete _dmPickerSelected[u.id];
  } else {
    _dmPickerSelected[u.id] = { id: u.id, name, gradient: u.avatar_color_gradient || u.gradient || '', avatar_url: u.avatar_url || '', username: u.username || '' };
  }
  _renderDmPickerFooter();
  const row = document.getElementById(`dmPickerRow_${u.id}`);
  if (row) row.style.background = _dmPickerSelected[u.id] ? 'var(--bg-tertiary)' : '';
}

function _renderDmPickerFooter() {
  const chips = document.getElementById('dmPickerChips');
  const footer = document.getElementById('dmPickerFooter');
  const selected = Object.values(_dmPickerSelected);
  if (!chips || !footer) return;

  if (selected.length === 0) {
    chips.style.display = 'none';
    footer.style.display = 'none';
    return;
  }

  chips.style.display = 'flex';
  chips.innerHTML = selected.map(s => `
    <span style="display:inline-flex;align-items:center;gap:4px;background:rgba(168,85,247,0.12);color:#c084fc;border-radius:12px;padding:3px 8px 3px 4px;font-size:11px;">
      ${_avatar(s.name, s.gradient, 16, s.avatar_url || '')}${_esc(s.name)}
      <span onclick="_togglePickerUser({id:${s.id}})" style="cursor:pointer;margin-left:2px;">×</span>
    </span>`).join('');

  footer.style.display = 'block';
  if (selected.length === 1) {
    footer.innerHTML = `<button onclick="openDmConversation(${selected[0].id},'${_esc(selected[0].name)}','${_esc(selected[0].gradient)}');closeDmSearchModal();" style="width:100%;padding:9px;border-radius:8px;background:var(--accent-purple);border:none;color:#fff;font-size:13px;font-weight:700;cursor:pointer;font-family:inherit;">Message ${_esc(selected[0].name)}</button>`;
  } else {
    footer.innerHTML = `<button onclick="_createGroupFromPicker()" style="width:100%;padding:9px;border-radius:8px;background:var(--accent-purple);border:none;color:#fff;font-size:13px;font-weight:700;cursor:pointer;font-family:inherit;">Create Group (${selected.length} people)</button>`;
  }
}

async function _createGroupFromPicker() {
  const ids = Object.keys(_dmPickerSelected).map(Number);
  if (ids.length < 2) return;
  try {
    const data = await apiFetch(BASE() + '/API/dm/groups.php?action=create', {
      method: 'POST',
      body: JSON.stringify({ member_ids: ids }),
    });
    if (data.group_id) {
      closeDmSearchModal();
      await loadDmList();
      openGroupConversation(data.group_id);
      if (window.showToast) showToast('Group created!', 'success');
    }
  } catch (err) {
    if (window.showToast) showToast(err.message || 'Could not create group', 'error');
  }
}

let _dmSearchTimer;
async function _loadDmSearchResults(query) {
  clearTimeout(_dmSearchTimer);
  _dmSearchTimer = setTimeout(async () => {
    const container = document.getElementById('dmSearchResults');
    if (!container) return;
    container.innerHTML = '<div style="padding:16px;text-align:center;color:var(--text-muted);font-size:13px;">Searching…</div>';

    try {
      const sid = parseInt(window.ECOLLAB?.currentServerId || window.ECOLLAB?.serverId || window.currentServerId || 0) || 0;
      const params = new URLSearchParams();
      if (query.trim()) params.set('q', query.trim());
      if (sid) params.set('server_id', String(sid));
      const url = BASE() + '/API/dm/server-users.php' + (params.toString() ? '?' + params.toString() : '');
      const data = await apiFetch(url);
      const friends = (data.users || []).filter(u => !_dmPickerConnectedOnly || Number(u.is_connected) === 1);

      if (friends.length === 0) {
        container.innerHTML = `<div style="padding:16px;text-align:center;color:var(--text-muted);font-size:13px;">
          ${query.trim() ? 'No matching members in your server' : 'No other members found in your server.'}
        </div>`;
        return;
      }

      container.innerHTML = friends.map(u => {
        const name = (u.username === 'ecollab_ai' || u.is_system == 1) ? 'Jarred' : (u.full_name || u.username || 'User');
        const isSelected = !!_dmPickerSelected[u.id];
        return `
          <div id="dmPickerRow_${u.id}" onclick='_togglePickerUser(${JSON.stringify(u).replace(/'/g, "&#39;")})'
               style="display:flex;align-items:center;gap:10px;padding:9px 10px;border-radius:8px;cursor:pointer;transition:background 0.1s;background:${isSelected ? 'var(--bg-tertiary)' : ''}"
               onmouseover="this.style.background='var(--bg-tertiary)'" onmouseout="this.style.background='${isSelected ? 'var(--bg-tertiary)' : ''}'">
            ${_avatar(name, u.avatar_color_gradient, 34, u.avatar_url || '')}
            <div style="flex:1;">
              <div style="font-size:13px;font-weight:600;color:var(--text-primary);">${_esc(name)}</div>
              <div style="font-size:11px;color:var(--text-muted);">@${_esc(u.username || '')} ${u.is_online == 1 ? '· <span style=\"color:#22c55e;\">online</span>' : ''}</div>
            </div>
            ${isSelected ? '<span style="color:#a855f7;font-size:16px;">✓</span>' : ''}
          </div>`;
      }).join('');
    } catch (_) {
      container.innerHTML = '<div style="padding:16px;text-align:center;color:var(--text-muted);font-size:13px;">Failed to load server members</div>';
    }
  }, 250);
}

// ═══════════════════════════════════════════════════════════════
//  DM CONVERSATION PANEL
// ═══════════════════════════════════════════════════════════════

window.openDmConversation = async function(partnerId, partnerName, partnerGradient, partnerAvatarUrl = '') {
  window.EcollabMedia?.close(false);
  partnerId    = parseInt(partnerId);
  partnerName  = partnerName || 'User';

  DM.activeGroupId     = null;
  DM.activeConvId      = null;
  DM.activePartnerId   = partnerId;
  DM.activePartnerName = partnerName;
  const selectedConv = DM.conversations.find(c => Number(c.partner_id) === partnerId);
  partnerAvatarUrl = partnerAvatarUrl || selectedConv?.partner_avatar_url || '';
  DM.activePartnerIsAI =
    selectedConv?.partner_is_system == 1 ||
    String(selectedConv?.partner_username || '').trim().toLowerCase() === 'ecollab_ai' ||
    String(partnerName).trim().toLowerCase() === 'ecollab ai';

  _ensureDmPanel();
  _clearDmTyping();
  _syncAiTyping();
  const composer = document.getElementById('dmInputField');
  if (composer) composer.disabled = false;

  const panel = document.getElementById('dmConversationPanel');
  panel.style.display = 'flex';
  setTimeout(() => panel.classList.add('open'), 10);

  // Header
  const title = document.getElementById('dmPanelTitle');
  if (DM.activePartnerIsAI) {
    title.innerHTML = `
      <span style="display:flex;align-items:center;gap:8px;min-width:0;flex:1;">
        ${_avatar('Jarred', partnerGradient || '#6366f1,#8b5cf6', 30, partnerAvatarUrl)}
        <span style="display:flex;flex-direction:column;min-width:0;">
          <span style="font-size:15px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">Jarred</span>
          <span style="font-size:10px;color:var(--text-muted);white-space:nowrap;">🤖 AI Assistant · <span style="color:#22c55e;">● Online</span></span>
        </span>
      </span>`;
  } else {
    title.innerHTML = `
      <span role="button" tabindex="0" data-profile-user-id="${partnerId}" data-profile-name="${_esc(partnerName)}" style="display:flex;align-items:center;gap:8px;cursor:pointer;min-width:0;flex:1;">
        ${_avatar(partnerName, partnerGradient, 30, partnerAvatarUrl)}
        <span style="font-size:15px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${_esc(partnerName)}</span>
      </span>
      <button onclick="startDmCall(false)" title="Voice call" style="background:none;border:none;color:var(--text-muted);cursor:pointer;font-size:16px;padding:4px;flex-shrink:0;">📞</button>
      <button onclick="startDmCall(true)" title="Video call" style="background:none;border:none;color:var(--text-muted);cursor:pointer;font-size:16px;padding:4px;flex-shrink:0;">🎥</button>`;
  }

  window.EcollabDmSettings?.opened({ type: 'dm', id: partnerId, name: partnerName });

  // Load messages
  const msgArea = document.getElementById('dmMessagesArea');
  msgArea.innerHTML = '<div style="text-align:center;padding:20px;color:var(--text-muted);font-size:13px;">Loading…</div>';

  try {
    const data = await apiFetch(BASE() + `/API/dm/open-conversation.php?partner_id=${partnerId}&read=${document.hidden?0:1}`);
    if (DM.activePartnerId !== partnerId || DM.activeGroupId) return;
    DM.activeConvId = Number(data.conversation_id);
    _syncAiTyping();
    if (composer) composer.disabled = DM.sending.has('dm:'+DM.activeConvId);

    // Clear unread from list
    const conv = DM.conversations.find(c => c.conversation_id === DM.activeConvId);
    if (conv) { conv.unread_count = 0; _renderDmList(); }

    _renderDmMessages(data.messages || [],data.first_unread_id);
    _renderDmReadReceipt(data.partner_last_read_id);
    _applyJarredJob(DM.activeConvId,data.ai_job,data.ai_retry_message_id);
  } catch (err) {
    if (DM.activePartnerId !== partnerId || DM.activeGroupId) return;
    msgArea.innerHTML = `<div style="text-align:center;padding:20px;color:#f87171;font-size:13px;">Failed to load: ${_esc(err.message)}</div>`;
  }
};

window.openGroupConversation = async function(groupId) {
  window.EcollabMedia?.close(false);
  groupId = parseInt(groupId);
  DM.activeConvId    = null;
  DM.activePartnerId = null;
  DM.activeGroupId   = groupId;
  DM.activePartnerIsAI = false;

  _ensureDmPanel();
  _clearDmTyping();
  _syncAiTyping();
  const composer = document.getElementById('dmInputField');
  if (composer) composer.disabled = DM.sending.has('group:'+groupId);
  document.getElementById('dmPanelTitle').textContent = 'Loading group…';
  window.EcollabDmSettings?.opened({ type: 'group', id: groupId, name: 'Group', members: [] });

  const panel = document.getElementById('dmConversationPanel');
  panel.style.display = 'flex';
  setTimeout(() => panel.classList.add('open'), 10);

  const msgArea = document.getElementById('dmMessagesArea');
  msgArea.innerHTML = '<div style="text-align:center;padding:20px;color:var(--text-muted);font-size:13px;">Loading…</div>';

  try {
    const data = await apiFetch(BASE() + `/API/dm/group-message.php?group_id=${groupId}&read=${document.hidden?0:1}`);
    if (DM.activeGroupId !== groupId) return;
    const displayName = data.group?.name || (DM.groups.find(g => g.id === groupId)?.display_name) || 'Group';

    document.getElementById('dmPanelTitle').innerHTML = `
      <span style="display:flex;align-items:center;gap:8px;min-width:0;flex:1;">
        <div style="width:30px;height:30px;border-radius:50%;background:linear-gradient(135deg,#a855f7,#ec4899);display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:800;color:#fff;flex-shrink:0;">${(data.members || []).length}</div>
        <span style="font-size:15px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${_esc(displayName)}</span>
      </span>
      <button onclick="window.startDmGroupVoice(${groupId}, '${_esc(displayName).replace(/'/g, "\\'")}')" title="Start voice call — anyone in the group can join" style="background:none;border:none;color:var(--text-muted);cursor:pointer;font-size:16px;padding:4px;flex-shrink:0;">📞</button>`;

    window.EcollabDmSettings?.opened({ type: 'group', id: groupId, name: displayName, members: data.members || [] });
    _renderDmMessages(data.messages || [],data.first_unread_id);
  } catch (err) {
    if (DM.activeGroupId !== groupId) return;
    msgArea.innerHTML = `<div style="text-align:center;padding:20px;color:#f87171;font-size:13px;">Failed to load: ${_esc(err.message)}</div>`;
  }
};

function _ensureDmPanel() {
  if (document.getElementById('dmConversationPanel')) return;

  const panel = document.createElement('div');
  panel.id    = 'dmConversationPanel';
  panel.style.cssText = [
    'position:fixed', 'bottom:0', 'right:24px', 'z-index:9000',
    'width:340px', 'height:480px',
    'background:var(--bg-secondary)',
    'border:1px solid var(--border)',
    'border-radius:12px 12px 0 0',
    'display:none', 'flex-direction:column',
    'box-shadow:0 -4px 32px rgba(0,0,0,0.5)',
    'overflow:hidden',
    'transition:transform 0.25s ease',
  ].join(';');

  panel.innerHTML = `
    <!-- Header -->
    <div style="display:flex;align-items:center;gap:10px;padding:10px 14px;border-bottom:1px solid var(--border);background:var(--bg-tertiary);flex-shrink:0;">
      <div id="dmPanelTitle" style="display:flex;align-items:center;gap:8px;flex:1;min-width:0;"></div>
      <button onclick="closeDmPanel()" style="background:none;border:none;color:var(--text-muted);cursor:pointer;font-size:18px;padding:0;line-height:1;">×</button>
    </div>

    <!-- Messages -->
    <div id="dmMessagesArea" style="flex:1;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:8px;"></div>

    <!-- Typing indicator -->
    <div id="dmTypingIndicator" role="status" aria-atomic="true" style="display:none;padding:4px 14px;font-size:11px;color:var(--text-muted);font-style:italic;"></div>

    <!-- Input -->
    <div id="dmAttachmentPreview" style="display:none;padding:8px 12px 0;border-top:1px solid var(--border);"></div>
    <div class="ec-dm-composer" style="display:flex;gap:8px;padding:10px 12px;flex-shrink:0;align-items:center;">
      <input id="dmFileInput" type="file" accept="image/jpeg,image/png,image/gif,image/webp,.pdf,.txt,.csv,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.zip" style="display:none" onchange="_dmFileChosen(this)" />
      <button type="button" onclick="document.getElementById('dmFileInput').click()" title="Add image or file" style="width:34px;height:34px;flex:0 0 34px;background:var(--bg-tertiary);border:1px solid var(--border);border-radius:8px;color:var(--text-secondary);cursor:pointer;font-size:16px;">📎</button>
      <textarea id="dmInputField" rows="1" placeholder="Message…"
        style="flex:1;min-width:0;background:var(--bg-tertiary);border:1px solid var(--border);border-radius:8px;padding:8px 12px;color:var(--text-primary);font-size:13px;font-family:inherit;outline:none;"
        onkeydown="if(event.key==='Enter'&&!event.shiftKey&&(event.ctrlKey||event.metaKey||window.EcollabPreferences?.enabled('enter_to_send')!==false)){event.preventDefault();sendDmMessage();}"
        oninput="_dmTypingSignal()"></textarea>
      <button type="button" class="ec-dm-media-button" title="Emoji" aria-label="Choose emoji" onclick="event.stopPropagation();window.EcollabMedia?.open('emoji',document.getElementById('dmInputField'),this)">☺</button>
      <button type="button" class="ec-dm-media-button" title="Animated stickers" aria-label="Choose animated sticker" onclick="event.stopPropagation();window.EcollabMedia?.open('sticker',document.getElementById('dmInputField'),this)">▧</button>
      <button onclick="sendDmMessage()" style="background:var(--accent-purple);border:none;border-radius:8px;padding:8px 14px;color:#fff;font-size:13px;font-weight:600;cursor:pointer;font-family:inherit;">Send</button>
    </div>`;

  document.body.appendChild(panel);window.EcollabPreferences?.apply();
}

function _renderDmMessages(messages,firstUnreadId=null) {
  const area = document.getElementById('dmMessagesArea');
  if (!area) return;

  window.EcollabTimeline?.reset(area,firstUnreadId);
  if (messages.length === 0) {
    area.innerHTML = `<div style="text-align:center;padding:30px 20px;color:var(--text-muted);font-size:13px;">No messages yet. Say hello! 👋</div>`;
    return;
  }

  window.EcollabDmSettings?.record(messages, true);
  area.innerHTML = messages.map(m => _dmMessageHTML(m)).join('');
  area.querySelectorAll('[data-msg-id]').forEach(message=>window.EcollabPreferences?.decorate(message));
  window.EcollabTimeline?.decorate(area);
  area.scrollTop = area.scrollHeight;
}

let _dmPendingFile=null;
function _dmFormatBytes(n){n=Number(n)||0;if(n<1024)return n+' B';if(n<1048576)return (n/1024).toFixed(1)+' KB';return (n/1048576).toFixed(1)+' MB';}
window._dmFileChosen=function(input){
  const file=input?.files?.[0];if(!file)return;
  if(file.size>20*1024*1024){showToast('File too large. Max 20 MB.','error');input.value='';return;}
  _dmPendingFile=file;const p=document.getElementById('dmAttachmentPreview');if(!p)return;
  const image=file.type.startsWith('image/');const url=image?URL.createObjectURL(file):'';
  p.style.display='block';p.innerHTML='<div style="display:flex;align-items:center;gap:8px;background:var(--bg-tertiary);border:1px solid var(--border);border-radius:8px;padding:8px;">'+(image?'<img src="'+url+'" style="width:48px;height:48px;object-fit:cover;border-radius:6px;">':'<span style="font-size:24px;">📄</span>')+'<div style="min-width:0;flex:1"><div style="font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">'+_esc(file.name)+'</div><div style="font-size:10px;color:var(--text-muted)">'+_dmFormatBytes(file.size)+'</div></div><button onclick="_dmClearFile()" style="border:0;background:none;color:var(--text-muted);cursor:pointer;font-size:16px;">×</button></div>';
};
window._dmClearFile=function(){_dmPendingFile=null;const i=document.getElementById('dmFileInput');if(i)i.value='';const p=document.getElementById('dmAttachmentPreview');if(p){p.innerHTML='';p.style.display='none';}};
async function _dmUploadPending(file, target){
  if(!file)return null;
  if(window.ECOLLAB?.resumableUploads){
    if(!window.EcollabUploads)throw new Error('Upload controls failed to load. Refresh the page.');
    return window.EcollabUploads.upload(file,target);
  }
  const form=new FormData();form.append('file',file);
  return window.uploadChatAttachment(BASE()+'/API/dm/upload-file.php', form);
}
function _dmAttachmentHTML(m){
  if(!m.attachment_path)return '';
  const url=BASE()+'/'+String(m.attachment_path).replace(/^\//,'');const name=_esc(m.attachment_name||'Attachment');const mime=String(m.attachment_mime||'');
  if(mime.startsWith('image/'))return '<a href="'+_esc(url)+'" target="_blank" rel="noopener"><img src="'+_esc(url)+'" alt="'+name+'" style="display:block;max-width:220px;max-height:180px;object-fit:contain;border-radius:8px;margin-bottom:6px;background:rgba(0,0,0,.15)"></a>';
  return '<a href="'+_esc(url)+'" target="_blank" rel="noopener" download style="display:flex;align-items:center;gap:8px;color:inherit;text-decoration:none;margin-bottom:6px;padding:7px;background:rgba(0,0,0,.12);border-radius:7px"><span style="font-size:20px">📄</span><span style="min-width:0"><strong style="display:block;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+name+'</strong><small style="opacity:.7">'+_dmFormatBytes(m.attachment_size)+'</small></span></a>';
}
function _dmMessageHTML(m) {
  const isMine = m.sender_id == ME_ID();
  if (!isMine && DM.activePartnerIsAI) {
    const body = String(m.body || '').replace(/<think\b[^>]*>[\s\S]*?<\/think\s*>/gi, '').replace(/<think\b[^>]*>[\s\S]*$/gi, '').replace(/\/(?:no_)?think/g, '').trim();
    m = { ...m, body };
  }
  const name   = !isMine && DM.activePartnerIsAI ? 'Jarred' : (m.sender_name || m.sender_username || 'User');
  const grad   = m.sender_gradient || '';
  const avatarUrl = m.sender_avatar_url || '';
  return `
    <div style="display:flex;flex-direction:${isMine ? 'row-reverse' : 'row'};align-items:flex-end;gap:8px;" data-msg-id="${m.id}" data-client-message-id="${_esc(m.client_message_id||'')}" data-sender-id="${Number(m.sender_id)||0}" data-message-timestamp="${_esc(m.created_at||'')}">
      ${!isMine ? _avatar(name, grad, 26, avatarUrl) : ''}
      <div class="dm-message-bubble" data-mine="${isMine}" style="max-width:72%;background:${isMine ? 'var(--accent-purple)' : 'var(--bg-tertiary)'};color:${isMine ? '#fff' : 'var(--text-primary)'};padding:8px 12px;border-radius:${isMine ? '12px 12px 4px 12px' : '12px 12px 12px 4px'};font-size:13px;line-height:1.5;word-break:break-word;">
        ${_dmAttachmentHTML(m)}
        ${m.body ? (window.EcollabComposer?.render(m.body) ?? _esc(m.body)) : ''}
        <div class="dm-message-time" style="font-size:10px;opacity:0.65;margin-top:4px;text-align:${isMine ? 'right' : 'left'};">${_esc(window.EcollabTimeline?.stamp(m.created_at)||_timeAgo(m.created_at))}</div>
      </div>
    </div>`;
}

function _renderDmReadReceipt(cursor){
 const area=document.getElementById('dmMessagesArea');if(!area)return;area.querySelectorAll('.ec-read-receipt').forEach(e=>e.remove());
 if(!cursor||window.EcollabPreferences?.enabled('read_receipts')===false)return;
 const own=[...area.querySelectorAll('[data-msg-id]')].filter(e=>Number(e.dataset.senderId)===Number(ME_ID())&&Number(e.dataset.msgId)<=Number(cursor)).at(-1);
 if(own){const label=document.createElement('small');label.className='ec-read-receipt';label.textContent='Seen';label.style.cssText='display:block;text-align:right;margin-top:4px;opacity:.75';own.querySelector('.dm-message-bubble')?.append(label);}
}
function _appendDmMessage(m) {
  const area = document.getElementById('dmMessagesArea');
  if (!area) return;
  m = { ...m, id: m.id ?? m.message_id };
  window.EcollabDmSettings?.record([m]);
  if (Number(m.sender_id) === Number(ME_ID()) && m.client_message_id && Number(m.id) > 0) {
    const optimistic = [...area.querySelectorAll('[data-client-message-id]')].find(el => el.dataset.clientMessageId === String(m.client_message_id) && Number(el.dataset.senderId) === Number(ME_ID()) && el.dataset.msgId.startsWith('opt_'));
    if (optimistic) {
      const saved=[...area.querySelectorAll('[data-msg-id]')].find(el=>el.dataset.msgId===String(m.id));
      if(saved){optimistic.remove();saved.dataset.clientMessageId=String(m.client_message_id);window.EcollabTimeline?.decorate(area);return;}
      const replacement = document.createElement('div');replacement.innerHTML = _dmMessageHTML(m);
      const message=replacement.firstElementChild;window.EcollabPreferences?.decorate(message);
      optimistic.replaceWith(message);
      window.EcollabTimeline?.decorate(area);
      return;
    }
  }

  if (m.id == null || (window.EcollabTimeline?window.EcollabTimeline.has(area,m.id):area.querySelector(`[data-msg-id="${CSS.escape(String(m.id))}"]`))) return;
  const follow=window.EcollabTimeline?.beforeAppend(area,m)??true;
  const el = document.createElement('div');
  el.innerHTML = _dmMessageHTML(m);
  const message=el.firstElementChild;window.EcollabPreferences?.decorate(message);
  area.appendChild(message);
  window.EcollabTimeline?.append(area,message);
  if(follow){area.scrollTop = area.scrollHeight;window.EcollabTimeline?.requestRead(area);}
}

function _confirmDmMessage(optimisticId,data) {
  if (!data.message_id) return;
  const area=document.getElementById('dmMessagesArea');if(!area)return;
  if(window.EcollabTimeline?.rekey){window.EcollabTimeline.rekey(area,optimisticId,data.message_id);return;}
  const old=[...area.querySelectorAll('[data-msg-id]')].find(e=>e.dataset.msgId===String(optimisticId));
  const saved=[...area.querySelectorAll('[data-msg-id]')].find(e=>e.dataset.msgId===String(data.message_id));
  if(old&&saved&&old!==saved)old.remove();else if(old)old.dataset.msgId=String(data.message_id);
}

function _syncAiTyping() {
  const indicator = document.getElementById('dmTypingIndicator');
  if (!indicator) return;
  const pending = !DM.activeGroupId && DM.activePartnerIsAI && DM.aiPending.has(Number(DM.activeConvId));
  const savedStatus=document.getElementById('dmJarredStatus');if(savedStatus&&(!DM.activePartnerIsAI||DM.activeGroupId))savedStatus.hidden=true;
  if (pending) {
    indicator.dataset.aiConversation = String(DM.activeConvId);
    indicator.style.display = 'flex';
    const state=DM.aiJobs.get(Number(DM.activeConvId))?.state;
    const status = state === 'running' ? 'Jarred is preparing a reply…' : 'Request queued. Jarred will reply here. You can keep using eCollab.';
    if (indicator.textContent !== status) indicator.textContent = status;
  } else if (indicator.dataset.aiConversation) {
    indicator.style.display = 'none';
    indicator.textContent = '';
    delete indicator.dataset.aiConversation;
  }
}
function _applyJarredJob(conversationId,job,retryMessageId=null) {
  if(job===undefined||!DM.activePartnerIsAI||DM.activeGroupId||Number(DM.activeConvId)!==Number(conversationId))return;
  DM.aiJobs.set(Number(conversationId),job);
  const pending=job&&['preparing','queued','running'].includes(job.state);
  if(pending)_showAiTyping(conversationId);else _hideAiTyping(conversationId);
  const input=document.getElementById('dmInputField');if(input)input.disabled=!!pending||DM.sending.has('dm:'+conversationId);
  let status=document.getElementById('dmJarredStatus');
  const retry=!pending&&retryMessageId&&(!job||job.state==='failed');
  if(!status&&retry){status=document.createElement('div');status.id='dmJarredStatus';status.setAttribute('role','status');status.style.cssText='padding:8px 14px;font-size:12px;color:var(--text-muted)';document.getElementById('dmTypingIndicator')?.after(status);}
  if(!status)return;status.hidden=!retry;if(!retry){delete status.dataset.messageId;return;}
  if(status.dataset.messageId===String(retryMessageId)&&status.querySelector('button'))return;
  status.dataset.messageId=String(retryMessageId);
  status.replaceChildren(document.createTextNode('Your question is saved. '));
  const button=document.createElement('button');button.type='button';button.textContent='Retry reply';
  button.onclick=async()=>{button.disabled=true;try{const data=await apiFetch(BASE()+'/API/dm/jarred-retry.php',{method:'POST',body:JSON.stringify({message_id:Number(retryMessageId),server_id:Number(window.ECOLLAB?.currentServerId)||null})});if(Number(DM.activeConvId)===Number(conversationId))_applyJarredJob(conversationId,data.ai_job,retryMessageId);}catch(e){showToast(e.message,'info');button.disabled=false;}};
  status.append(button);
}
function _clearDmTyping() {
  const indicator = document.getElementById('dmTypingIndicator');
  if (indicator) { indicator.style.display = 'none'; indicator.textContent = ''; delete indicator.dataset.aiConversation; }
}
function _showAiTyping(conversationId) {
  DM.aiPending.add(Number(conversationId));
  _syncAiTyping();
}
function _hideAiTyping(conversationId) {
  if (conversationId != null) DM.aiPending.delete(Number(conversationId));
  _syncAiTyping();
}

// Typing signal debounce
let _dmTypingTimeout;
function _dmTypingSignal() {
  if(window.EcollabPreferences?.enabled('typing_indicators')===false||window.EcollabPreferences?.enabled('activity_status')===false)return;
  if (!DM.activeConvId || !DM.activePartnerId || DM.activePartnerIsAI) return;
  _wsSend({ type: 'dm_typing', conversation_id: DM.activeConvId, recipient_id: DM.activePartnerId, is_typing: true });
  clearTimeout(_dmTypingTimeout);
  _dmTypingTimeout = setTimeout(() => {
    _wsSend({ type: 'dm_typing', conversation_id: DM.activeConvId, recipient_id: DM.activePartnerId, is_typing: false });
  }, 2500);
}

window.sendDmMessage = async function() {
  const input = document.getElementById('dmInputField');
  if (!input || input.disabled) return;
  if (window.EcollabComposer?.canSend(input) === false) return;
  const text = input.value.trim();
  const pendingFile = _dmPendingFile;
  if ((!text && !pendingFile) || (!DM.activeConvId && !DM.activeGroupId)) return;
  const targetConv = DM.activeConvId;
  const targetGroup = DM.activeGroupId;
  const targetPartner = DM.activePartnerId;
  const targetIsAI = Boolean(DM.activePartnerIsAI && !targetGroup);
  if (targetIsAI && DM.aiPending.has(Number(targetConv))) return;
  const stillInChat = () => targetConv === DM.activeConvId && targetGroup === DM.activeGroupId && targetPartner === DM.activePartnerId && document.getElementById('dmInputField') === input;
  DM.sending ??= new Set();
  const sendKey = targetGroup ? 'group:'+targetGroup : 'dm:'+targetConv;
  if (DM.sending.has(sendKey)) return;
  DM.sending.add(sendKey);
  const releaseComposer = () => {
    DM.sending.delete(sendKey);
    if (document.getElementById('dmInputField') !== input) return;
    const activeKey = DM.activeGroupId ? 'group:'+DM.activeGroupId : 'dm:'+DM.activeConvId;
    input.disabled = DM.sending.has(activeKey)||(!DM.activeGroupId&&DM.activePartnerIsAI&&DM.aiPending.has(Number(DM.activeConvId)));
  };

  input.value    = '';
  input.disabled = true;
  let uploaded=null;
  try {
    if(pendingFile){
      showToast('Uploading attachment…','info');
      uploaded=await _dmUploadPending(pendingFile,{kind:targetGroup?'group':'dm',id:targetGroup||targetConv});
      if(!stillInChat())throw new Error('Chat changed. Return to the original chat and select the attachment again.');
      if(_dmPendingFile === pendingFile)_dmClearFile();
    }
  } catch(e){releaseComposer();if(stillInChat()){input.value=text;}showToast('Upload failed: '+e.message,'error');return;}

  const clientMessageId=window.crypto.randomUUID?.() || (()=>{const b=window.crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;const h=[...b].map(x=>x.toString(16).padStart(2,'0')).join('');return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);})();
  // Optimistic UI
  const optimistic = {
    id: 'opt_' + clientMessageId,
    client_message_id: clientMessageId,
    sender_id: ME_ID(),
    body: text,
    created_at: new Date().toISOString(),
    sender_name: window.ECOLLAB?.fullName || 'You',
    sender_gradient: window.ECOLLAB?.gradient || window.ECOLLAB?.avatarGradient || '',
    sender_avatar_url: window.ECOLLAB?.avatarUrl || '',
    attachment_path: uploaded?.file_path || '',
    attachment_name: uploaded?.file_name || '',
    attachment_size: uploaded?.file_size || 0,
    attachment_mime: uploaded?.mime_type || '',
  };
  _appendDmMessage(optimistic);

  let aiQueued=false;
  try {
    if (targetGroup) {
      const data = await apiFetch(BASE() + '/API/dm/group-message.php', {
        method: 'POST',
        body: JSON.stringify({ group_id: targetGroup, client_message_id: clientMessageId, body: text, attachment_path:uploaded?.file_path||'', attachment_name:uploaded?.file_name||'', attachment_size:uploaded?.file_size||0, attachment_mime:uploaded?.mime_type||'' }),
      });
      _confirmDmMessage(optimistic.id,data);
      if (!data.replayed) _wsSend({ type: 'dm_group_message' , group_id: targetGroup, message_id: data.message_id, body: text, created_at: new Date().toISOString() });
      const grp = DM.groups.find(g => g.id === targetGroup);
      if (grp && !data.replayed) { grp.last_message = (text || (uploaded ? '📎 '+uploaded.file_name : '')).slice(0, 120); grp.last_msg_at = new Date().toISOString(); _renderGroupList(); }
      if (stillInChat()) input.focus();
      return;
    }

    if (targetIsAI) _showAiTyping(targetConv);

    const data = await apiFetch(BASE() + '/API/dm/send-message.php', {
      method: 'POST',
      body: JSON.stringify({
        conversation_id: targetConv,
        client_message_id: clientMessageId,
        body: text,
        attachment_path:uploaded?.file_path||'', attachment_name:uploaded?.file_name||'', attachment_size:uploaded?.file_size||0, attachment_mime:uploaded?.mime_type||'',
        active_server_id: parseInt(window.ECOLLAB?.currentServerId || window.ECOLLAB?.serverId || window.currentServerId || document.querySelector('[data-server-id].active')?.dataset?.serverId || 0) || null,
        surface: (typeof vcActive !== 'undefined' && vcActive) ? 'voice' : 'chat',
        channel_id: parseInt(window.ECOLLAB?.currentChannelId || window.currentChannelId || 0) || null,
        voice_channel_id: (typeof vcChannelId !== 'undefined' ? parseInt(vcChannelId || 0) : 0) || null,
        workspace_id: parseInt(window.ECOLLAB?.currentWorkspaceId || window.currentWorkspaceId || 0) || null,
        document_id: parseInt(window.ECOLLAB?.currentDocumentId || window.currentDocumentId || 0) || null,
        whiteboard_id: parseInt(window.ECOLLAB?.currentWhiteboardId || window.currentWhiteboardId || 0) || null,
      }),
    });

    aiQueued=!!(data.ai_pending||data.ai_job&&['preparing','queued','running'].includes(data.ai_job.state));
    if(!aiQueued)_hideAiTyping(targetConv);
    _applyJarredJob(targetConv,data.ai_job,data.message_id);

    // Replace optimistic ID with the real DB message ID.
    _confirmDmMessage(optimistic.id,data);

    // Human DMs still use WebSocket. Jarred replies arrive through saved
    // history/outbox; deterministic replies may also arrive in this response.
    if (!data.is_ai && !data.replayed) {
      _wsSend({
        type:            'dm_message',
        conversation_id: targetConv,
        message_id:      data.message_id,
        recipient_id:    data.recipient_id,
        body:            text || (uploaded ? '📎 '+uploaded.file_name : ''),
        attachment_path: uploaded?.file_path||'', attachment_name: uploaded?.file_name||'', attachment_size: uploaded?.file_size||0, attachment_mime: uploaded?.mime_type||'',
        created_at:      data.created_at,
      });

      if (data.recipient_id) {
        _wsSend({ type: 'notify_conn_req_check', recipient_id: data.recipient_id });
      }
    }

    if (stillInChat() && data.is_ai && data.ai_message) {
      _appendDmMessage(data.ai_message);
    }

    // Jarred write actions are explicit backend results, never model-authored JS.
    if (stillInChat() && data.is_ai && data.ai_action) {
      const a = data.ai_action;
      if (a.type === 'open_temporary_voice') {
        if (typeof window.joinVoice === 'function') {
          setTimeout(() => window.joinVoice(a.channel_slug || ('temp-voice-' + a.channel_id), null, Number(a.channel_id), a.channel_name || 'Temporary Room'), 250);
        } else if (typeof joinVoice === 'function') {
          setTimeout(() => joinVoice(a.channel_slug || ('temp-voice-' + a.channel_id), null, Number(a.channel_id), a.channel_name || 'Temporary Room'), 250);
        } else {
          showToast('Temporary room created, but the voice UI is not ready. Refresh the server to join it.', 'info');
        }
      } else if (a.type === 'open_channel') {
        const target = document.querySelector('[data-channel-id="' + Number(a.channel_id) + '"]');
        if (target) target.click();
        else showToast('Channel found, but it is not currently rendered in the sidebar.', 'info');
      } else if (a.type === 'open_document' || a.type === 'open_whiteboard') {
        // Coworkspace owns the concrete resource opener. Dispatch instead of
        // guessing URLs so the existing collaboration UI can handle it safely.
        window.dispatchEvent(new CustomEvent('ecollab:jarred-action', { detail: a }));
      }
    }

    if (data.ai_error) {
      showToast('Jarred could not reply: ' + data.ai_error, 'info');
    }

    // Update sidebar preview
    const conv = DM.conversations.find(c => c.conversation_id === targetConv);
    if (conv && !data.replayed) {
      if (data.is_ai && data.ai_message) {
        conv.last_message = String(data.ai_message.body || '').slice(0, 120);
        conv.last_msg_at  = data.ai_message.created_at || data.created_at;
      } else {
        conv.last_message = text.slice(0, 120);
        conv.last_msg_at  = data.created_at;
      }
      _renderDmList();
    }

  } catch (err) {
    _hideAiTyping(targetConv);
    const uncertain = targetIsAI && ([502, 503, 504].includes(Number(err.status)) || (err instanceof TypeError || err instanceof SyntaxError));
    showToast(uncertain ? 'Jarred could not finish the request. Your message may already be saved; check this chat before sending it again.' : 'Failed to send: ' + err.message, 'error');
    const pending = document.querySelector(`[data-msg-id="${optimistic.id}"]`);
    if (uncertain && pending) {
      pending.dataset.deliveryState = 'unconfirmed';
      const notice = document.createElement('small');
      notice.textContent = 'Delivery unconfirmed. Reopen this chat to check.';
      notice.style.cssText = 'display:block;margin-top:4px;font-size:11px;opacity:.8';
      pending.querySelector('.dm-message-bubble')?.append(notice);
    }
    else pending?.remove();
  } finally {
    if (targetIsAI&&!aiQueued&&!['preparing','queued','running'].includes(DM.aiJobs.get(Number(targetConv))?.state)) _hideAiTyping(targetConv);
    releaseComposer();
    if (stillInChat()) input.focus();
  }
};

window.closeDmPanel = function() {
  window.EcollabMedia?.close(false);
  const panel = document.getElementById('dmConversationPanel');
  if (!panel) return;
  panel.classList.remove('open');
  setTimeout(() => { panel.style.display = 'none'; }, 250);
  DM.activeConvId       = null;
  DM.activePartnerId    = null;
  DM.activePartnerName  = '';
  DM.activePartnerIsAI  = false;
  _hideAiTyping();
};

// ═══════════════════════════════════════════════════════════════
//  CONNECT BUTTON — upgrade sendConnectionRequest to also push WS
// ═══════════════════════════════════════════════════════════════

/**
 * Patch the existing sendConnectionRequest so it also pushes a
 * real-time WS notification to the addressee.
 */
(function _patchConnectButton() {
  const _orig = window.sendConnectionRequest;
  if (typeof _orig !== 'function') return;

  window.sendConnectionRequest = async function(btn, nameOrId) {
    // Run original first
    const resultPromise = _orig.call(this, btn, nameOrId);

    // After a short delay (so original fetch completes), push WS notification
    setTimeout(async () => {
      try {
        const payload = typeof nameOrId === 'number' || /^\d+$/.test(String(nameOrId))
          ? { addressee_id: parseInt(nameOrId) }
          : { addressee_name: nameOrId };

        const data = await apiFetch(BASE() + '/API/friendship/send-request.php', {
          method: 'POST',
          body: JSON.stringify(payload),
        });

        if (data.request_id && data.addressee_id) {
          // Push via WS so the online recipient gets the banner immediately
          _wsSend({
            type:         'notify_conn_req',
            addressee_id: data.addressee_id,
            request_id:   data.request_id,
          });
        }
      } catch (_) {}
    }, 400);

    return resultPromise;
  };
})();

// ═══════════════════════════════════════════════════════════════
//  INITIALISE
// ═══════════════════════════════════════════════════════════════

function _init() {
  _hookWebSocket();
  setInterval(() => {
    if (DM.activePartnerIsAI || !window.isChatRealtimeReady?.()) _syncOpenDmMessages();
  }, 3000);

  // Load initial data
  loadDmList().then(async () => {
    const p = new URL(window.location.href).searchParams;
    if (p.has('dm') || p.has('partner_id') || p.has('group_id') || p.has('thread_id')) {
      await window._handleNotifClick('deep-link','system',0, {is_read:1,link_url:window.location.href,type:'system'});
      const clean = new URL(window.location.href);
      ['dm','partner_id','group_id','thread_id','reply_id','message_id','missed_call'].forEach(k => clean.searchParams.delete(k));
      history.replaceState({},'',clean.href);
    }
  });
  _pollNotifications();
  const list = document.getElementById('notifList');
  const activate = event => {
    if (event.type === 'click' && event.target.closest('[data-notif-more]')) { _loadMoreNotifications(); return; }
    const row = event.target.closest('[data-notif-id]');
    if (!row || (event.type === 'keydown' && !['Enter',' '].includes(event.key))) return;
    event.preventDefault();
    const n = NOTIF.items.find(n => String(n.id) === row.dataset.notifId);
    if (n) window._handleNotifClick(n.id,n.type,n.ref_id);
  };
  list?.addEventListener('click',activate);
  list?.addEventListener('keydown',activate);

  // Poll notifications every 30 seconds as backup
  NOTIF.pollInterval = setInterval(()=>{if(!document.hidden)_pollNotifications();}, 30_000);

  // Close notif dropdown when clicking outside
  document.addEventListener('click', function(e) {
    const dd  = document.getElementById('notifDropdown');
    const btn = document.getElementById('notifBtn');
    if (dd && dd.style.display === 'block' && !dd.contains(e.target) && !btn?.contains(e.target)) {
      dd.style.display = 'none';
      dd.classList.remove('open');
    }
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', _init);
} else {
  _init();
}

// Export for global access
Object.assign(window, {
  openDmConversation,
  closeDmPanel,
  loadDmList,
  sendDmMessage,
});






window.addEventListener('ecollab:visible-chat',({detail})=>{if(detail?.area==='dmMessagesArea'&&!dmSyncBusy)_syncOpenDmMessages();});
