import { supabase } from "@/integrations/supabase/client";

export async function uploadPublicImage(
  bucket: "bounty-images" | "avatars",
  file: File,
  prefix = "",
): Promise<string> {
  const ext = file.name.split(".").pop() ?? "bin";
  // Files live in the uploader's own folder; storage rules only allow that.
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error("Enter first to upload files");
  const path = `${auth.user.id}/${prefix}${prefix ? "/" : ""}${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage.from(bucket).upload(path, file, {
    contentType: file.type,
    upsert: false,
  });
  if (error) throw error;
  const { data } = supabase.storage.from(bucket).getPublicUrl(path);
  return data.publicUrl;
}

export async function uploadPrivate(
  bucket: "vendor-documents",
  file: File,
  prefix = "",
): Promise<string> {
  const ext = file.name.split(".").pop() ?? "bin";
  // Files live in the uploader's own folder; storage rules only allow that.
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error("Enter first to upload files");
  const path = `${auth.user.id}/${prefix}${prefix ? "/" : ""}${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage.from(bucket).upload(path, file, {
    contentType: file.type,
    upsert: false,
  });
  if (error) throw error;
  return path;
}
