import { v2 as cloudinary } from 'cloudinary';

let configured = false;

export function isCloudinaryEnabled() {
  return Boolean(
    process.env.CLOUDINARY_CLOUD_NAME &&
      process.env.CLOUDINARY_API_KEY &&
      process.env.CLOUDINARY_API_SECRET
  );
}

function ensureConfigured() {
  if (configured) return;
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });
  configured = true;
}

/**
 * Uploads a chat attachment buffer to Cloudinary.
 *
 * Files are stored as `type: 'authenticated'`, so the plain delivery URL will
 * NOT serve them — every read must go through a short-lived signed URL minted
 * by signedUrlFor(). That keeps maintenance evidence behind LocoPulse's own
 * role checks rather than making it public to anyone with the link.
 */
export async function uploadChatAttachment({ buffer, filename, mimeType, requestId }) {
  ensureConfigured();

  // PDFs and other non-images must go up as `raw`; images keep image features.
  const resourceType = mimeType.startsWith('image/') ? 'image' : 'raw';

  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: `locopulse/chat/${requestId}`,
        resource_type: resourceType,
        type: 'authenticated',
        use_filename: true,
        unique_filename: true,
        filename_override: filename,
      },
      (err, result) => {
        if (err) return reject(new Error(err.message || 'Cloudinary upload failed.'));
        if (!result) return reject(new Error('Cloudinary returned no result.'));
        return resolve({
          publicId: result.public_id,
          resourceType: result.resource_type,
          format: result.format || '',
          bytes: result.bytes,
          version: result.version,
        });
      }
    );
    stream.end(buffer);
  });
}

/**
 * Mints a signed, expiring URL for one stored attachment.
 *
 * Uses private_download_url rather than a signed delivery URL: plain
 * `sign_url` delivery works for images but returns 401 for `raw` resources
 * (PDFs), which is verified behaviour on this account. private_download_url
 * is the one form that authenticates both.
 */
export function signedUrlFor({ publicId, resourceType, format = '' }, ttlSeconds = 300) {
  ensureConfigured();
  return cloudinary.utils.private_download_url(publicId, format || '', {
    resource_type: resourceType || 'image',
    type: 'authenticated',
    expires_at: Math.floor(Date.now() / 1000) + ttlSeconds,
  });
}

/**
 * Pulls the stored bytes back so the API can stream them to a caller that has
 * already passed LocoPulse's own role and channel checks. The Cloudinary URL
 * itself is never handed to the browser.
 */
export async function fetchChatAttachmentBuffer({ publicId, resourceType, format }) {
  const url = signedUrlFor({ publicId, resourceType, format }, 120);
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Cloudinary returned ${res.status} for the stored attachment.`);
  }
  return Buffer.from(await res.arrayBuffer());
}

/**
 * Uploads a profile photo. Square-cropped on the face at upload time so every
 * avatar renders consistently and we never ship a 4 MB original to the header.
 */
export async function uploadAvatar({ buffer, filename, userId }) {
  ensureConfigured();

  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: 'locopulse/avatars',
        public_id: String(userId),
        overwrite: true,
        invalidate: true,
        resource_type: 'image',
        type: 'authenticated',
        use_filename: false,
        filename_override: filename,
        transformation: [
          { width: 512, height: 512, crop: 'fill', gravity: 'face' },
          { quality: 'auto', fetch_format: 'auto' },
        ],
      },
      (err, result) => {
        if (err) return reject(new Error(err.message || 'Cloudinary upload failed.'));
        if (!result) return reject(new Error('Cloudinary returned no result.'));
        return resolve({
          publicId: result.public_id,
          resourceType: result.resource_type,
          format: result.format || '',
          bytes: result.bytes,
        });
      }
    );
    stream.end(buffer);
  });
}

export async function destroyChatAttachment(publicId, resourceType = 'image') {
  if (!publicId) return;
  ensureConfigured();
  try {
    await cloudinary.uploader.destroy(publicId, {
      resource_type: resourceType,
      type: 'authenticated',
    });
  } catch {
    // Best-effort cleanup only
  }
}
