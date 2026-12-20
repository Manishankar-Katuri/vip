import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ArrowLeft, ChevronRight, Download, Globe, Layers, Printer, RefreshCw } from 'lucide-react'
import { RiFacebookCircleFill, RiInstagramLine, RiStore2Line, RiYoutubeFill } from '@remixicon/react'
import { buildReports, corePlatforms, fetchReports, latestReports, reportCsv } from './reports'
import type { Report, ReportData } from './reports'
import './reports.css'

type Props = {
  client: { id: string; client_name: string }
  database: SupabaseClient | null
  preview: ReportData
  refreshKey?: number
}

function dateLabel(date: string) {
  const value = new Date(date + 'T00:00:00Z')
  return isNaN(value.getTime()) ? 'Undated' : value.toLocaleDateString(undefined, { dateStyle: 'medium', timeZone: 'UTC' })
}

function PlatformIcon({ name }: { name: string }) {
  const icons = [RiInstagramLine, RiFacebookCircleFill, RiYoutubeFill, Globe, RiStore2Line]
  const index = corePlatforms.indexOf(name)
  const Icon = icons[index] || Layers
  return <span className={'report-icon report-icon-' + index}><Icon size={20} aria-hidden="true" /></span>
}

export function ReportsPage({ client, database, preview, refreshKey = 0 }: Props) {
  const [revision, setRevision] = useState(0)
  const [selection, setSelection] = useState('')
  const [date, setDate] = useState('')
  const [result, setResult] = useState<{
    request: string
    reports: Report[]
    errors: string[]
    checked: Date
  }>()
  const request = refreshKey + '-' + revision

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      const data = database
        ? await fetchReports(database, client.id, controller.signal)
        : { reports: buildReports(preview, client.id), errors: [] }
      if (!controller.signal.aborted) setResult({ ...data, request, checked: new Date() })
    }
    void load()
    return () => controller.abort()
  }, [client.id, database, preview, request])

  const busy = result?.request !== request
  const history = useMemo(() => result?.reports ?? [], [result])
  const latest = useMemo(() => latestReports(history), [history])
  const platforms = [...new Set([...corePlatforms, ...history.map(item => item.platform)])]
  const available = new Set(latest.map(item => item.platform))
  const active = platforms.includes(selection) ? selection : platforms.find(name => available.has(name)) || platforms[0]
  const dates = [...new Set(history.filter(item => item.platform === active).map(item => item.date).filter(Boolean))]
  const selectedDate = dates.includes(date) ? date : ''
  const visible = (selectedDate ? history : latest).filter(item =>
    item.platform === active && (!selectedDate || item.date === selectedDate))
  const errors = result?.errors ?? []
  const partial = errors.length > 0

  function selectPlatform(name: string) {
    setSelection(name)
    setDate('')
  }

  function download(reports: Report[], scope: string) {
    if (busy || !reports.length) return
    const csv = reportCsv(client.client_name, reports, !database, partial)
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    const filename = [client.client_name, scope, database ? partial ? 'partial' : '' : 'preview']
      .filter(Boolean).join('-').replace(/[^\p{L}\p{N}_-]+/gu, '-')
    link.href = url
    link.download = filename + '.csv'
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return (
    <section className="workspace-page reports-page" aria-labelledby="reports-title">
      <Link className="reports-back" to="/workspace"><ArrowLeft size={15} /> Team Workspace</Link>
      <div className="workspace-heading">
        <div>
          <h1 id="reports-title">Reports</h1>
          <p className="report-client">{client.client_name}</p>
        </div>
        <div className="reports-actions">
          <button type="button" className="workspace-primary-button" disabled={busy || !database}
            onClick={() => { setDate(''); setRevision(value => value + 1) }}>
            <RefreshCw size={16} className={busy ? 'spin' : ''} />
            {busy ? 'Checking reports…' : 'Get latest reports'}
          </button>
          <button type="button" className="report-button" disabled={busy || !latest.length}
            onClick={() => download(latest, 'all-latest')}>
            <Download size={16} /> Export all latest
          </button>
          <button type="button" className="report-button" disabled={busy || !history.length}
            onClick={() => download(history, 'full-history')}>
            <Download size={16} /> Full history
          </button>
        </div>
      </div>

      {!database && <p className="workspace-notice">Preview data only. Connect Supabase to refresh reports. Downloads are marked as previews.</p>}
      {partial && !busy && (
        <p role="alert" className="workspace-notice workspace-notice--error">
          Couldn’t load {errors.join(', ')}. {history.length ? 'Exports include only available sources.' : 'Try refreshing or check your access.'}
        </p>
      )}
      <div className="reports-status" role="status">
        <strong>{busy ? 'Loading reports…' : available.size + ' platforms with reports'}</strong>
        {database && result && !busy && <span>Checked {result.checked.toLocaleTimeString()} · Latest saved workspace data</span>}
        <span>All-platform exports include {client.client_name} only · CSV</span>
      </div>

      <div className="reports-layout" aria-busy={busy}>
        <nav className="reports-platforms" aria-label="Platforms">
          {platforms.map(name => {
            const newest = latest.find(item => item.platform === name)
            return (
              <button type="button" key={name} aria-pressed={active === name} onClick={() => selectPlatform(name)}>
                <PlatformIcon name={name} />
                <span>{name}<small>{newest ? dateLabel(newest.date) : busy ? 'Checking…' : 'No data'}</small></span>
                {active === name && <ChevronRight size={16} />}
              </button>
            )
          })}
        </nav>
        <label className="reports-picker">
          Platform
          <select value={active} onChange={event => selectPlatform(event.target.value)}>
            {platforms.map(name => <option key={name} value={name}>{name}{available.has(name) ? '' : ' · No data'}</option>)}
          </select>
        </label>
        <article className="report-paper">
          <header className="report-header">
            <h2><PlatformIcon name={active} />{active}</h2>
            <div className="reports-actions">
              <select aria-label="Report date" value={selectedDate} disabled={!dates.length || busy}
                onChange={event => setDate(event.target.value)}>
                <option value="">Latest available</option>
                {dates.map(day => <option key={day} value={day}>{dateLabel(day)}</option>)}
              </select>
              <button type="button" className="report-button" disabled={!visible.length || busy}
                onClick={() => download(visible, active + '-' + (selectedDate || 'latest'))}>
                <Download size={15} /> CSV
              </button>
              <button type="button" className="report-button" disabled={!visible.length || busy}
                onClick={() => window.print()} aria-label="Print or save platform report as PDF" title="Print or save as PDF">
                <Printer size={15} />
              </button>
            </div>
          </header>
          {busy ? <p className="report-empty">Loading saved reports…</p> :
            visible.length ? <ReportBody reports={visible} /> :
              <div className="report-empty">
                <strong>No report available for {active}</strong>
                <p>{partial ? 'Some sources are unavailable. Refresh to try again.' : 'Reports will appear here when this client’s workflow saves data for this platform.'}</p>
              </div>}
        </article>
      </div>
    </section>
  )
}

function ReportBody({ reports }: { reports: Report[] }) {
  const metrics = reports.filter(item => item.isMetric)
  return (
    <>
      {!!metrics.length && (
        <div className="report-metrics">
          {metrics.map((item, index) => {
            const field = item.fields[0]
            return (
              <div key={index}>
                <span>{field.label}</span>
                <strong>{typeof field.value === 'number' ? field.value.toLocaleString(undefined, { maximumFractionDigits: 10 }) : field.value}</strong>
                <small>{dateLabel(item.date)}</small>
              </div>
            )
          })}
        </div>
      )}
      {reports.filter(item => !item.isMetric).map((item, index) => (
        <section className="report-section" key={index}>
          <h3>{item.section} <small>{dateLabel(item.date)}</small></h3>
          <dl>
            {item.fields.map(field => (
              <div key={field.label}>
                <dt>{field.label}</dt>
                <dd>{field.value}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </>
  )
}
