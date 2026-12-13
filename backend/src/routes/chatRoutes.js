import express from 'express';
import {
  CHAT_ALLOWED_MIME_TYPES,
  CHAT_CHANNELS,
  CHAT_CHANNEL_LABELS,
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
 * This user's conversations — one row per person they are working a ticket
 * with, not one per ticket, so the inbox reads like a contact list.
 *
 * A conversation only appears once the ticket was actually handed to one of
 * them, and it stays on as a read-only record after the job is signed off.
 */
router.get('/threads', requireAuth, async (req, res) => {
  try {
    const [tickets, boardUser] = await Promise.all([
      MaintenanceRequest.find().populate(PARTICIPANT_POPULATE).sort({ updatedAt: -1 }).lean(),
      loadBoardUser(),
    ]);

    const visible = tickets.filter((t) => hasTicketJurisdiction(req.user, t));
    if (visible.length === 0) return res.json({ threads: [] });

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
    const newlyDelivered = [];
    const me = String(req.user._id);
    const threadsRaw = [];

    for (const ticket of visible) {
      const postable = postableChannels(req.user, ticket);

      for (const view of describeChannels(req.user, ticket)) {
        const { channel } = view;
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

        const { person, oversight } = counterpartOf(req.user, ticket, channel, boardUser);

        threadsRaw.push({
          id,
          requestId: ticket._id,
          channel,
          // Who this conversation is with — the inbox shows the person, with
          // the locomotive kept as context underneath.
          counterpart: describeCounterpart(person),
          isOversight: oversight,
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
    const threads = threadsRaw.filter((t) => !(t.wasCleared && t.messageCount === 0));

    // Record the deliveries this fetch just made, then nudge the senders so
    // their single tick becomes two without waiting for a reload.
    if (newlyDelivered.length > 0) {
      const ack = await TicketMessage.updateMany(
        {
          _id: { $in: newlyDelivered.map((m) => m._id) },
          deliveredTo: { $ne: req.user._id },
        },
        { $addToSet: { deliveredTo: req.user._id } }
      );
      if (ack.modifiedCount > 0) {
        const touched = new Set(newlyDelivered.map((m) => String(m.requestId)));
        for (const requestId of touched) {
          broadcastReceiptUpdate({ requestId, kind: 'DELIVERED' });
        }
      }
    }

    // Busiest / most recently active conversations first
    threads.sort((a, b) => {
      if (b.unreadCount !== a.unreadCount) return b.unreadCount - a.unreadCount;
      const aT = a.lastMessage ? new Date(a.lastMessage.createdAt) : new Date(a.updatedAt);
      const bT = b.lastMessage ? new Date(b.lastMessage.createdAt) : new Date(b.updatedAt);
      return bT - aT;
    });

    res.json({ threads });
  } catch (err) {
    res.status(500).json({ error: err.message });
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

    const { person, oversight } = counterpartOf(req.user, ticket, channel, boardUser);

    return res.json({
      channel,
      canPost: canPostChannel(req.user, ticket, channel),
      isClosed: isChannelClosed(ticket, channel),
      isTicketClosed: isTicketClosed(ticket),
      isArchived: Boolean(state?.archived),
      ticketStatus: ticket.status,
      counterpart: describeCounterpart(person),
      isOversight: oversight,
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

    const text = typeof body === 'string' ? body.trim() : '';
    const files = Array.isArray(attachments) ? attachments : [];

    if (!text && files.length === 0) {
      return res.status(400).json({ error: 'Message cannot be empty.' });
    }
    if (text.length > 4000) {
      return res.status(400).json({ error: 'Message is too long (4000 characters max).' });
    }
    if (files.length > CHAT_MAX_FILES_PER_MESSAGE) {
      return res
        .status(400)
        .json({ error: `At most ${CHAT_MAX_FILES_PER_MESSAGE} files per message.` });
    }

    // Validate every file before writing anything
    const prepared = [];
    for (const file of files) {
      const { filename, mimeType, dataBase64 } = file || {};
      if (!filename || !mimeType || !dataBase64) {
        return res.status(400).json({ error: 'Each attachment needs a filename, type and data.' });
      }
      if (!CHAT_ALLOWED_MIME_TYPES.includes(mimeType)) {
        return res
          .status(400)
          .json({ error: `Unsupported file type: ${mimeType}. Only PDF and images are allowed.` });
      }

      let buffer;
      try {
        buffer = Buffer.from(String(dataBase64), 'base64');
      } catch {
        return res.status(400).json({ error: `Could not decode "${filename}".` });
      }
      if (buffer.length === 0) {
        return res.status(400).json({ error: `"${filename}" is empty.` });
      }
      if (buffer.length > CHAT_MAX_FILE_BYTES) {
        return res.status(400).json({
          error: `"${filename}" exceeds the ${Math.round(
            CHAT_MAX_FILE_BYTES / (1024 * 1024)
          )} MB limit.`,
        });
      }

      prepared.push({
        filename: String(filename).slice(0, 180),
        mimeType,
        size: buffer.length,
        data: buffer,
      });
    }

    const savedAttachments = [];
    for (const file of prepared) {
      let stored = {
        storage: 'MONGO',
        data: file.data,
      };

      if (isCloudinaryEnabled()) {
        try {
          const up = await uploadChatAttachment({
            buffer: file.data,
            filename: file.filename,
            mimeType: file.mimeType,
            requestId: String(ticket._id),
          });
          stored = {
            storage: 'CLOUDINARY',
            publicId: up.publicId,
            resourceType: up.resourceType,
            format: up.format,
            data: null,
          };
        } catch (uploadErr) {
          return res
            .status(502)
            .json({ error: `Could not store "${file.filename}": ${uploadErr.message}` });
        }
      }

      const doc = await ChatAttachment.create({
        requestId: ticket._id,
        channel,
        filename: file.filename,
        mimeType: file.mimeType,
        size: file.size,
        uploadedById: req.user._id,
        ...stored,
      });
      savedAttachments.push({
        attachmentId: doc._id,
        filename: doc.filename,
        mimeType: doc.mimeType,
        size: doc.size,
      });
    }

    const message = await TicketMessage.create({
      requestId: ticket._id,
      channel,
      senderId: req.user._id,
      senderName: req.user.name,
      senderRole: req.user.role,
      isSystem: false,
      body: text,
      attachments: savedAttachments,
      deliveredTo: [req.user._id],
      readBy: [req.user._id],
    });

    broadcastMessagePointer(message);

    return res.status(201).json({ message: serializeMessage(message, req.user._id) });
  } catch (err) {
    return res.status(500).json({ error: err.message });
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

    const ticket = await MaintenanceRequest.findById(attachment.requestId);
    if (!ticket || !canReadChannel(req.user, ticket, attachment.channel)) {
      return res.status(403).json({ error: 'You do not have access to this attachment.' });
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
