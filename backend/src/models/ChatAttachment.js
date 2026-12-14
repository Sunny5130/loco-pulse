import mongoose from 'mongoose';

/**
 * Binary payload for a chat attachment (PDF or image).
 * Kept in its own collection so listing messages never drags file bytes along.
 */
const chatAttachmentSchema = new mongoose.Schema(
  {
    // Null on the standing Railway Board ↔ Supervisor line, which belongs to a
    // supervisor rather than to a ticket.
    requestId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'MaintenanceRequest',
      default: null,
      index: true,
    },
    supervisorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    channel: {
      type: String,
      required: true,
    },
    filename: {
      type: String,
      required: true,
    },
    mimeType: {
      type: String,
      required: true,
    },
    size: {
      type: Number,
      required: true,
    },
    // Cloudinary is the primary store.
    storage: {
      type: String,
      enum: ['CLOUDINARY', 'MONGO'],
      default: 'CLOUDINARY',
    },
    publicId: { type: String, default: '' },
    resourceType: { type: String, default: '' },
    format: { type: String, default: '' },
    // Legacy / fallback inline bytes, used when Cloudinary is not configured.
    data: {
      type: Buffer,
      default: null,
    },
    uploadedById: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
  },
  { timestamps: true }
);

export const ChatAttachment = mongoose.model('ChatAttachment', chatAttachmentSchema);
