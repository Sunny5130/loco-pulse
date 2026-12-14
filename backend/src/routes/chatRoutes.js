import express from 'express';
import {
  CHAT_ALLOWED_MIME_TYPES,
  CHAT_CHANNELS,
  CHAT_CHANNEL_LABELS,
  CHAT_CHANNEL_VIEW,
  CHAT_MAX_FILES_PER_MESSAGE,
  CHAT_MAX_FILE_BYTES,
  ROLES,
} from '../config/constants.js';
import { MaintenanceRequest } from '../models/MaintenanceRequest.js';
import { TicketMessage } from '../models/TicketMessage.js';
import { ChatAttachment } from '../models/ChatAttachment.js';
import { ChatThreadState } from '../models/ChatThreadState.js';
import { User } from '../models/User.js';
import { requireAuth } from '../middleware/auth.js';
import {
  fetchChatAttachmentBuffer,
  isCloudinaryEnabled,
  uploadChatAttachment,
} from '../services/cloudinaryService.js';
import {
  broadcastMessagePointer,
  broadcastReceiptUpdate,
  canPostChannel,
  canReadChannel,
  counterpartOf,
  describeChannels,
  describeCounterpart,
  ensureBoardConversation,
  hasTicketJurisdiction,
  idOf,
  isChannelClosed,
  isTicketClosed,
  postableChannels,
  readableChannels,
  receiptStatus,
  seenByNames,
} from '../services/chatService.js';

const router = express.Router();

// Attachments arrive base64-encoded in JSON, so this router needs a larger
// body budget than the 1mb global default.
router.use(express.json({ limit: '24mb' }));

/** Everyone a ticket's conversations can be with, photos included. */
const PARTICIPANT_POPULATE = [
  { path: 'supervisorId', select: 'name email role state zoneCode avatar' },
  { path: 'assistantSupervisorId', select: 'name email role state depot avatar' },
  { path: 'engineerId', select: 'name email role depot specialty avatar' },
];

/**
 * The single Railway Board account, which is the other end of every
 * Board <-> Supervisor conversation.
 */
function loadBoardUser() {
  return User.findOne({ role: ROLES.RAILWAY_BOARD }).select('name role avatar').lean();
}

class ChatError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * Decode and check every attachment before anything is written, so a bad file
 * in the batch cannot leave half a message behind.
 */
function prepareAttachments(files) {
  const prepared = [];
  for (const file of files) {
    const { filename, mimeType, dataBase64 } = file || {};
    if (!filename || !mimeType || !dataBase64) {
      throw new ChatError(400, 'Each attachment needs a filename, type and data.');
    }
    if (!CHAT_ALLOWED_MIME_TYPES.includes(mimeType)) {
      throw new ChatError(400, `Unsupported file type: ${mimeType}. Only PDF and images are allowed.`);
    }

    let buffer;
    try {
      buffer = Buffer.from(String(dataBase64), 'base64');
    } catch {
      throw new ChatError(400, `Could not decode "${filename}".`);
    }
    if (buffer.length === 0) throw new ChatError(400, `"${filename}" is empty.`);
    if (buffer.length > CHAT_MAX_FILE_BYTES) {
      throw new ChatError(
        400,
        `"${filename}" exceeds the ${Math.round(CHAT_MAX_FILE_BYTES / (1024 * 1024))} MB limit.`
      );
    }

    prepared.push({
      filename: String(filename).slice(0, 180),
      mimeType,
      size: buffer.length,
      data: buffer,
    });
  }
  return prepared;
}

async function storeAttachments(prepared, { requestId, supervisorId, channel, userId }) {
  const saved = [];
  for (const file of prepared) {
    let stored = { storage: 'MONGO', data: file.data };

    if (isCloudinaryEnabled()) {
      try {
        const up = await uploadChatAttachment({
          buffer: file.data,
          filename: file.filename,
          mimeType: file.mimeType,
          requestId: requestId ? String(requestId) : 'direct',
        });
        stored = {
          storage: 'CLOUDINARY',
          publicId: up.publicId,
          resourceType: up.resourceType,
          format: up.format,
          data: null,
        };
      } catch (uploadErr) {
        throw new ChatError(502, `Could not store "${file.filename}": ${uploadErr.message}`);
      }
    }

    const doc = await ChatAttachment.create({
      requestId: requestId || null,
      supervisorId: supervisorId || null,
      channel,
      filename: file.filename,
      mimeType: file.mimeType,
      size: file.size,
      uploadedById: userId,
      ...stored,
    });
    saved.push({
      attachmentId: doc._id,
      filename: doc.filename,
      mimeType: doc.mimeType,
      size: doc.size,
    });
  }
  return saved;
}

/** Validates and writes one message; throws ChatError on anything rejected. */
async function createChatMessage({ user, channel, requestId, supervisorId, body, attachments }) {
  const text = typeof body === 'string' ? body.trim() : '';
  const files = Array.isArray(attachments) ? attachments : [];

  if (!text && files.length === 0) throw new ChatError(400, 'Message cannot be empty.');
  if (text.length > 4000) {
    throw new ChatError(400, 'Message is too long (4000 characters max).');
  }
  if (files.length > CHAT_MAX_FILES_PER_MESSAGE) {
    throw new ChatError(400, `At most ${CHAT_MAX_FILES_PER_MESSAGE} files per message.`);
  }

  const prepared = prepareAttachments(files);
  const savedAttachments = await storeAttachments(prepared, {
    requestId,
    supervisorId,
    channel,
    userId: user._id,
  });

  const message = await TicketMessage.create({
    requestId: requestId || null,
    supervisorId: supervisorId || null,
    channel,
    senderId: user._id,
    senderName: user.name,
    senderRole: user.role,
    isSystem: false,
    body: text,
    attachments: savedAttachments,
    deliveredTo: [user._id],
    readBy: [user._id],
  });

  broadcastMessagePointer(message);
  return message;
}

/**
 * Every ticket this user shares with one other person in one channel.
 *
 * A conversation belongs to the pair of people, not to a ticket: handing a
 * second locomotive to the same Depot AMS continues the chat that is already
 * open with them instead of starting another one.
 */
async function loadConversation(user, channel, peerId) {
  const [tickets, boardUser] = await Promise.all([
    MaintenanceRequest.find().populate(PARTICIPANT_POPULATE).sort({ updatedAt: -1 }).lean(),
    channel === CHAT_CHANNELS.BOARD_SUPERVISOR ? loadBoardUser() : Promise.resolve(null),
  ]);

  const matched = [];
  let counterpart = null;

  for (const ticket of tickets) {
    if (!readableChannels(user, ticket).includes(channel)) continue;
    const { person } = counterpartOf(user, ticket, channel, boardUser);
    if (idOf(person) !== String(peerId)) continue;
    if (!counterpart) counterpart = person;
    matched.push(ticket);
  }

  // Newest first, so the ticket a message goes to is the one in play.
  const open = matched.filter((t) => canPostChannel(user, t, channel));

  return {
    tickets: matched,
    openTickets: open,
    primary: open[0] || matched[0] || null,
    counterpart,
  };
}

/**
 * The standing Railway Board ↔ State Supervisor conversation for one
 * supervisor: open from the day their account exists, never closed, never
 * cleared, and never duplicated. Tickets add their notes to this same thread.
 */
async function loadBoardConversation(user, peerId) {
  const boardUser = await loadBoardUser();

  let supervisor = null;
  let counterpart = null;

  if (user.role === ROLES.MAINTENANCE_SUPERVISOR) {
    if (!boardUser || idOf(boardUser) !== String(peerId)) return null;
    supervisor = user;
    counterpart = boardUser;
  } else if (user.role === ROLES.RAILWAY_BOARD) {
    supervisor = await User.findOne({
      _id: peerId,
      role: ROLES.MAINTENANCE_SUPERVISOR,
    })
      .select('name role state zoneCode avatar')
      .lean();
    if (!supervisor) return null;
    counterpart = supervisor;
  } else {
    return null;
  }

  // Older notes were filed against a ticket; they belong to this same thread.
  const tickets = await MaintenanceRequest.find({ supervisorId: supervisor._id })
    .populate(PARTICIPANT_POPULATE)
    .sort({ updatedAt: -1 })
    .lean();
  const started = tickets.filter((t) =>
    readableChannels(user, t).includes(CHAT_CHANNELS.BOARD_SUPERVISOR)
  );

  return {
    kind: 'BOARD',
    channel: CHAT_CHANNELS.BOARD_SUPERVISOR,
    peer: String(peerId),
    supervisor,
    counterpart,
    tickets: started,
    openTickets: started,
    primary: null,
    permanent: true,
  };
}

/**
 * The permanent Board lines this user has: one for a supervisor, and one per
 * supervisor for the Railway Board. They are listed whether or not anything
 * has been said and whether or not any ticket exists.
 */
async function buildBoardThreads(user, me) {
  const boardUser = await loadBoardUser();

  let pairs = [];
  if (user.role === ROLES.MAINTENANCE_SUPERVISOR) {
    if (!boardUser) return { threads: [], newlyDelivered: [] };
    pairs = [{ supervisor: user, counterpart: boardUser }];
  } else if (user.role === ROLES.RAILWAY_BOARD) {
    const supervisors = await User.find({ role: ROLES.MAINTENANCE_SUPERVISOR })
      .select('name role state zoneCode avatar')
      .sort({ state: 1 })
      .lean();
    pairs = supervisors.map((s) => ({ supervisor: s, counterpart: s }));
  } else {
    return { threads: [], newlyDelivered: [] };
  }

  const view = CHAT_CHANNEL_VIEW[user.role]?.[CHAT_CHANNELS.BOARD_SUPERVISOR] || {};
  const supervisorIds = pairs.map((p) => p.supervisor._id);

  // Open any line that has never been opened before, then read every
  // supervisor's tickets and messages in one pass each.
  const opened = await TicketMessage.distinct('supervisorId', {
    channel: CHAT_CHANNELS.BOARD_SUPERVISOR,
    supervisorId: { $in: supervisorIds },
  });
  const openedSet = new Set(opened.map((id) => String(id)));
  await Promise.all(
    pairs
      .filter((p) => !openedSet.has(String(p.supervisor._id)))
      .map((p) => ensureBoardConversation(p.supervisor).catch(() => null))
  );

  const allTickets = await MaintenanceRequest.find({ supervisorId: { $in: supervisorIds } })
    .select(
      'ticketCode nodeId locomotiveName subsystem severity status state zoneCode workshopDepot supervisorId updatedAt'
    )
    .sort({ updatedAt: -1 })
    .lean();
  const ticketsBySupervisor = new Map();
  for (const t of allTickets) {
    const k = idOf(t.supervisorId);
    if (!ticketsBySupervisor.has(k)) ticketsBySupervisor.set(k, []);
    ticketsBySupervisor.get(k).push(t);
  }
  const supervisorByTicket = new Map(allTickets.map((t) => [String(t._id), idOf(t.supervisorId)]));

  const allMessages = await TicketMessage.find({
    channel: CHAT_CHANNELS.BOARD_SUPERVISOR,
    $or: [
      { supervisorId: { $in: supervisorIds } },
      { requestId: { $in: allTickets.map((t) => t._id) } },
    ],
  })
    .sort({ createdAt: 1 })
    .populate('readBy', 'role')
    .populate('deliveredTo', 'role')
    .lean();
  const messagesBySupervisor = new Map();
  for (const m of allMessages) {
    const k = m.supervisorId
      ? idOf(m.supervisorId)
      : supervisorByTicket.get(String(m.requestId)) || '';
    if (!k) continue;
    if (!messagesBySupervisor.has(k)) messagesBySupervisor.set(k, []);
    messagesBySupervisor.get(k).push(m);
  }

  const threads = [];
  const newlyDelivered = [];

  for (const { supervisor, counterpart } of pairs) {
    const supKey = String(supervisor._id);
    const tickets = ticketsBySupervisor.get(supKey) || [];
    const messages = messagesBySupervisor.get(supKey) || [];

    const last = messages[messages.length - 1] || null;
    const fromOthers = messages.filter((m) => !m.isSystem && idOf(m.senderId) !== me);
    for (const m of fromOthers) {
      if (!(m.deliveredTo || []).some((uid) => idOf(uid) === me)) newlyDelivered.push(m);
    }

    threads.push({
      id: `${CHAT_CHANNELS.BOARD_SUPERVISOR}__${idOf(counterpart)}`,
      channel: CHAT_CHANNELS.BOARD_SUPERVISOR,
      peerId: idOf(counterpart),
      counterpart: describeCounterpart(counterpart),
      label: view.label || 'Railway Board',
      direction: view.direction || '',
      // Permanent: opened with the supervisor's account, never closed, never
      // archived and never cleared.
      permanent: true,
      canPost: true,
      isClosed: false,
      isArchived: false,
      tickets: tickets.map((t) => ({
        requestId: t._id,
        ticketCode: t.ticketCode,
        nodeId: t.nodeId,
        locomotiveName: t.locomotiveName,
        subsystem: t.subsystem,
        severity: t.severity,
        status: t.status,
        workshopDepot: t.workshopDepot,
      })),
      ticketCount: tickets.length,
      openTicketCount: tickets.length,
      requestId: tickets[0]?._id || null,
      ticketCode: tickets[0]?.ticketCode || '',
      nodeId: tickets[0]?.nodeId || '',
      locomotiveName: tickets[0]?.locomotiveName || '',
      subsystem: tickets[0]?.subsystem || '',
      state: supervisor.state || '',
      zoneCode: supervisor.zoneCode || '',
      messageCount: messages.length,
      unreadCount: fromOthers.filter((m) => !(m.readBy || []).some((uid) => idOf(uid) === me))
        .length,
      lastMessage: last
        ? {
            senderName: last.senderName,
            body: last.body,
            hasAttachments: (last.attachments || []).length > 0,
            isMine: idOf(last.senderId) === me,
            isSystem: Boolean(last.isSystem),
            status: receiptStatus(last, user._id),
            createdAt: last.createdAt,
          }
        : null,
      updatedAt: last?.createdAt || tickets[0]?.updatedAt || new Date(0),
    });
  }

  return { threads, newlyDelivered };
}

/** Resolves the conversation named by `channel` + `peer`, or answers the request. */
async function requireConversation(req, res) {
  const channel = req.query.channel || req.body?.channel;
  const peer = req.query.peer || req.body?.peer;

  if (!channel || !Object.values(CHAT_CHANNELS).includes(channel)) {
    res.status(400).json({ error: 'A valid channel is required.' });
    return null;
  }
  if (!peer) {
    res.status(400).json({ error: 'A conversation partner is required.' });
    return null;
  }

  if (channel === CHAT_CHANNELS.BOARD_SUPERVISOR) {
    const board = await loadBoardConversation(req.user, peer);
    if (!board) {
      res.status(403).json({ error: 'You do not have a conversation with this person.' });
      return null;
    }
    return board;
  }

  const conversation = await loadConversation(req.user, channel, peer);
  if (conversation.tickets.length === 0) {
    res.status(403).json({ error: 'You do not have a conversation with this person.' });
    return null;
  }
  return { ...conversation, kind: 'TICKET', channel, peer: String(peer), permanent: false };
}

/** Every message in a conversation, whichever way it is addressed. */
function conversationMessageFilter(conversation) {
  const ticketIds = conversation.tickets.map((t) => t._id);
  if (conversation.kind === 'BOARD') {
    return {
      channel: conversation.channel,
      $or: [
        { supervisorId: conversation.supervisor._id },
        ...(ticketIds.length > 0 ? [{ requestId: { $in: ticketIds } }] : []),
      ],
    };
  }
  return { channel: conversation.channel, requestId: { $in: ticketIds } };
}

async function loadTicket(req, res) {
  const ticket = await MaintenanceRequest.findById(req.params.requestId).populate(
    PARTICIPANT_POPULATE
  );
  if (!ticket) {
    res.status(404).json({ error: 'Maintenance ticket not found.' });
    return null;
  }
  if (!hasTicketJurisdiction(req.user, ticket)) {
    res.status(403).json({ error: 'You do not have access to this maintenance ticket.' });
    return null;
  }
  return ticket;
}

function serializeMessage(msg, userId) {
  return {
    _id: msg._id,
    requestId: msg.requestId,
    channel: msg.channel,
    senderId: msg.senderId,
    senderName: msg.senderName,
    senderRole: msg.senderRole,
    isSystem: msg.isSystem,
    body: msg.body,
    attachments: (msg.attachments || []).map((a) => ({
      attachmentId: a.attachmentId,
      filename: a.filename,
      mimeType: a.mimeType,
      size: a.size,
    })),
    isMine: idOf(msg.senderId) === String(userId),
    status: receiptStatus(msg, userId),
    seenBy: seenByNames(msg, userId),
    createdAt: msg.createdAt,
  };
}

/**
 * Channel metadata (labels + which channels this role may use at all).
 */
router.get('/channels', requireAuth, (req, res) => {
  res.json({
    channels: CHAT_CHANNELS,
    channelLabels: CHAT_CHANNEL_LABELS,
    maxFileBytes: CHAT_MAX_FILE_BYTES,
    maxFilesPerMessage: CHAT_MAX_FILES_PER_MESSAGE,
    allowedMimeTypes: CHAT_ALLOWED_MIME_TYPES,
  });
});

/**
 * Record the deliveries a fetch just made, then nudge the senders so their
 * single tick becomes two without waiting for a reload.
 */
async function recordDeliveries(user, newlyDelivered) {
  if (newlyDelivered.length === 0) return;
  const ack = await TicketMessage.updateMany(
    { _id: { $in: newlyDelivered.map((m) => m._id) }, deliveredTo: { $ne: user._id } },
    { $addToSet: { deliveredTo: user._id } }
  );
  if (ack.modifiedCount === 0) return;

  const touched = new Set(
    newlyDelivered.map((m) => String(m.requestId || m.supervisorId)).filter(Boolean)
  );
  for (const requestId of touched) {
    broadcastReceiptUpdate({ requestId, kind: 'DELIVERED' });
  }
}

/** Busiest / most recently active conversations first. */
function sortThreads(threads) {
  return [...threads].sort((a, b) => {
    if (b.unreadCount !== a.unreadCount) return b.unreadCount - a.unreadCount;
    const aT = a.lastMessage ? new Date(a.lastMessage.createdAt) : new Date(a.updatedAt);
    const bT = b.lastMessage ? new Date(b.lastMessage.createdAt) : new Date(b.updatedAt);
    return bT - aT;
  });
}

/**
 * This user's conversations — one row per person, not one per ticket, so the
 * inbox reads like a contact list.
 *
 * Every State Supervisor has one permanent line to the Railway Board, open
 * from the day their account exists. A ticket conversation appears once the
 * work was handed to one of the two, folds every further ticket with that same
 * person into itself, and stays on as a record after the job is signed off.
 */
router.get('/threads', requireAuth, async (req, res) => {
  try {
    const [tickets, boardUser] = await Promise.all([
      MaintenanceRequest.find().populate(PARTICIPANT_POPULATE).sort({ updatedAt: -1 }).lean(),
      loadBoardUser(),
    ]);

    const me = String(req.user._id);
    // The permanent Board lines exist with or without a ticket, so they are
    // built first and never depend on the ticket scan below.
    const board = await buildBoardThreads(req.user, me);

    const visible = tickets.filter((t) => hasTicketJurisdiction(req.user, t));
    if (visible.length === 0) {
      await recordDeliveries(req.user, board.newlyDelivered);
      return res.json({ threads: sortThreads(board.threads) });
    }

    const visibleIds = visible.map((t) => t._id);
    const [messages, states] = await Promise.all([
      TicketMessage.find({ requestId: { $in: visibleIds } })
        .sort({ createdAt: 1 })
        // Roles only — enough to tell a conversation partner from an observer
        // when working out the tick state of the sender's own last message.
        .populate('readBy', 'role')
        .populate('deliveredTo', 'role')
        .lean(),
      ChatThreadState.find({ userId: req.user._id, requestId: { $in: visibleIds } }).lean(),
    ]);

    const key = (requestId, channel) => `${requestId}__${channel}`;
    const stateByConversation = new Map(
      states.map((s) => [key(String(s.requestId), s.channel), s])
    );

    const byConversation = new Map();
    for (const m of messages) {
      const k = key(String(m.requestId), m.channel);
      if (!byConversation.has(k)) byConversation.set(k, []);
      byConversation.get(k).push(m);
    }

    // Messages this user can see but has never pulled down before: fetching the
    // inbox *is* the delivery, so these earn their second tick.
    const newlyDelivered = [...board.newlyDelivered];
    const threadsRaw = [];

    for (const ticket of visible) {
      const postable = postableChannels(req.user, ticket);

      for (const view of describeChannels(req.user, ticket)) {
        const { channel } = view;
        // The Board line is standing, not per ticket: its rows are built above.
        if (channel === CHAT_CHANNELS.BOARD_SUPERVISOR) continue;
        const id = key(String(ticket._id), channel);
        const state = stateByConversation.get(id);
        const clearedAt = state?.clearedAt ? new Date(state.clearedAt) : null;

        const convMessages = (byConversation.get(id) || []).filter(
          (m) => !clearedAt || new Date(m.createdAt) > clearedAt
        );

        const last = convMessages[convMessages.length - 1] || null;
        const fromOthers = convMessages.filter((m) => !m.isSystem && idOf(m.senderId) !== me);
        const unread = fromOthers.filter(
          (m) => !(m.readBy || []).some((uid) => idOf(uid) === me)
        ).length;

        for (const m of fromOthers) {
          if (!(m.deliveredTo || []).some((uid) => idOf(uid) === me)) {
            newlyDelivered.push(m);
          }
        }

        const { person } = counterpartOf(req.user, ticket, channel, boardUser);

        threadsRaw.push({
          id,
          requestId: ticket._id,
          channel,
          peerId: idOf(person) || null,
          // Who this conversation is with — the inbox shows the person, with
          // the locomotives kept as context underneath.
          counterpart: describeCounterpart(person),
          label: view.label,
          direction: view.direction,
          ticketCode: ticket.ticketCode,
          nodeId: ticket.nodeId,
          locomotiveName: ticket.locomotiveName,
          subsystem: ticket.subsystem,
          severity: ticket.severity,
          status: ticket.status,
          state: ticket.state,
          zoneCode: ticket.zoneCode,
          workshopDepot: ticket.workshopDepot,
          canPost: postable.includes(channel),
          isClosed: isChannelClosed(ticket, channel),
          isArchived: Boolean(state?.archived),
          wasCleared: Boolean(clearedAt),
          messageCount: convMessages.length,
          unreadCount: unread,
          lastMessage: last
            ? {
                senderName: last.senderName,
                body: last.body,
                hasAttachments: (last.attachments || []).length > 0,
                isMine: idOf(last.senderId) === me,
                isSystem: Boolean(last.isSystem),
                status: receiptStatus(last, req.user._id),
                createdAt: last.createdAt,
              }
            : null,
          updatedAt: ticket.updatedAt,
        });
      }
    }

    // A conversation the user cleared stays hidden until something new arrives.
    const rows = threadsRaw.filter((t) => !(t.wasCleared && t.messageCount === 0));

    /*
     * One row per person, not per ticket: every ticket this user shares with
     * the same person in the same channel folds into a single conversation,
     * carrying all of their locomotives as context.
     */
    const byPerson = new Map();
    for (const row of rows) {
      const groupId = `${row.channel}__${row.peerId || 'unknown'}`;
      let group = byPerson.get(groupId);
      if (!group) {
        group = {
          id: groupId,
          channel: row.channel,
          peerId: row.peerId,
          counterpart: row.counterpart,
          label: row.label,
          direction: row.direction,
          tickets: [],
          messageCount: 0,
          unreadCount: 0,
          lastMessage: null,
          updatedAt: row.updatedAt,
        };
        byPerson.set(groupId, group);
      }

      group.tickets.push({
        requestId: row.requestId,
        ticketCode: row.ticketCode,
        nodeId: row.nodeId,
        locomotiveName: row.locomotiveName,
        subsystem: row.subsystem,
        severity: row.severity,
        status: row.status,
        state: row.state,
        zoneCode: row.zoneCode,
        workshopDepot: row.workshopDepot,
        canPost: row.canPost,
        isClosed: row.isClosed,
        isArchived: row.isArchived,
        messageCount: row.messageCount,
        unreadCount: row.unreadCount,
        updatedAt: row.updatedAt,
      });

      group.messageCount += row.messageCount;
      group.unreadCount += row.unreadCount;
      if (
        row.lastMessage &&
        (!group.lastMessage ||
          new Date(row.lastMessage.createdAt) > new Date(group.lastMessage.createdAt))
      ) {
        group.lastMessage = row.lastMessage;
      }
      if (new Date(row.updatedAt) > new Date(group.updatedAt)) group.updatedAt = row.updatedAt;
    }

    const threads = [...byPerson.values()].map((group) => {
      // The ticket a reply lands on: the most recently touched one still open.
      const open = group.tickets.filter((t) => t.canPost);
      const primary = open[0] || group.tickets[0];
      return {
        ...group,
        // Kept for anything that still points at a single ticket (opening the
        // chat from a ticket elsewhere in the app, the header context line).
        requestId: primary.requestId,
        ticketCode: primary.ticketCode,
        nodeId: primary.nodeId,
        locomotiveName: primary.locomotiveName,
        subsystem: primary.subsystem,
        severity: primary.severity,
        status: primary.status,
        state: primary.state,
        zoneCode: primary.zoneCode,
        workshopDepot: primary.workshopDepot,
        ticketCount: group.tickets.length,
        openTicketCount: open.length,
        canPost: open.length > 0,
        // Only a conversation with nothing left open reads as finished.
        isClosed: open.length === 0,
        isArchived: group.tickets.every((t) => t.isArchived),
      };
    });

    await recordDeliveries(req.user, newlyDelivered);

    res.json({ threads: sortThreads([...board.threads, ...threads]) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * Every message exchanged with one person in one channel, across all of the
 * tickets they share — the conversation as the inbox lists it.
 */
router.get('/conversation/messages', requireAuth, async (req, res) => {
  try {
    const conversation = await requireConversation(req, res);
    if (!conversation) return undefined;

    const { tickets, channel, primary, counterpart } = conversation;
    const ticketIds = tickets.map((t) => t._id);
    const isBoard = conversation.kind === 'BOARD';

    if (isBoard) await ensureBoardConversation(conversation.supervisor);

    // The permanent Board line is never cleared, so no cutoffs apply to it.
    const states = isBoard
      ? []
      : await ChatThreadState.find({
          userId: req.user._id,
          requestId: { $in: ticketIds },
          channel,
        }).lean();
    const clearedByTicket = new Map(
      states.filter((s) => s.clearedAt).map((s) => [String(s.requestId), new Date(s.clearedAt)])
    );

    const filter = conversationMessageFilter(conversation);
    const all = await TicketMessage.find(filter)
      .sort({ createdAt: 1 })
      .limit(1000)
      .populate('readBy', 'name role')
      .populate('deliveredTo', 'role');

    // Clearing is per ticket and personal, so each ticket's cutoff is applied
    // to its own messages before they are merged into one timeline.
    const messages = all.filter((m) => {
      const cutoff = clearedByTicket.get(String(m.requestId));
      return !cutoff || new Date(m.createdAt) > cutoff;
    });

    const seen = await TicketMessage.updateMany(
      { ...filter, readBy: { $ne: req.user._id } },
      { $addToSet: { readBy: req.user._id, deliveredTo: req.user._id } }
    );
    if (seen.modifiedCount > 0) {
      for (const id of ticketIds) {
        broadcastReceiptUpdate({ requestId: id, channel, kind: 'READ' });
      }
      if (isBoard) {
        broadcastReceiptUpdate({ requestId: conversation.supervisor._id, channel, kind: 'READ' });
      }
    }

    const openTickets = conversation.openTickets;

    return res.json({
      channel,
      peer: conversation.peer,
      counterpart: describeCounterpart(counterpart),
      permanent: Boolean(conversation.permanent),
      // The Board line is always open; a ticket chat closes when the job ends.
      canPost: isBoard || openTickets.length > 0,
      isClosed: !isBoard && openTickets.length === 0,
      postsTo: primary
        ? { requestId: primary._id, ticketCode: primary.ticketCode, nodeId: primary.nodeId }
        : null,
      tickets: tickets.map((t) => ({
        requestId: t._id,
        ticketCode: t.ticketCode,
        nodeId: t.nodeId,
        locomotiveName: t.locomotiveName,
        subsystem: t.subsystem,
        severity: t.severity,
        status: t.status,
        isClosed: isChannelClosed(t, channel),
      })),
      messages: messages.map((m) => serializeMessage(m, req.user._id)),
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

/**
 * Post into a conversation. A ticket chat files the message against the ticket
 * still in play; the standing Board line needs no ticket at all.
 */
router.post('/conversation/messages', requireAuth, async (req, res) => {
  try {
    const conversation = await requireConversation(req, res);
    if (!conversation) return undefined;

    const isBoard = conversation.kind === 'BOARD';
    if (!isBoard) {
      if (!conversation.openTickets.length) {
        return res.status(409).json({
          error:
            'This conversation is closed — every job you share has been handed back and accepted. The thread is kept as a record.',
        });
      }
      if (!canPostChannel(req.user, conversation.primary, conversation.channel)) {
        return res.status(403).json({
          error:
            'Your role cannot post in this channel. Messages may only be exchanged with the hierarchy level directly above or below you.',
        });
      }
    }

    const message = await createChatMessage({
      user: req.user,
      channel: conversation.channel,
      requestId: isBoard ? null : conversation.primary._id,
      supervisorId: isBoard ? conversation.supervisor._id : null,
      body: req.body?.body,
      attachments: req.body?.attachments,
    });

    return res.status(201).json({ message: serializeMessage(message, req.user._id) });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message });
  }
});

/**
 * Archive or restore a whole conversation (every ticket in it), for this user.
 */
router.post('/conversation/archive', requireAuth, async (req, res) => {
  try {
    const conversation = await requireConversation(req, res);
    if (!conversation) return undefined;

    if (conversation.permanent) {
      return res.status(400).json({
        error: 'The Railway Board line is a permanent conversation and cannot be archived.',
      });
    }

    const archived = req.body?.archived !== false;
    await Promise.all(
      conversation.tickets.map((t) =>
        ChatThreadState.findOneAndUpdate(
          { userId: req.user._id, requestId: t._id, channel: conversation.channel },
          { $set: { archived } },
          { upsert: true, new: true }
        )
      )
    );
    return res.json({ channel: conversation.channel, peer: conversation.peer, archived });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

/**
 * Clear a whole conversation from this user's inbox. Personal only: the other
 * side keeps the full record, and it returns if they send something new.
 */
router.delete('/conversation', requireAuth, async (req, res) => {
  try {
    const conversation = await requireConversation(req, res);
    if (!conversation) return undefined;

    if (conversation.permanent) {
      return res.status(400).json({
        error:
          'The Railway Board line is a permanent conversation — it opens with the supervisor account and is never cleared.',
      });
    }

    const clearedAt = new Date();
    await Promise.all(
      conversation.tickets.map((t) =>
        ChatThreadState.findOneAndUpdate(
          { userId: req.user._id, requestId: t._id, channel: conversation.channel },
          { $set: { clearedAt, archived: false } },
          { upsert: true, new: true }
        )
      )
    );
    return res.json({
      channel: conversation.channel,
      peer: conversation.peer,
      cleared: true,
      note: 'Cleared from your inbox. Other participants keep the full record.',
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

/**
 * Messages in one channel of one ticket.
 */
router.get('/:requestId/messages', requireAuth, async (req, res) => {
  try {
    const ticket = await loadTicket(req, res);
    if (!ticket) return undefined;

    const { channel } = req.query;
    if (!channel || !Object.values(CHAT_CHANNELS).includes(channel)) {
      return res.status(400).json({ error: 'A valid channel is required.' });
    }
    if (!canReadChannel(req.user, ticket, channel)) {
      return res
        .status(403)
        .json({ error: 'Your role cannot view this conversation channel.' });
    }

    const [state, boardUser] = await Promise.all([
      ChatThreadState.findOne({
        userId: req.user._id,
        requestId: ticket._id,
        channel,
      }).lean(),
      channel === CHAT_CHANNELS.BOARD_SUPERVISOR ? loadBoardUser() : Promise.resolve(null),
    ]);

    const messageFilter = { requestId: ticket._id, channel };
    if (state?.clearedAt) {
      messageFilter.createdAt = { $gt: state.clearedAt };
    }

    const messages = await TicketMessage.find(messageFilter)
      .sort({ createdAt: 1 })
      .limit(500)
      .populate('readBy', 'name role')
      .populate('deliveredTo', 'role');

    // Opening the channel is the read receipt. Seeing a message also implies
    // it reached this client, so the delivery list is topped up in the same
    // breath — a message can never be read without having been delivered.
    const seen = await TicketMessage.updateMany(
      { requestId: ticket._id, channel, readBy: { $ne: req.user._id } },
      { $addToSet: { readBy: req.user._id, deliveredTo: req.user._id } }
    );
    if (seen.modifiedCount > 0) {
      broadcastReceiptUpdate({ requestId: ticket._id, channel, kind: 'READ' });
    }

    const { person } = counterpartOf(req.user, ticket, channel, boardUser);

    return res.json({
      channel,
      canPost: canPostChannel(req.user, ticket, channel),
      isClosed: isChannelClosed(ticket, channel),
      isTicketClosed: isTicketClosed(ticket),
      isArchived: Boolean(state?.archived),
      ticketStatus: ticket.status,
      counterpart: describeCounterpart(person),
      readableChannels: readableChannels(req.user, ticket),
      postableChannels: postableChannels(req.user, ticket),
      channelViews: describeChannels(req.user, ticket),
      messages: messages.map((m) => serializeMessage(m, req.user._id)),
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

/**
 * Post a message, optionally with PDF / image attachments (base64 in JSON).
 */
router.post('/:requestId/messages', requireAuth, async (req, res) => {
  try {
    const ticket = await loadTicket(req, res);
    if (!ticket) return undefined;

    const { channel, body, attachments } = req.body;

    if (!channel || !Object.values(CHAT_CHANNELS).includes(channel)) {
      return res.status(400).json({ error: 'A valid channel is required.' });
    }
    if (isChannelClosed(ticket, channel)) {
      return res.status(409).json({
        error:
          'This conversation is closed — the job has been handed back and accepted. The thread is kept as a record.',
      });
    }
    if (!canPostChannel(req.user, ticket, channel)) {
      return res.status(403).json({
        error:
          'Your role cannot post in this channel. Messages may only be exchanged with the hierarchy level directly above or below you.',
      });
    }

    const message = await createChatMessage({
      user: req.user,
      channel,
      requestId: ticket._id,
      body,
      attachments,
    });

    return res.status(201).json({ message: serializeMessage(message, req.user._id) });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message });
  }
});

/**
 * Archive or restore one conversation, for this user only.
 */
router.post('/:requestId/archive', requireAuth, async (req, res) => {
  try {
    const ticket = await loadTicket(req, res);
    if (!ticket) return undefined;

    const channel = req.body?.channel;
    if (!canReadChannel(req.user, ticket, channel)) {
      return res.status(400).json({ error: 'A valid conversation channel is required.' });
    }

    const archived = req.body?.archived !== false;
    await ChatThreadState.findOneAndUpdate(
      { userId: req.user._id, requestId: ticket._id, channel },
      { $set: { archived } },
      { upsert: true, new: true }
    );
    return res.json({ requestId: ticket._id, channel, archived });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

/**
 * Clear a conversation from this user's inbox.
 *
 * Personal only: the shared audit trail is untouched, other participants keep
 * the full thread, and it returns here if someone sends a new message.
 */
router.delete('/:requestId', requireAuth, async (req, res) => {
  try {
    const ticket = await loadTicket(req, res);
    if (!ticket) return undefined;

    const channel = req.query.channel;
    if (!canReadChannel(req.user, ticket, channel)) {
      return res.status(400).json({ error: 'A valid conversation channel is required.' });
    }

    await ChatThreadState.findOneAndUpdate(
      { userId: req.user._id, requestId: ticket._id, channel },
      { $set: { clearedAt: new Date(), archived: false } },
      { upsert: true, new: true }
    );
    return res.json({
      requestId: ticket._id,
      channel,
      cleared: true,
      note: 'Cleared from your inbox. Other participants keep the full record.',
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

/**
 * Download / inline-view one attachment.
 */
router.get('/attachments/:attachmentId', requireAuth, async (req, res) => {
  try {
    const attachment = await ChatAttachment.findById(req.params.attachmentId);
    if (!attachment) {
      return res.status(404).json({ error: 'Attachment not found.' });
    }

    if (attachment.requestId) {
      const ticket = await MaintenanceRequest.findById(attachment.requestId);
      if (!ticket || !canReadChannel(req.user, ticket, attachment.channel)) {
        return res.status(403).json({ error: 'You do not have access to this attachment.' });
      }
    } else {
      // Sent on the standing Board line: only its two sides may read it.
      const ownBoardLine =
        attachment.channel === CHAT_CHANNELS.BOARD_SUPERVISOR &&
        (req.user.role === ROLES.RAILWAY_BOARD ||
          (req.user.role === ROLES.MAINTENANCE_SUPERVISOR &&
            idOf(attachment.supervisorId) === String(req.user._id)));
      if (!ownBoardLine) {
        return res.status(403).json({ error: 'You do not have access to this attachment.' });
      }
    }

    let bytes = attachment.data;
    if (attachment.storage === 'CLOUDINARY') {
      try {
        bytes = await fetchChatAttachmentBuffer({
          publicId: attachment.publicId,
          resourceType: attachment.resourceType,
          format: attachment.format,
        });
      } catch (fetchErr) {
        return res.status(502).json({ error: `Stored file unavailable: ${fetchErr.message}` });
      }
    }

    if (!bytes) {
      return res.status(404).json({ error: 'Attachment content is missing.' });
    }

    res.setHeader('Content-Type', attachment.mimeType);
    res.setHeader('Content-Length', bytes.length);
    // Quote-escape the filename so a comma or quote cannot break the header
    const safeName = attachment.filename.replace(/["\\]/g, '_');
    const disposition = req.query.download === '1' ? 'attachment' : 'inline';
    res.setHeader('Content-Disposition', `${disposition}; filename="${safeName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.send(bytes);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

export default router;
