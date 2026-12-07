import { GetObjectCommand, PutBucketCorsCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const env = process.env;
const endpoint = env.S3_ENDPOINT || (env.R2_ACCOUNT_ID ? `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com` : "");
const bucket = env.S3_BUCKET || env.R2_BUCKET || "";
const accessKeyId = env.S3_ACCESS_KEY_ID || env.R2_ACCESS_KEY_ID || "";
const secretAccessKey = env.S3_SECRET_ACCESS_KEY || env.R2_SECRET_ACCESS_KEY || "";

export const storageReady = () => !!(endpoint && bucket && accessKeyId && secretAccessKey);

let client: S3Client | null = null;
let corsSet: Promise<void> | null = null;

const s3 = () => {
  if (!storageReady()) throw new Error("File storage is not set up");
  client ??= new S3Client({
    region: env.S3_REGION || "auto",
    endpoint,
    forcePathStyle: env.S3_FORCE_PATH_STYLE === "true",
    credentials: { accessKeyId, secretAccessKey },
  });
  return client;
};

function ensureCors() {
  const origins = [env.FRONTEND_URL, "http://localhost:3000"].filter(Boolean) as string[];
  corsSet ??= s3()
    .send(
      new PutBucketCorsCommand({
        Bucket: bucket,
        CORSConfiguration: { CORSRules: [{ AllowedOrigins: origins, AllowedMethods: ["PUT", "GET"], AllowedHeaders: ["Content-Type"], MaxAgeSeconds: 3600 }] },
      }),
    )
    .then(() => undefined)
    .catch((err) => {
      console.error("Could not set bucket CORS (set it by hand if uploads fail)", err?.name ?? err);
    });
  return corsSet;
}

export async function uploadUrl(key: string, type: string, size: number) {
  await ensureCors();
  return getSignedUrl(s3(), new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: type, ContentLength: size }), { expiresIn: 600 });
}

export const viewUrl = (key: string, name: string, inline: boolean) =>
  getSignedUrl(
    s3(),
    new GetObjectCommand({
      Bucket: bucket,
      Key: key,
      ResponseContentDisposition: `${inline ? "inline" : "attachment"}; filename="${name.replace(/[^\w.\- ]/g, "_")}"`,
    }),
    { expiresIn: 3600 },
  );
