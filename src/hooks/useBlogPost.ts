import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { BlogPost } from "@/lib/blog";

export interface BlogAuthor {
  display_name: string | null;
  username: string | null;
  avatar_url: string | null;
}

export function useBlogPost(slug: string | undefined) {
  const [post, setPost] = useState<BlogPost | null>(null);
  const [author, setAuthor] = useState<BlogAuthor | null>(null);
  const [related, setRelated] = useState<BlogPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    if (!slug) return;
    let cancelled = false;
    setLoading(true);
    setNotFound(false);

    (async () => {
      // Published stories are open to anyone with the link. Anything else
      // (drafts, pending, rejected) is only readable by its author or an admin.
      const { data: pub } = await supabase.rpc("public_story_by_slug", { _slug: slug });
      if (cancelled) return;
      const row = Array.isArray(pub) ? pub[0] : null;

      let p: BlogPost;
      let a: BlogAuthor | null = null;
      if (row) {
        const { author_name, author_avatar_url, ...rest } = row;
        p = { ...rest, author_id: null, review_note: null, scheduled_for: null } as unknown as BlogPost;
        a = { display_name: author_name, username: null, avatar_url: author_avatar_url };
      } else {
        const { data, error } = await supabase
          .from("blog_posts")
          .select("*")
          .eq("slug", slug)
          .maybeSingle();
        if (cancelled) return;
        if (error || !data) {
          setNotFound(true);
          setLoading(false);
          return;
        }
        p = data as BlogPost;
        const authorRes = await supabase
          .from("profiles")
          .select("display_name,username,avatar_url")
          .eq("id", p.author_id)
          .maybeSingle();
        if (cancelled) return;
        a = (authorRes.data as BlogAuthor) ?? null;
      }
      setPost(p);
      setAuthor(a);

      // "More like this" only fills for members who can browse the Stories list.
      const relRes = await supabase
        .from("blog_posts")
        .select("*")
        .eq("status", "published")
        .eq("category", p.category)
        .neq("id", p.id)
        .order("published_at", { ascending: false, nullsFirst: false })
        .limit(3);

      if (cancelled) return;
      setRelated(((relRes.data ?? []) as BlogPost[]));
      setLoading(false);

      // Log view (best-effort)
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (user) {
        supabase
          .from("blog_post_views")
          .insert({ post_id: p.id, viewer_id: user.id })
          .then(() => {});
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [slug]);

  return { post, author, related, loading, notFound };
}
