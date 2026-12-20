import type { SupabaseClient } from '@supabase/supabase-js'

type Row = Record<string, unknown>
const sources = {
  outputs: {
    table: 'intelligence_outputs', label: 'Analysis',
    columns: 'engine_name,source_platform,report_date,summary,key_insights,recommendations,next_actions,confidence_score,input_sources->>evidence_level',
    fields: ['summary', 'key_insights', 'recommendations', 'next_actions', 'confidence_score'],
  },
  metrics: {
    table: 'normalized_metrics', label: 'Metrics',
    columns: 'engine_name,source_platform,metric_date,metric_name,metric_value,dimensions',
    fields: [],
  },
  snapshots: {
    table: 'social_analytics_snapshots', label: 'Social analytics',
    columns: 'platform,snapshot_date,date_range_start,date_range_end,profile_metrics,audience_metrics,engagement_metrics,reach_view_metrics,content_type_breakdown,follower_breakdown,top_content,recent_content',
    fields: ['date_range_start', 'date_range_end', 'profile_metrics', 'audience_metrics', 'engagement_metrics', 'reach_view_metrics', 'content_type_breakdown', 'follower_breakdown', 'top_content', 'recent_content'],
  },
  analyticsSummaries: {
    table: 'social_analytics_daily_summaries', label: 'Daily summary',
    columns: 'platform,summary_date,comparison_label,what_changed,follower_summary,engagement_summary,views_reach_summary,top_content_summary,recommendations',
    fields: ['comparison_label', 'what_changed', 'follower_summary', 'engagement_summary', 'views_reach_summary', 'top_content_summary', 'recommendations'],
  },
}

type Source = keyof typeof sources
export type ReportData = Record<Source, Row[]>
export type Report = {
  platform: string
  date: string
  created: string
  section: string
  isMetric: boolean
  series: string
  fields: { label: string; value: string | number }[]
}
export const corePlatforms = ['Instagram', 'Facebook', 'YouTube', 'Website', 'Google Business Profile']

const aliases = new Map([
  ['ig', 'Instagram'], ['instagram', 'Instagram'], ['fb', 'Facebook'], ['facebook', 'Facebook'],
  ['yt', 'YouTube'], ['youtube', 'YouTube'], ['website', 'Website'], ['website_audit', 'Website'],
  ['web', 'Website'], ['ga4', 'Website'], ['google_analytics', 'Website'], ['google_analytics_4', 'Website'],
  ['gbp', 'Google Business Profile'], ['gmb', 'Google Business Profile'], ['google_business', 'Google Business Profile'],
  ['google_my_business', 'Google Business Profile'], ['google_business_profile', 'Google Business Profile'],
  ['seo', 'SEO'], ['local_seo', 'Local SEO'], ['linkedin', 'LinkedIn'], ['tiktok', 'TikTok'],
])

function title(name: string) {
  return name.replace(/[_-]+/g, ' ').trim().replace(/\b\w/g, c => c.toUpperCase())
}

function platformName(row: Row) {
  const key = (value: unknown) => String(value || '').trim().toLowerCase().replace(/[\s-]+/g, '_').replace(/_intelligence$/, '')
  const engine = key(row.engine_name)
  const name = key(row.source_platform || row.platform)
  const fallback = ['', 'unknown', 'digital', 'social', 'internal', 'other'].includes(name) ? engine || name : name
  return aliases.get(name) || aliases.get(engine) || title(fallback) || 'Other'
}

// Keep provider internals out of both the viewer and the download.
function display(value: unknown): string {
  if (Array.isArray(value)) return value.map(display).filter(Boolean).join('\n')
  if (value && typeof value === 'object') {
    return Object.entries(value)
      .filter(([key]) => !/token|password|secret|credential|api.?key|authorization|webhook|raw.?payload|access.?key|cookie/i.test(key))
      .map(([key, item]) => {
        const detail = display(item)
        return detail ? title(key) + ' · ' + detail : ''
      }).filter(Boolean).join('\n')
  }
  return String(value ?? '').trim()
    .replace(/https?:\/\/\S*(?:webhook|[?&](?:access_token|key|token|api_key|signature)=)\S*/gi, '[redacted]')
    .replace(/Bearer\s+\S+/gi, '[redacted]')
}

function toReport(source: Source, row: Row): Report | null {
  const platform = platformName(row)
  const created = String(row.created_at || '')
  const date = String(row.report_date || row.metric_date || row.snapshot_date || row.summary_date || row.date_range_end || created).slice(0, 10)
  const section = source === 'outputs'
    ? title(String(row.engine_name || '').replace(/_intelligence$/, '')) || 'Analysis'
    : sources[source].label
  let series = JSON.stringify([platform, source, row.engine_name])
  const fields: Report['fields'] = []

  if (source === 'metrics') {
    const dimensions = row.dimensions as Row | null
    const status = String(dimensions?.data_status || '')
    const unavailable = /not_connected|unavailable|disabled|guarded|missing|skipped/i.test(status)
    const label = title(String(row.metric_name || 'Metric'))
    const context = display(Object.fromEntries(
      Object.entries(dimensions || {}).filter(([key]) => key !== 'data_status'),
    ))
    series = JSON.stringify([platform, source, row.engine_name, row.metric_name, context])
    fields.push({
      label: context ? label + ' · ' + context : label,
      value: unavailable ? 'Unavailable' : typeof row.metric_value === 'number' ? row.metric_value : display(row.metric_value) || 'Unavailable',
    })
  } else {
    const evidence = row.evidence_level || (row.input_sources as Row | undefined)?.evidence_level
    if (evidence) fields.push({ label: 'Evidence', value: title(display(evidence)) })
    for (const name of sources[source].fields) {
      const value = display(row[name])
      if (value) fields.push({ label: title(name), value })
    }
  }
  return fields.length ? { platform, date, created, section, isMetric: source === 'metrics', series, fields } : null
}

export function buildReports(data: ReportData, clientId: string) {
  const reports: Report[] = []
  for (const source of Object.keys(sources) as Source[]) {
    for (const row of data[source]) {
      if (row.client_id !== clientId) continue
      const report = toReport(source, row)
      if (report) reports.push(report)
    }
  }
  return reports.sort((a, b) => b.date.localeCompare(a.date) || b.created.localeCompare(a.created))
}

// A new daily metric must not hide a weekly analysis or a different metric.
export function latestReports(sorted: Report[]) {
  const seen = new Set<string>()
  return sorted.filter(report => {
    if (seen.has(report.series)) return false
    seen.add(report.series)
    return true
  })
}

export async function fetchReports(db: SupabaseClient, clientId: string, signal: AbortSignal) {
  const data: ReportData = { outputs: [], metrics: [], snapshots: [], analyticsSummaries: [] }
  const errors: string[] = []
  await Promise.all((Object.keys(sources) as Source[]).map(async source => {
    const { table, columns, label } = sources[source]
    const rows: Row[] = []
    try {
      // Keyset pagination also handles deployments with smaller PostgREST row caps.
      while (!signal.aborted) {
        let query = db.from(table).select('id,client_id,created_at,' + columns)
          .eq('client_id', clientId).order('id').limit(500)
        if (rows.length) query = query.gt('id', String(rows[rows.length - 1].id))
        const { data: page, error } = await query.abortSignal(signal)
        if (error) throw error
        if (!page?.length) break
        rows.push(...(page as unknown as Row[]))
      }
      data[source] = rows
    } catch {
      errors.push(label)
    }
  }))
  return { reports: buildReports(data, clientId), errors }
}

function cell(value: string | number) {
  if (typeof value === 'number') return String(value)
  const safe = /^[\s\u0000-\u001f]*[=+@-]|^[\t\r\n]/.test(value) ? "'" + value : value
  return '"' + safe.replaceAll('"', '""') + '"'
}

export function reportCsv(client: string, reports: Report[], preview: boolean, partial: boolean) {
  const header = ['Client', 'Platform', 'Report date', 'Created at', 'Section', 'Field', 'Value', 'Source']
  const source = preview ? 'Preview' : partial ? 'Partial workspace export' : 'Workspace'
  const lines = [header.map(cell).join(',')]
  for (const report of reports) {
    for (const field of report.fields) {
      lines.push([client, report.platform, report.date, report.created, report.section, field.label, field.value, source].map(cell).join(','))
    }
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n'
}
