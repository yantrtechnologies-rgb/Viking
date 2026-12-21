import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { EvidenceStore } from '../context.js';

/**
 * Signed links for evidence files. Signing happens locally inside the VPC (no network
 * call); the phone or browser then talks to S3 directly, so photos never pass through
 * Lambda. Upload links are bound to the content type and size that were declared.
 */
export function s3EvidenceStore(bucket: string): EvidenceStore {
  const s3 = new S3Client({});
  return {
    uploadUrl: (key, contentType, sizeBytes) =>
      getSignedUrl(s3, new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: contentType, ContentLength: sizeBytes }), { expiresIn: 900 }),
    downloadUrl: (key) => getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 300 }),
  };
}
