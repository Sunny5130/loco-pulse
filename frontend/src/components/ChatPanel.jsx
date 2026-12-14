import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, fetchChatAttachmentUrl } from '../api';
import Avatar from './Avatar';
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Check,
  CheckCheck,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  ImageIcon,
  Loader2,
  MessageSquare,
  MoreVertical,
  Paperclip,
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-react';

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_FILES = 3;
const ALLOWED_TYPES = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
];

const TABS = [
  { key: 'ALL', label: 'All' },
  { key: 'UNREAD', label: 'Unread' },
  { key: 'ACTIVE', label: 'Active Tickets' },
  { key: 'ARCHIVED', label: 'Archived' },
];

/**
 * Two or three ready-made openers, written for which way the work is flowing:
 * UPWARD means the ticket landed on you, DOWNWARD means you handed it out.
 */
const QUICK_REPLIES = {
  UPWARD: [
    'Request received — starting inspection now.',
    'Parts required, will update shortly.',
    'Work completed, sending for approval.',
  ],
  DOWNWARD: [
    'Any update on this ticket?',
    'Please treat this as priority.',
    'Received, thanks — closing this off.',
  ],
};

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatTime(ts) {
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function dayLabel(ts) {
  const d = new Date(ts);
  const today = new Date();
  const yest = new Date();
  yest.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yest.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' });
}

function relativeDay(ts) {
  const d = new Date(ts);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString([], { day: 'numeric', month: 'short' });
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

/**
 * Receipt ticks on your own messages only:
 *   ✓   sent — stored on the server
 *   ✓✓  delivered — the other side's app has pulled it down
 *   ✓✓  green — they opened the conversation and read it
 */
function MessageTicks({ status, seenBy = [], compact = false }) {
  if (!status) return null;

  const read = status === 'READ';
  const names = seenBy.map((s) => s.name).filter(Boolean);
  const title = read
    ? names.length > 0
      ? `Read by ${names.join(', ')}`
      : 'Read'
    : status === 'DELIVERED'
    ? 'Delivered'
    : 'Sent';
  const size = compact ? 13 : 15;

  return (
    <span
      className={`chat-ticks ${read ? 'read' : ''} ${compact ? 'compact' : ''}`}
      title={title}
      aria-label={title}
      role="img"
    >
      {status === 'SENT' ? <Check size={size} /> : <CheckCheck size={size} />}
    </span>
  );
}

function AttachmentChip({ attachment }) {
  const [url, setUrl] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const isImage = attachment.mimeType.startsWith('image/');

  useEffect(() => {
    let created = null;
    let cancelled = false;
    if (!isImage) return undefined;

    setLoading(true);
    fetchChatAttachmentUrl(attachment.attachmentId)
      .then((objUrl) => {
        if (cancelled) {
          URL.revokeObjectURL(objUrl);
          return;
        }
        created = objUrl;
        setUrl(objUrl);
      })
      .catch((err) => !cancelled && setError(err.message))
      .finally(() => !cancelled && setLoading(false));

    return () => {
      cancelled = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [attachment.attachmentId, isImage]);

  async function handleOpen(forceDownload) {
    setError('');
    try {
      const objUrl = url || (await fetchChatAttachmentUrl(attachment.attachmentId));
      const a = document.createElement('a');
      a.href = objUrl;
      if (forceDownload) a.download = attachment.filename;
      else a.target = '_blank';
      a.rel = 'noopener';
      a.click();
      if (!url) setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
    } catch (err) {
      setError(err.message);
    }
  }

  if (isImage) {
    return (
      <div className="chat-attach-image">
        {loading && (
          <div className="chat-attach-loading">
            <Loader2 size={13} className="spin" /> Loading…
          </div>
        )}
        {error && <div className="chat-attach-error">{error}</div>}
        {url && (
          <button type="button" onClick={() => handleOpen(false)} title={attachment.filename}>
            <img src={url} alt={attachment.filename} />
          </button>
        )}
        <div className="chat-attach-caption">
          <ImageIcon size={11} /> {attachment.filename} · {formatBytes(attachment.size)}
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="chat-attach-file">
        <span className="chat-attach-ico">
          <FileText size={15} />
        </span>
        <span className="chat-attach-meta">
          <span className="chat-attach-name">{attachment.filename}</span>
          <span className="chat-attach-size">PDF · {formatBytes(attachment.size)}</span>
        </span>
        <button type="button" onClick={() => handleOpen(false)} title="View">
          <Eye size={14} />
        </button>
        <button type="button" onClick={() => handleOpen(true)} title="Download">
          <Download size={14} />
        </button>
      </div>
      {error && <div className="chat-attach-error">{error}</div>}
    </div>
  );
}

export default function ChatPanel({ user, config, initialRequestId = null, chatSignal = 0 }) {
  // One row per person you are working a ticket with, not one per ticket
  const [conversations, setConversations] = useState([]);
  const [loadingThreads, setLoadingThreads] = useState(true);
  const [selectedId, setSelectedId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [canPost, setCanPost] = useState(false);
  const [isClosed, setIsClosed] = useState(false);
  // The ticket a new message is filed against, and every ticket in this chat
  const [postsTo, setPostsTo] = useState(null);
  const [tickets, setTickets] = useState([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [tab, setTab] = useState('ALL');
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState('');
  const [pendingFiles, setPendingFiles] = useState([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  // On narrow screens the list and the thread are separate "pages"
  const [mobileShowThread, setMobileShowThread] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [notice, setNotice] = useState('');

  const fileInputRef = useRef(null);
  const scrollRef = useRef(null);
  const menuRef = useRef(null);
  const inputRef = useRef(null);
  const openedForRef = useRef(null);

  const loadThreads = useCallback(async () => {
    try {
      const res = await api.getChatThreads();
      setConversations(res.threads || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoadingThreads(false);
    }
  }, []);

  useEffect(() => {
    loadThreads();
  }, [loadThreads, chatSignal]);

  const archivedCount = useMemo(
    () => conversations.filter((c) => c.isArchived).length,
    [conversations]
  );
  const unreadCount = useMemo(
    () => conversations.filter((c) => !c.isArchived && c.unreadCount > 0).length,
    [conversations]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = conversations;

    if (tab === 'ARCHIVED') {
      list = list.filter((c) => c.isArchived);
    } else {
      list = list.filter((c) => !c.isArchived);
      if (tab === 'UNREAD') list = list.filter((c) => c.unreadCount > 0);
      if (tab === 'ACTIVE') list = list.filter((c) => !c.isClosed);
    }

    if (!q) return list;
    return list.filter((c) => {
      const ticketText = (c.tickets || [])
        .map((t) => `${t.ticketCode} ${t.nodeId} ${t.locomotiveName} ${t.workshopDepot || ''}`)
        .join(' ');
      return `${c.counterpart?.name || ''} ${c.counterpart?.roleLabel || ''} ${ticketText}`
        .toLowerCase()
        .includes(q);
    });
  }, [conversations, search, tab]);

  const active = useMemo(
    () => conversations.find((c) => c.id === selectedId) || null,
    [conversations, selectedId]
  );

  // Opening chat from a ticket elsewhere in the app lands on that ticket's
  // first conversation; after that the user's own choice wins.
  useEffect(() => {
    if (!initialRequestId || conversations.length === 0) return;
    if (openedForRef.current === initialRequestId) return;
    const match = conversations.find((c) =>
      (c.tickets || []).some((t) => String(t.requestId) === String(initialRequestId))
    );
    if (match) {
      openedForRef.current = initialRequestId;
      setSelectedId(match.id);
      setMobileShowThread(true);
    }
  }, [initialRequestId, conversations]);

  useEffect(() => {
    if (!selectedId && filtered.length > 0) {
      setSelectedId(filtered[0].id);
    }
  }, [filtered, selectedId]);

  // Close the conversation menu on any outside click
  useEffect(() => {
    if (!menuOpen) return undefined;
    function onDocClick(e) {
      if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false);
    }
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [menuOpen]);

  /**
   * `silent` refreshes keep the thread on screen — no spinner, and a transient
   * network blip does not wipe the conversation. Used by the receipt poll.
   */
  const loadMessages = useCallback(
    async ({ silent = false } = {}) => {
      if (!active) {
        setMessages([]);
        return;
      }
      if (!silent) setLoadingMessages(true);
      try {
        const res = await api.getConversation(active.channel, active.peerId);
        setMessages(res.messages || []);
        setCanPost(Boolean(res.canPost));
        setIsClosed(Boolean(res.isClosed));
        // Replies land on the ticket still in play, which the server picks.
        setPostsTo(res.postsTo || null);
        setTickets(res.tickets || []);
        setError('');
      } catch (err) {
        if (!silent) {
          setError(err.message);
          setMessages([]);
          setCanPost(false);
          setPostsTo(null);
        }
      } finally {
        if (!silent) setLoadingMessages(false);
      }
    },
    [active]
  );

  useEffect(() => {
    loadMessages();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.id, chatSignal]);

  /**
   * Ticks have to move on their own: the sender is sitting on an open thread
   * when the other side reads it. The WebSocket receipt pointer covers that,
   * but deployments without a socket fall back to polling, so poll quietly
   * here too while a conversation is open.
   */
  useEffect(() => {
    if (!active) return undefined;
    const timer = setInterval(() => {
      if (document.hidden) return;
      loadMessages({ silent: true });
      loadThreads();
    }, 7000);
    return () => clearInterval(timer);
  }, [active, loadMessages, loadThreads]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages.length, loadingMessages]);

  async function handleArchive() {
    if (!active) return;
    setBusyAction(true);
    setError('');
    try {
      const next = !active.isArchived;
      await api.archiveConversation(active.channel, active.peerId, next);
      setNotice(next ? 'Conversation archived.' : 'Conversation restored to your inbox.');
      setMenuOpen(false);
      await loadThreads();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyAction(false);
    }
  }

  async function handleDelete() {
    if (!active) return;
    const who = active.counterpart?.name || 'this contact';
    const scope =
      active.ticketCount > 1 ? ` (all ${active.ticketCount} tickets you share)` : '';
    const ok = window.confirm(
      `Clear your conversation with ${who}${scope}?\n\n` +
        'This removes it for you only. The other side keeps the full ' +
        'conversation, and it will come back here if they reply.'
    );
    if (!ok) return;

    setBusyAction(true);
    setError('');
    try {
      await api.clearConversation(active.channel, active.peerId);
      setNotice('Cleared from your inbox. The other side keeps the record.');
      setMenuOpen(false);
      setSelectedId(null);
      setMessages([]);
      setMobileShowThread(false);
      await loadThreads();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyAction(false);
    }
  }

  function handlePickFiles(e) {
    setError('');
    const picked = Array.from(e.target.files || []);
    const next = [...pendingFiles];

    for (const file of picked) {
      if (next.length >= MAX_FILES) {
        setError(`At most ${MAX_FILES} files per message.`);
        break;
      }
      if (!ALLOWED_TYPES.includes(file.type)) {
        setError(`"${file.name}" is not a PDF or image.`);
        continue;
      }
      if (file.size > MAX_FILE_BYTES) {
        setError(`"${file.name}" is larger than 5 MB.`);
        continue;
      }
      next.push(file);
    }

    setPendingFiles(next);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  async function handleSend(e) {
    e.preventDefault();
    if (!canPost || sending || !active) return;
    const text = draft.trim();
    if (!text && pendingFiles.length === 0) return;

    setSending(true);
    setError('');
    try {
      const attachments = await Promise.all(
        pendingFiles.map(async (file) => ({
          filename: file.name,
          mimeType: file.type,
          dataBase64: await fileToBase64(file),
        }))
      );
      await api.sendConversationMessage(active.channel, active.peerId, {
        body: text,
        attachments,
      });
      setDraft('');
      setPendingFiles([]);
      await loadMessages();
      loadThreads();
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  }

  const suggestions = QUICK_REPLIES[active?.direction] || [];
  const counterpart = active?.counterpart || null;
  const counterpartRole =
    config?.roleLabels?.[counterpart?.role] || counterpart?.roleLabel || '';

  /**
   * Day separators, plus a ticket separator whenever the conversation moves to
   * another locomotive: one chat per person can carry several jobs, so each
   * stretch of messages says which one it belongs to.
   */
  const grouped = useMemo(() => {
    const ticketById = new Map(tickets.map((t) => [String(t.requestId), t]));
    const out = [];
    let lastDay = null;
    let lastTicket = null;

    for (const m of messages) {
      const d = dayLabel(m.createdAt);
      if (d !== lastDay) {
        out.push({ type: 'day', key: `day-${m._id}`, label: d });
        lastDay = d;
      }

      const ticketId = String(m.requestId);
      if (tickets.length > 1 && ticketId !== lastTicket) {
        const t = ticketById.get(ticketId);
        if (t) {
          out.push({
            type: 'ticket',
            key: `ticket-${m._id}`,
            label: `${t.ticketCode} · ${t.nodeId} ${t.locomotiveName} · ${
              config?.parameterRegister?.[t.subsystem]?.label || t.subsystem
            }`,
            isClosed: t.isClosed,
          });
        }
        lastTicket = ticketId;
      }

      out.push({ type: 'msg', key: m._id, msg: m });
    }
    return out;
  }, [messages, tickets, config]);

  return (
    <div className="chat-page">
      {error && (
        <div className="alert-banner alert-error" style={{ margin: 0 }}>
          {error}
        </div>
      )}
      {notice && (
        <div
          className="alert-banner alert-success"
          style={{ margin: 0, display: 'flex', justifyContent: 'space-between', gap: 10 }}
        >
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice('')}
            style={{ border: 'none', background: 'none', color: 'inherit', cursor: 'pointer' }}
            aria-label="Dismiss"
          >
            <X size={14} />
          </button>
        </div>
      )}

      <div className={`chat-layout ${mobileShowThread ? 'show-thread' : ''}`}>
        {/* ---- Inbox ---- */}
        <aside className="chat-threads">
          <div className="chat-threads-head">
            <div className="chat-inbox-row">
              <div className="chat-inbox-title">Inbox</div>
              <button
                type="button"
                className={`chat-icon-btn ${searchOpen ? 'active' : ''}`}
                onClick={() => {
                  setSearchOpen((v) => !v);
                  if (searchOpen) setSearch('');
                }}
                aria-label={searchOpen ? 'Close search' : 'Search conversations'}
              >
                {searchOpen ? <X size={16} /> : <Search size={16} />}
              </button>
            </div>

            {searchOpen && (
              <div className="chat-search-wrap">
                <Search size={14} />
                <input
                  className="chat-search"
                  placeholder="Search person, ticket, train…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  autoFocus
                />
              </div>
            )}

            <div className="chat-tabs" role="tablist">
              {TABS.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.key}
                  className={`chat-tab ${tab === t.key ? 'active' : ''}`}
                  onClick={() => setTab(t.key)}
                >
                  {t.key === 'ARCHIVED' && <Archive size={12} />}
                  {t.label}
                  {t.key === 'UNREAD' && unreadCount > 0 && (
                    <span className="chat-tab-count">{unreadCount}</span>
                  )}
                  {t.key === 'ARCHIVED' && archivedCount > 0 && (
                    <span className="chat-tab-count">{archivedCount}</span>
                  )}
                </button>
              ))}
            </div>
          </div>

          <div className="chat-threads-scroll">
            {loadingThreads ? (
              <div className="chat-empty">
                <Loader2 size={16} className="spin" /> Loading…
              </div>
            ) : filtered.length === 0 ? (
              <div className="chat-empty">
                <MessageSquare size={22} />
                <div>
                  {tab === 'ARCHIVED'
                    ? 'Nothing archived.'
                    : 'No conversations yet. One opens as soon as a ticket is assigned.'}
                </div>
              </div>
            ) : (
              filtered.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={`chat-thread-item ${c.id === selectedId ? 'active' : ''} ${
                    c.unreadCount > 0 ? 'unread' : ''
                  }`}
                  onClick={() => {
                    setSelectedId(c.id);
                    setMobileShowThread(true);
                  }}
                >
                  <Avatar
                    userId={c.counterpart?.userId}
                    name={c.counterpart?.name}
                    hasAvatar={c.counterpart?.hasAvatar}
                    version={c.counterpart?.avatarVersion}
                    size={42}
                    className="chat-thread-photo"
                  />
                  <span className="chat-thread-main">
                    <span className="chat-thread-row1">
                      <span className="chat-thread-title">{c.counterpart?.name || c.label}</span>
                      <span className="chat-thread-date">
                        {c.lastMessage ? relativeDay(c.lastMessage.createdAt) : ''}
                      </span>
                    </span>
                    <span className="chat-thread-sub">
                      {config?.roleLabels?.[c.counterpart?.role] || c.counterpart?.roleLabel || ''}
                    </span>
                    <span className="chat-thread-preview">
                      {c.lastMessage ? (
                        <>
                          {c.lastMessage.isMine && !c.lastMessage.isSystem && (
                            <MessageTicks status={c.lastMessage.status} compact />
                          )}
                          {!c.lastMessage.isSystem && (
                            <strong>
                              {c.lastMessage.isMine
                                ? 'You'
                                : c.lastMessage.senderName.split(' ')[0]}
                              :
                            </strong>
                          )}{' '}
                          {c.lastMessage.hasAttachments && !c.lastMessage.body
                            ? 'Attachment'
                            : c.lastMessage.body}
                        </>
                      ) : (
                        <em>No messages yet</em>
                      )}
                    </span>
                    <span className="chat-thread-tags">
                      <span className="chat-tag ticket mono">
                        {c.permanent
                          ? 'Direct line'
                          : c.ticketCount > 1
                          ? `${c.ticketCount} tickets`
                          : c.ticketCode}
                      </span>
                      {c.isClosed && (
                        <span className="chat-tag closed">
                          <CheckCircle2 size={10} /> Closed
                        </span>
                      )}
                      {c.unreadCount > 0 && <span className="badge-count">{c.unreadCount}</span>}
                    </span>
                  </span>
                </button>
              ))
            )}
          </div>
        </aside>

        {/* ---- Conversation ---- */}
        <section className="chat-conversation">
          {!active ? (
            <div className="chat-empty" style={{ height: '100%' }}>
              <MessageSquare size={26} />
              <div>Select a conversation to open it.</div>
            </div>
          ) : (
            <>
              <header className="chat-conv-head">
                <button
                  type="button"
                  className="chat-back-btn"
                  onClick={() => setMobileShowThread(false)}
                  aria-label="Back to conversations"
                >
                  <ArrowLeft size={18} />
                </button>
                <Avatar
                  userId={counterpart?.userId}
                  name={counterpart?.name}
                  hasAvatar={counterpart?.hasAvatar}
                  version={counterpart?.avatarVersion}
                  size={40}
                />
                <div className="chat-conv-id">
                  <div className="chat-conv-title">{counterpart?.name || active.label}</div>
                  <div className="chat-conv-sub">
                    {counterpartRole}
                    {counterpart?.depot ? ` · ${counterpart.depot}` : ''}
                  </div>
                </div>
                {/* The permanent Board line has no archive or clear */}
                {!active.permanent && (
                  <div className="chat-menu-wrap" ref={menuRef}>
                    <button
                      type="button"
                      className="chat-menu-btn"
                      onClick={() => setMenuOpen((v) => !v)}
                      aria-label="Conversation options"
                      disabled={busyAction}
                    >
                      <MoreVertical size={18} />
                    </button>
                    {menuOpen && (
                      <div className="chat-menu">
                        <button type="button" onClick={handleArchive}>
                          {active.isArchived ? (
                            <>
                              <ArchiveRestore size={15} /> Restore to inbox
                            </>
                          ) : (
                            <>
                              <Archive size={15} /> Archive
                            </>
                          )}
                        </button>
                        <button type="button" className="danger" onClick={handleDelete}>
                          <Trash2 size={15} /> Delete for me
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </header>

              {/* What this conversation is actually about */}
              <div className="chat-context-line">
                {active.permanent ? (
                  <>
                    <strong>Permanent direct line</strong> · always open
                    {active.ticketCount > 0
                      ? ` · ${active.ticketCount} ${
                          active.ticketCount === 1 ? 'ticket' : 'tickets'
                        } in this zone`
                      : ''}
                  </>
                ) : active.ticketCount > 1 ? (
                  <>
                    <strong>{active.ticketCount} tickets</strong> with this contact
                    {active.openTicketCount > 0 ? ` · ${active.openTicketCount} open` : ''}
                    {postsTo ? (
                      <>
                        {' '}
                        · replies go to <span className="mono">{postsTo.ticketCode}</span>{' '}
                        ({postsTo.nodeId})
                      </>
                    ) : null}
                  </>
                ) : (
                  <>
                    <span className="mono">{active.ticketCode}</span> · {active.nodeId}{' '}
                    {active.locomotiveName} ·{' '}
                    {config?.parameterRegister?.[active.subsystem]?.label || active.subsystem}
                    {active.direction === 'UPWARD'
                      ? ' · assigned to you'
                      : active.direction === 'DOWNWARD'
                      ? ' · assigned by you'
                      : ''}
                  </>
                )}
              </div>

              <div className="chat-messages" ref={scrollRef}>
                {loadingMessages ? (
                  <div className="chat-empty">
                    <Loader2 size={16} className="spin" /> Loading messages…
                  </div>
                ) : grouped.length === 0 ? (
                  <div className="chat-empty">
                    <MessageSquare size={22} />
                    <div>No messages here yet. Say something to get started.</div>
                  </div>
                ) : (
                  grouped.map((item) =>
                    item.type === 'day' ? (
                      <div key={item.key} className="chat-day-sep">
                        <span>{item.label}</span>
                      </div>
                    ) : item.type === 'ticket' ? (
                      <div key={item.key} className="chat-ticket-sep">
                        <span>
                          {item.label}
                          {item.isClosed ? ' · signed off' : ''}
                        </span>
                      </div>
                    ) : item.msg.isSystem ? (
                      <div key={item.key} className="chat-system-msg">
                        {item.msg.body}
                      </div>
                    ) : (
                      <div
                        key={item.key}
                        className={`chat-msg ${item.msg.isMine ? 'mine' : 'theirs'}`}
                      >
                        {!item.msg.isMine && (
                          <Avatar
                            userId={item.msg.senderId}
                            name={item.msg.senderName}
                            hasAvatar={
                              String(item.msg.senderId) === String(counterpart?.userId) &&
                              counterpart?.hasAvatar
                            }
                            version={counterpart?.avatarVersion}
                            size={30}
                            className="chat-msg-photo"
                          />
                        )}
                        <div className="chat-msg-col">
                          {!item.msg.isMine && (
                            <div className="chat-msg-sender">
                              {item.msg.senderName}
                              <span className="chat-msg-role">
                                {config?.roleLabels?.[item.msg.senderRole] || item.msg.senderRole}
                              </span>
                            </div>
                          )}
                          <div className="chat-msg-bubble">
                            {item.msg.body && <div className="chat-msg-body">{item.msg.body}</div>}
                            {item.msg.attachments.length > 0 && (
                              <div className="chat-msg-attachments">
                                {item.msg.attachments.map((a) => (
                                  <AttachmentChip key={a.attachmentId} attachment={a} />
                                ))}
                              </div>
                            )}
                          </div>
                          <span className="chat-msg-meta">
                            <time className="chat-msg-time">{formatTime(item.msg.createdAt)}</time>
                            {item.msg.isMine && (
                              <MessageTicks
                                status={item.msg.status}
                                seenBy={item.msg.seenBy || []}
                              />
                            )}
                          </span>
                        </div>
                      </div>
                    )
                  )
                )}
              </div>

              {/* Composer, or the closed-conversation record notice */}
              {isClosed ? (
                <div className="chat-closed-banner">
                  <CheckCircle2 size={18} />
                  <div>
                    <strong>CONVERSATION CLOSED</strong>
                    <div>
                      The job has been handed back and accepted. The thread is kept as a record.
                    </div>
                  </div>
                </div>
              ) : canPost ? (
                <form className="chat-composer" onSubmit={handleSend}>
                  {pendingFiles.length > 0 && (
                    <div className="chat-pending-files">
                      {pendingFiles.map((f, idx) => (
                        <span key={`${f.name}-${idx}`} className="chat-pending-chip">
                          {f.type === 'application/pdf' ? <FileText size={12} /> : <ImageIcon size={12} />}
                          {f.name} ({formatBytes(f.size)})
                          <button
                            type="button"
                            onClick={() => setPendingFiles(pendingFiles.filter((_, i) => i !== idx))}
                            aria-label={`Remove ${f.name}`}
                          >
                            <X size={12} />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}

                  {suggestions.length > 0 && !draft.trim() && (
                    <div className="chat-suggestions">
                      {suggestions.map((s) => (
                        <button
                          key={s}
                          type="button"
                          className="chat-suggestion"
                          onClick={() => {
                            setDraft(s);
                            inputRef.current?.focus();
                          }}
                        >
                          {s}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="chat-composer-row">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".pdf,image/png,image/jpeg,image/webp,image/gif,application/pdf"
                      multiple
                      style={{ display: 'none' }}
                      onChange={handlePickFiles}
                    />
                    <button
                      type="button"
                      className="chat-attach-btn"
                      onClick={() => fileInputRef.current?.click()}
                      title="Attach PDF or image (max 5 MB each)"
                      disabled={sending || pendingFiles.length >= MAX_FILES}
                    >
                      <Paperclip size={17} />
                    </button>

                    <textarea
                      ref={inputRef}
                      className="chat-input"
                      rows={1}
                      placeholder="Type a message…"
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          handleSend(e);
                        }
                      }}
                      disabled={sending}
                    />

                    <button
                      type="submit"
                      className="chat-send-btn"
                      disabled={sending || (!draft.trim() && pendingFiles.length === 0)}
                      aria-label="Send"
                    >
                      {sending ? <Loader2 size={17} className="spin" /> : <Send size={17} />}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="chat-readonly-banner">
                  <Eye size={15} />
                  This conversation is not open for replies right now.
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
