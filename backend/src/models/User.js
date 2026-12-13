import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { ROLES, ENGINEER_SPECIALTIES } from '../config/constants.js';

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    passwordHash: {
      type: String,
      required: true,
    },
    role: {
      type: String,
      enum: Object.values(ROLES),
      required: true,
    },
    // State/Zone assignment (required for Supervisor, AMS, Engineer)
    state: {
      type: String,
      trim: true,
      default: null,
    },
    zoneCode: {
      type: String,
      trim: true,
      default: null,
    },
    // Workshop Depot assignment (required for AMS and Engineer)
    depot: {
      type: String,
      trim: true,
      default: null,
    },
    // Specialty (required for Maintenance Engineer)
    specialty: {
      type: String,
      enum: [...Object.values(ENGINEER_SPECIALTIES), null],
      default: null,
    },
    // Optional reference to reporting Assistant Maintenance Supervisor
    assistantSupervisorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    employeeId: {
      type: String,
      trim: true,
      default: '',
    },
    // Profile photo, stored in Cloudinary as an authenticated asset
    avatar: {
      publicId: { type: String, default: '' },
      resourceType: { type: String, default: '' },
      format: { type: String, default: '' },
      mimeType: { type: String, default: '' },
      updatedAt: { type: Date, default: null },
    },
  },
  { timestamps: true }
);

// Enforce strictly 1 Railway Board Management user in the DB
userSchema.index(
  { role: 1 },
  {
    unique: true,
    partialFilterExpression: { role: ROLES.RAILWAY_BOARD },
  }
);

// Enforce strictly 1 Maintenance Supervisor per State
userSchema.index(
  { role: 1, state: 1 },
  {
    unique: true,
    partialFilterExpression: { role: ROLES.MAINTENANCE_SUPERVISOR },
  }
);

userSchema.methods.comparePassword = function (plainPassword) {
  return bcrypt.compare(plainPassword, this.passwordHash);
};

userSchema.methods.toSafeJSON = function () {
  return {
    id: this._id.toString(),
    name: this.name,
    email: this.email,
    role: this.role,
    state: this.state,
    zoneCode: this.zoneCode,
    depot: this.depot,
    specialty: this.specialty,
    assistantSupervisorId: this.assistantSupervisorId,
    employeeId: this.employeeId,
    // A cache-busting stamp so the browser refetches after a new upload
    hasAvatar: Boolean(this.avatar?.publicId),
    avatarVersion: this.avatar?.updatedAt ? new Date(this.avatar.updatedAt).getTime() : 0,
    createdAt: this.createdAt,
  };
};

export const User = mongoose.model('User', userSchema);
