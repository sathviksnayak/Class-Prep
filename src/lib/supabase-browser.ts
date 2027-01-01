import { createClient } from "@supabase/supabase-js";

export type SignedDocumentUpload = {
  path: string;
  token: string;
  contentType: string;
  bucket: string;
};

export function uploadDocumentWithSignedUrl(file: File, signed: SignedDocumentUpload) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseAnonKey) throw new Error("Document upload is not configured");
  const supabase = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false } });
  return supabase.storage.from(signed.bucket).uploadToSignedUrl(signed.path, signed.token, file, {
    contentType: signed.contentType,
    upsert: false,
  });
}
