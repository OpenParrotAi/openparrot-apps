# Model costs in Statistics

1. Open Settings → Providers and edit the provider.
2. Save the input and output prices in USD per million tokens for the model.
3. Open Statistics. Saving refreshes statistics and the calendar; use Refresh
   after changes made elsewhere.

Amounts show two to six decimal places. For example, 1,867,964 input tokens at
$0.10/million and 37,200 output tokens at $0.50/million total $0.205396.

- **Current prices:** previously missing costs estimated using current model prices.
- **Partial:** the amount includes available estimates, but some calls remain unpriced.
- **Not available:** costs are unknown for all calls in the group. This is different
  from $0.00 for calls whose saved or calculated cost is zero.

These labels apply to the overview, provider/model and agent/user tables, chart
tooltips and provider budgets. Striped cost-calendar cells mark incomplete costs.
Remaining dollar budgets and percentage indicators are hidden when costs are
incomplete. Token usage remains visible.

Supplemental estimates are used in Statistics and the chat usage details. Stored usage and user limits do
not change, so these views may differ from the profile's usage-limit amount.
Supplemental amounts may change when model prices change; existing saved costs,
including zero, are preserved. Missing prices or token counts remain unavailable.

Update Identity, Settings, Session and Connect before the app. Statistics cost
coverage itself needs no database migration or provider billing request. Older backends do not supply cost-coverage
metadata, so the app retains their numeric display until they are updated.

Chat usage uses the same cost labels and formatting. Deploy Session with the ChatSessionUsage migration, then Connect, before the app; see [chat usage](chat-sessions.md#tokens-and-costs-for-a-chat).

## History and date ranges

Statistics offers 1 year (365 days) and 2 years (730 days) alongside existing ranges. The default stays 30 days; the calendar stays 53 weeks. Tasks now counts tasks created in the selected range. Run totals, statuses and active-user/agent counts include retained minimal statistics after technical logs expire. Monthly budgets remain current-month values.

Deploy Session with migration **RetainedStatistics** before this app. Verify effective `OpenParrot:Retention:Session:UsageDays=730` and `OpenParrot:Session:QueryLimits:MaximumStatisticsRangeDays=730`, including policy/environment overrides. Older backends can reject the new ranges. Chat messages remain until explicitly deleted; usage and run/task statistics default to 730 days. Already deleted data is not restored. Account erasure still applies. Plan for growing database, attachment and backup storage. Rolling back Session can re-enable automatic chat deletion.
