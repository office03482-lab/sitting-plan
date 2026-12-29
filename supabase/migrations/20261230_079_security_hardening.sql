-- Security hardening (found in the 2026-12-30 audit; checked against the live database).
--
-- 1. Dashboard functions run with the owner's rights and take any school id, and anyone
--    with the public (anon) key could call them: another school's counts and fee totals
--    were readable. Only the backend (service role) calls them.
-- 2. Storage: any signed-in user (students included) could upload, replace or delete files
--    in these buckets, of any school. The backend uploads with the service role, which
--    does not need these policies, so they are removed. Public reading of files stays as it
--    is for now (stored links keep working).
--
-- Nothing is deleted from any table or bucket.

revoke execute on function public.get_dashboard_metrics(uuid) from public, anon, authenticated;
revoke execute on function public.get_school_core_counts(uuid) from public, anon, authenticated;
revoke execute on function public.get_attendance_overview(uuid) from public, anon, authenticated;
revoke execute on function public.get_inventory_dashboard_summary(uuid) from public, anon, authenticated;
revoke execute on function public.get_edupay_dashboard_summary(uuid) from public, anon, authenticated;
grant execute on function public.get_dashboard_metrics(uuid) to service_role;
grant execute on function public.get_school_core_counts(uuid) to service_role;
grant execute on function public.get_attendance_overview(uuid) to service_role;
grant execute on function public.get_inventory_dashboard_summary(uuid) to service_role;
grant execute on function public.get_edupay_dashboard_summary(uuid) to service_role;

drop policy if exists assignment_submissions_authenticated_insert on storage.objects;
drop policy if exists assignment_submissions_authenticated_update on storage.objects;
drop policy if exists assignment_submissions_authenticated_delete on storage.objects;
drop policy if exists live_class_recordings_authenticated_insert on storage.objects;
drop policy if exists live_class_recordings_authenticated_update on storage.objects;
drop policy if exists live_class_recordings_authenticated_delete on storage.objects;
drop policy if exists lms_assignments_authenticated_insert on storage.objects;
drop policy if exists lms_assignments_authenticated_update on storage.objects;
drop policy if exists lms_assignments_authenticated_delete on storage.objects;
drop policy if exists lms_documents_authenticated_insert on storage.objects;
drop policy if exists lms_documents_authenticated_update on storage.objects;
drop policy if exists lms_documents_authenticated_delete on storage.objects;
drop policy if exists lms_notes_authenticated_insert on storage.objects;
drop policy if exists lms_notes_authenticated_update on storage.objects;
drop policy if exists lms_notes_authenticated_delete on storage.objects;
drop policy if exists lms_videos_authenticated_insert on storage.objects;
drop policy if exists lms_videos_authenticated_update on storage.objects;
drop policy if exists lms_videos_authenticated_delete on storage.objects;
drop policy if exists online_test_images_authenticated_insert on storage.objects;
drop policy if exists online_test_images_authenticated_update on storage.objects;
drop policy if exists online_test_images_authenticated_delete on storage.objects;
drop policy if exists staff_photos_authenticated_insert on storage.objects;
drop policy if exists staff_photos_authenticated_update on storage.objects;
drop policy if exists staff_photos_authenticated_delete on storage.objects;
drop policy if exists student_photos_authenticated_insert on storage.objects;
drop policy if exists student_photos_authenticated_update on storage.objects;
drop policy if exists student_photos_authenticated_delete on storage.objects;
