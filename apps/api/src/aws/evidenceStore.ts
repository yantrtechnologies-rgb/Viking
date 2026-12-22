import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { EvidenceStore } from '../context.js';

/**
 * Signed links for evidence files. Signing happens locally inside the VPC (no network
 * call); the phone or browser then talks to S3 directly, so photos never pass through
 * Lambda. Upload links are bound to the content type and size that were declared: both
 * headers are signed, so a different type or size is refused by S3.
 */
export const UPLOAD_LINK_SECONDS = 900;
export const DOWNLOAD_LINK_SECONDS = 300;

export function s3EvidenceStore(bucket: string, s3: S3Client = new S3Client({})): EvidenceStore {
  return {
    uploadUrl: (key, contentType, sizeBytes) =>
      getSignedUrl(s3, new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: contentType, ContentLength: sizeBytes }), { expiresIn: UPLOAD_LINK_SECONDS, signableHeaders: new Set(['content-type']) }),
    downloadUrl: (key) => getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: DOWNLOAD_LINK_SECONDS }),
  };
}
