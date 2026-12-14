import mongoose from 'mongoose';
import { CHAT_CHANNELS } from '../config/constants.js';

const messageAttachmentSchema = new mongoose.Schema(
  {
    attachmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ChatAttachment',
      required: true,
    },
    filename: { type: String, required: true },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true },
  },
  { _id: false }
);

const ticketMessageSchema = new mongoose.Schema(
  {
    /**
     * The ticket this message belongs to, or null.
     *
     * Null is the standing Railway Board ↔ State Supervisor conversation: that
     * one opens with the supervisor's account and never belongs to a ticket,
     * so it is addressed by `supervisorId` instead.
     */
    requestId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'MaintenanceRequest',
      default: null,
      index: true,
    },
    /** Whose standing Board conversation this is; set only when requestId is null. */
    supervisorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    channel: {
      type: String,
      enum: Object.values(CHAT_CHANNELS),
      required: true,
      index: true,
    },
    senderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null, // null for SYSTEM messages
    },
    // Denormalised so the thread still reads correctly if a user is removed
    senderName: { type: String, default: 'LocoPulse System' },
    senderRole: { type: String, default: 'SYSTEM' },
    isSystem: { type: Boolean, default: false },
    body: { type: String, default: '' },
    attachments: {
      type: [messageAttachmentSchema],
      default: [],
    },
    // Receipt tracking, WhatsApp style:
    //   deliveredTo — recipients whose client has actually pulled this message
    //                 down through the authorised endpoint (two grey ticks)
    //   readBy      — recipients who opened the channel and saw it (two green
    //                 ticks). A reader is always also a recipient.
    deliveredTo: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
      default: [],
    },
    readBy: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
      default: [],
    },
  },
  { timestamps: true }
);

ticketMessageSchema.index({ requestId: 1, channel: 1, createdAt: 1 });
ticketMessageSchema.index({ supervisorId: 1, channel: 1, createdAt: 1 });

export const TicketMessage = mongoose.model('TicketMessage', ticketMessageSchema);
