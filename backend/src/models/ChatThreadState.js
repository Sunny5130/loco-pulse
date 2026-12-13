import mongoose from 'mongoose';
import { CHAT_CHANNELS } from '../config/constants.js';

/**
 * Per-user inbox state for one ticket conversation.
 *
 * Archiving and deleting are deliberately *personal*: a maintenance thread is
 * a shared audit record, so one participant tidying their inbox must never
 * remove evidence from anyone else's view. Deleting hides the thread for this
 * user only, and it reappears if the other side sends something new.
 */
const chatThreadStateSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    requestId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'MaintenanceRequest',
      required: true,
      index: true,
    },
    // One ticket can hold two conversations for the same person (an AMS talks
    // both up to the Supervisor and down to the Engineer), so inbox state is
    // kept per conversation, not per ticket.
    channel: {
      type: String,
      enum: Object.values(CHAT_CHANNELS),
      required: true,
    },
    archived: {
      type: Boolean,
      default: false,
    },
    // Messages created at or before this instant are hidden from this user.
    clearedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

chatThreadStateSchema.index({ userId: 1, requestId: 1, channel: 1 }, { unique: true });

export const ChatThreadState = mongoose.model('ChatThreadState', chatThreadStateSchema);

/**
 * Inbox state used to be one row per ticket and is now one per conversation.
 * The old unique index on (userId, requestId) would reject the second row, so
 * bring the collection's indexes in line with the schema. Safe to re-run, and
 * a failure here must never stop the API from booting.
 */
export async function ensureChatThreadStateIndexes() {
  try {
    await ChatThreadState.syncIndexes();
  } catch (err) {
    console.warn('[Chat] Could not sync inbox-state indexes:', err.message);
  }
}
