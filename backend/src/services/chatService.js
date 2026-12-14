import {
  CHAT_CHANNELS,
  CHAT_CHANNEL_LIFECYCLE,
  CHAT_CHANNEL_MEMBERS,
  CHAT_CHANNEL_VIEW,
  CHAT_CLOSED_TICKET_STATUSES,
  ROLE_LABELS,
  ROLES,
  SPECIALTY_LABELS,
  WORKFLOW_SEQUENCE,
} from '../config/constants.js';
import { TicketMessage } from '../models/TicketMessage.js';
import { wsHub } from './wsService.js';

const ALL_CHANNELS = Object.values(CHAT_CHANNELS);

/** Position in the workflow; -1 for anything unrecognised. */
function statusIndex(status) {
  return WORKFLOW_SEQUENCE.indexOf(status);
}

/**
 * The two people a channel belongs to on this ticket.
 *
 * `upper` is the side that hands the work down, `lower` the side doing it.
 * The Railway Board has no per-ticket id — there is exactly one Board user —
 * so it is left null and matched by role instead.
 */
export function channelParticipants(ticket, channel) {
  if (channel === CHAT_CHANNELS.BOARD_SUPERVISOR) {
    return { upper: null, lower: ticket?.supervisorId || null };
  }
  if (channel === CHAT_CHANNELS.SUPERVISOR_AMS) {
    return { upper: ticket?.supervisorId || null, lower: ticket?.assistantSupervisorId || null };
  }
  if (channel === CHAT_CHANNELS.AMS_ENGINEER) {
    return { upper: ticket?.assistantSupervisorId || null, lower: ticket?.engineerId || null };
  }
  return { upper: null, lower: null };
}

/**
 * Has this conversation been opened by an assignment, and has it since been
 * closed by the finished work coming back up?
 *
 * A thread exists only once the work was actually handed over: an engineer who
 * merely shares the fault's specialty has nothing to talk about until the
 * Depot AMS assigns the ticket to them.
 */
export function channelLifecycle(ticket, channel) {
  const rule = CHAT_CHANNEL_LIFECYCLE[channel];
  if (!rule || !ticket) return { started: false, closed: false };

  const at = statusIndex(ticket.status);
  const assigned = Boolean(ticket[rule.participant]);

  return {
    // The assignment stands even when a rejection sends the status backwards,
    // so a reworked ticket reopens the same thread instead of losing it.
    started: assigned || at >= statusIndex(rule.opensAt),
    closed: at >= statusIndex(rule.closesAt),
  };
}

export function isChannelStarted(ticket, channel) {
  return channelLifecycle(ticket, channel).started;
}

/** A finished conversation stays readable as the record of the repair. */
export function isChannelClosed(ticket, channel) {
  return channelLifecycle(ticket, channel).closed;
}

/**
 * Is this user one of the two people the channel belongs to?
 *
 * Role alone is not enough: the ticket must actually have been assigned to
 * them, which is what gives them the conversation in the first place.
 */
export function isChannelParticipant(user, ticket, channel) {
  if (!user || !ticket) return false;
  if (!(CHAT_CHANNEL_MEMBERS[channel] || []).includes(user.role)) return false;

  // Exactly one Board user exists, so it is always the upper party here
  if (user.role === ROLES.RAILWAY_BOARD) return channel === CHAT_CHANNELS.BOARD_SUPERVISOR;

  const me = String(user._id);
  const { upper, lower } = channelParticipants(ticket, channel);
  return idOf(upper) === me || idOf(lower) === me;
}

/**
 * Channels this user may POST into — the hierarchy level directly above or
 * below them, on a ticket that is genuinely with them and still open.
 */
export function postableChannels(user, ticket) {
  if (!user || !ticket) return [];
  return ALL_CHANNELS.filter((channel) => {
    const { started, closed } = channelLifecycle(ticket, channel);
    return started && !closed && isChannelParticipant(user, ticket, channel);
  });
}

/**
 * Channels this user may READ — only the conversations they are actually in,
 * open or closed.
 *
 * Nobody follows a thread they cannot answer: a user sees the level directly
 * above and below them and nothing else, so read-only oversight threads are
 * not listed at all.
 */
export function readableChannels(user, ticket) {
  if (!user || !ticket) return [];
  return ALL_CHANNELS.filter(
    (channel) => isChannelStarted(ticket, channel) && isChannelParticipant(user, ticket, channel)
  );
}

export function canReadChannel(user, ticket, channel) {
  return readableChannels(user, ticket).includes(channel);
}

/** Any conversation at all on this ticket for this user? */
export function hasTicketJurisdiction(user, ticket) {
  return readableChannels(user, ticket).length > 0;
}

/** A signed-off ticket keeps all of its threads as a read-only record. */
export function isTicketClosed(ticket) {
  return CHAT_CLOSED_TICKET_STATUSES.includes(ticket?.status);
}

export function canPostChannel(user, ticket, channel) {
  return postableChannels(user, ticket).includes(channel);
}

/**
 * The person on the other end of this conversation, as the viewer sees it.
 *
 * The Railway Board has no per-ticket id, so it is matched by role and always
 * talks to the supervisor the ticket is with.
 */
export function counterpartOf(user, ticket, channel, boardUser = null) {
  const me = String(user._id);
  const { upper, lower } = channelParticipants(ticket, channel);
  const boardSide = channel === CHAT_CHANNELS.BOARD_SUPERVISOR ? boardUser : null;

  if (user.role === ROLES.RAILWAY_BOARD) return { person: lower };
  if (idOf(lower) === me) return { person: upper || boardSide };
  return { person: lower };
}

/** Counterpart trimmed down to what the inbox needs to draw a contact row. */
export function describeCounterpart(person) {
  if (!person) return null;
  return {
    userId: person._id || null,
    name: person.name || 'LocoPulse',
    role: person.role || '',
    roleLabel: ROLE_LABELS[person.role] || '',
    specialtyLabel: SPECIALTY_LABELS[person.specialty] || '',
    depot: person.depot || '',
    hasAvatar: Boolean(person.avatar?.publicId),
    avatarVersion: person.avatar?.updatedAt ? new Date(person.avatar.updatedAt).getTime() : 0,
  };
}

/**
 * Describes each readable channel from this user's own perspective, so the UI
 * can say "Depot AMS" rather than "State Supervisor ↔ Depot AMS".
 */
export function describeChannels(user, ticket) {
  const view = CHAT_CHANNEL_VIEW[user.role] || {};
  const postable = postableChannels(user, ticket);
  return readableChannels(user, ticket).map((channel) => {
    const meta = view[channel] || {};
    return {
      channel,
      label: meta.label || channel,
      direction: meta.direction || '',
      counterpart: meta.counterpart || '',
      canPost: postable.includes(channel),
      isClosed: isChannelClosed(ticket, channel),
    };
  });
}

/**
 * Broadcast only a lightweight pointer — never the message body or attachments.
 * The WebSocket hub fans out to every connected client, so recipients must
 * re-fetch through the authorised REST endpoint to actually read content.
 */
export function broadcastMessagePointer(message) {
  wsHub.broadcast('TICKET_MESSAGE_CREATED', {
    requestId: String(message.requestId),
    channel: message.channel,
    messageId: String(message._id),
    createdAt: message.createdAt,
  });
}

/** Works whether a ref is a raw id or has been populated. */
export function idOf(value) {
  return String(value?._id || value || '');
}

/**
 * Receipts that belong to the person you are actually talking to: only the two
 * hierarchy levels that may post in the channel count. Needs `role` populated
 * on the receipt lists; both read paths do that.
 */
export function counterpartReceipts(list, channel, userId) {
  const me = String(userId);
  const members = CHAT_CHANNEL_MEMBERS[channel] || [];
  return (list || []).filter((entry) => idOf(entry) !== me && members.includes(entry?.role));
}

/**
 * Delivery state of one message, from the sender's point of view.
 *
 * Only the sender sees ticks, so this is null on anyone else's message:
 *   SENT      — stored on the server, nobody has pulled it yet  (one tick)
 *   DELIVERED — at least one recipient's client has fetched it  (two grey)
 *   READ      — at least one recipient opened the channel on it (two green)
 *
 * The sender's own id is ignored in both lists: posting marks yourself as
 * reader so the message never counts as unread for you.
 */
export function receiptStatus(msg, userId) {
  if (!msg || msg.isSystem) return null;
  if (idOf(msg.senderId) !== String(userId)) return null;

  if (counterpartReceipts(msg.readBy, msg.channel, userId).length > 0) return 'READ';
  if (counterpartReceipts(msg.deliveredTo, msg.channel, userId).length > 0) return 'DELIVERED';
  return 'SENT';
}

/** Names behind the green ticks, for the sender's tooltip. */
export function seenByNames(msg, userId) {
  if (idOf(msg.senderId) !== String(userId)) return [];
  return counterpartReceipts(msg.readBy, msg.channel, userId)
    .filter((entry) => entry?.name)
    .map((entry) => ({ _id: entry._id, name: entry.name, role: entry.role }));
}

/**
 * Tells senders that their ticks have moved on — again only a pointer, never
 * any message content. Clients re-fetch through the authorised endpoint.
 *
 * Only call this when a receipt write actually changed something, otherwise
 * clients would answer each broadcast with another broadcast forever.
 */
export function broadcastReceiptUpdate({ requestId, channel = null, kind }) {
  wsHub.broadcast('TICKET_MESSAGE_RECEIPT', {
    requestId: String(requestId),
    channel,
    kind, // 'DELIVERED' | 'READ'
  });
}

/**
 * The standing Railway Board ↔ State Supervisor conversation.
 *
 * Every supervisor has exactly one, it opens with their account rather than
 * with a ticket, it is never closed and never cleared. Tickets handed down to
 * them add their notes to this same conversation instead of starting another.
 */
export async function ensureBoardConversation(supervisor) {
  if (!supervisor || supervisor.role !== ROLES.MAINTENANCE_SUPERVISOR) return null;

  const existing = await TicketMessage.findOne({
    channel: CHAT_CHANNELS.BOARD_SUPERVISOR,
    supervisorId: supervisor._id,
  })
    .select('_id')
    .lean();
  if (existing) return null;

  const where = supervisor.state
    ? ` for ${supervisor.state}${supervisor.zoneCode ? ` (${supervisor.zoneCode})` : ''}`
    : '';
  const message = await TicketMessage.create({
    requestId: null,
    supervisorId: supervisor._id,
    channel: CHAT_CHANNELS.BOARD_SUPERVISOR,
    senderId: null,
    senderName: 'LocoPulse System',
    senderRole: 'SYSTEM',
    isSystem: true,
    body:
      `Direct line opened between Railway Board Management and ${supervisor.name}` +
      `${where}. This conversation stays open permanently — every zone matter can be raised here.`,
  });
  broadcastMessagePointer(message);
  return message;
}

/**
 * Posts an automatic hand-off message so a conversation exists the moment a
 * ticket is passed to the next level.
 */
export async function postSystemMessage(requestId, channel, body) {
  try {
    const message = await TicketMessage.create({
      requestId,
      channel,
      senderId: null,
      senderName: 'LocoPulse System',
      senderRole: 'SYSTEM',
      isSystem: true,
      body,
    });
    broadcastMessagePointer(message);
    return message;
  } catch {
    // A failed system note must never block the workflow action itself
    return null;
  }
}
