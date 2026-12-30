CREATE OR REPLACE FUNCTION public.public_story_by_slug(_slug text)
RETURNS TABLE (
  id uuid,
  slug text,
  title text,
  excerpt text,
  cover_url text,
  body_md text,
  category public.blog_category,
  tags text[],
  status public.blog_post_status,
  is_featured boolean,
  published_at timestamptz,
  read_time_minutes integer,
  created_at timestamptz,
  updated_at timestamptz,
  author_name text,
  author_avatar_url text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT b.id, b.slug, b.title, b.excerpt, b.cover_url, b.body_md, b.category,
         b.tags, b.status, b.is_featured, b.published_at, b.read_time_minutes,
         b.created_at, b.updated_at,
         COALESCE(NULLIF(btrim(p.display_name), ''), NULLIF(btrim(p.username), '')) AS author_name,
         p.avatar_url AS author_avatar_url
  FROM public.blog_posts b
  LEFT JOIN public.profiles p ON p.id = b.author_id
  WHERE b.slug = _slug
    AND b.status = 'published'::public.blog_post_status
  LIMIT 1
$$;

REVOKE ALL ON FUNCTION public.public_story_by_slug(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.public_story_by_slug(text) TO anon, authenticated, service_role;