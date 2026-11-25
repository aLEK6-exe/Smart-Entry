-- Alert transitions go through acknowledge_alert and resolve_alert, which write audit entries.
revoke update (status, acknowledged_by, acknowledged_at, resolved_by, resolved_at, note)
  on public.over_admission_alerts from authenticated;
drop policy "alerts: owner, manager acknowledge or resolve" on public.over_admission_alerts;
