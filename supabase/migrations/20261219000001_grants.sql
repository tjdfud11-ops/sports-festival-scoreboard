grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on table
  public.grades,
  public.classes,
  public.events,
  public.scores,
  public.logs
to anon, authenticated;
grant select on public.settings_public, public.teachers_public to anon, authenticated;
