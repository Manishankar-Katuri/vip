import test from 'node:test'
import assert from 'node:assert/strict'
import { buildReports, fetchReports, latestReports, reportCsv } from '../src/pages/reports.ts'

const empty = { outputs: [], metrics: [], snapshots: [], analyticsSummaries: [] }
const metric = { client_id: 'A', source_platform: 'IG', metric_name: 'views', metric_date: '2026-02-03', metric_value: 0 }
const output = { client_id: 'A', engine_name: 'instagram_intelligence', report_date: '2026-02-01', summary: 'Weekly' }

test('history is client scoped and latest keeps independently dated data', () => {
  const history = buildReports({
    ...empty,
    outputs: [output, { ...output, client_id: 'B', summary: 'private' }],
    metrics: [
      { ...metric, metric_date: '2026-02-02', metric_value: 4 },
      { ...metric, metric_name: 'likes', metric_value: 2 },
      metric,
    ],
  }, 'A')
  assert.equal(history.length, 4)
  const latest = latestReports(history)
  assert.deepEqual(latest.map(item => item.fields[0].value), [2, 0, 'Weekly'])
  assert.ok(latest.every(item => item.platform === 'Instagram'))
  assert.ok(!reportCsv('A', history, false, false).includes('private'))
})

test('platform aliases, optional sources, preview guards and additional platforms', () => {
  const reports = buildReports({
    outputs: [
      { ...output, engine_name: 'google_business_profile_intelligence', source_platform: 'GBP' },
      { ...output, engine_name: 'website_audit_intelligence', source_platform: 'digital' },
      { ...output, engine_name: 'linkedin_intelligence', source_platform: 'LinkedIn' },
    ],
    metrics: [{ ...metric, dimensions: { data_status: 'not_connected_guarded_preview' } }],
    snapshots: [{ client_id: 'A', platform: 'FB', profile_metrics: { followers: 7 } }],
    analyticsSummaries: [{ client_id: 'A', platform: 'youtube', follower_summary: 'Steady' }],
  }, 'A')
  assert.deepEqual(reports.map(item => item.platform), ['Instagram', 'Google Business Profile', 'Website', 'LinkedIn', 'Facebook', 'YouTube'])
  assert.equal(reports[0].fields[0].value, 'Unavailable')
})

test('CSV escapes formula prefixes, line breaks and quotes, and omits secret fields', () => {
  const reports = buildReports({ ...empty, outputs: [{
    ...output, summary: ' =SUM(1,2)', key_insights: [{ api_key: 'private', note: 'a "quote"\nmore' }],
  }] }, 'A')
  const csv = reportCsv('A, Inc', reports, true, false)
  assert.ok(csv.includes('"A, Inc"'))
  assert.ok(csv.includes("'=SUM(1,2)"))
  assert.ok(csv.includes('a ""quote""\nmore'))
  assert.ok(csv.includes('"Preview"'))
  assert.ok(!csv.includes('private'))
})

test('reads through server page caps, scopes every request and flags a failed source', async () => {
  const calls = []
  const db = {
    from(table) {
      let cursor = 0
      return {
        select() { return this },
        eq(key, id) { calls.push([table, key, id]); return this },
        order() { return this },
        limit() { return this },
        gt(key, id) { cursor = Number(id); return this },
        abortSignal() {
          if (table === 'social_analytics_snapshots') return { error: new Error('unavailable') }
          if (table !== 'normalized_metrics' || cursor >= 3) return { data: [] }
          return { data: [{ ...metric, id: cursor + 1, metric_value: cursor }] }
        },
      }
    },
  }
  const { reports, errors } = await fetchReports(db, 'A', new AbortController().signal)
  assert.deepEqual(errors, ['Social analytics'])
  assert.equal(reports.length, 3)
  assert.equal(calls.length, 7)
  assert.ok(calls.every(([, key, id]) => key === 'client_id' && id === 'A'))
  assert.ok(reportCsv('A', reports, false, true).includes('Partial workspace export'))
})
