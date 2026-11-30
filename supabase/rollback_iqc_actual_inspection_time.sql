-- Disable writes through the new API. Re-deploy the earlier IQC frontend.
-- Keep all columns and recorded intervals for auditing and later reactivation.
begin;
revoke execute on function public.iqc_luu_lan_kiem_thuc_te(bigint,jsonb,jsonb,uuid),
 public.iqc_sua_lan_kiem_thuc_te(bigint,jsonb,timestamptz,uuid) from authenticated;
notify pgrst,'reload schema';
commit;
