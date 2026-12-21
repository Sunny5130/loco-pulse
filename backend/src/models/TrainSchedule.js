import mongoose from 'mongoose';

const trainScheduleSchema = new mongoose.Schema(
  {
    trainNumber: {
      type: String,
      required: true,
      trim: true,
    },
    trainName: {
      type: String,
      required: true,
      trim: true,
    },
    nodeId: {
      type: String,
      required: true,
    },
    locomotiveName: {
      type: String,
      required: true,
    },
    originStation: {
      type: String,
      required: true,
    },
    destinationStation: {
      type: String,
      required: true,
    },
    /** Junction(s) the working is routed through, e.g. "Narnaul". */
    viaStations: {
      type: String,
      trim: true,
      default: '',
    },
    departureTime: {
      type: Date,
      required: true,
    },
    priority: {
      type: String,
      enum: ['EXPRESS', 'SUPERFAST', 'FREIGHT', 'SPECIAL'],
      default: 'EXPRESS',
    },
    status: {
      type: String,
      enum: ['SCHEDULED', 'IN_TRANSIT', 'COMPLETED'],
      default: 'SCHEDULED',
    },
    linkedRequestId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'MaintenanceRequest',
      default: null,
    },
    irctcTeam: {
      type: String,
      trim: true,
      default: 'IRCTC Central Scheduling Team',
    },
    scheduledBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    remarks: {
      type: String,
      default: '',
    },
  },
  { timestamps: true }
);

export const TrainSchedule = mongoose.model('TrainSchedule', trainScheduleSchema);
