import { useEffect, useMemo, useRef, useState } from 'react'
import * as maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import './index.css'

const API = '/api'

const RISK_COLORS: Record<string, string> = {
  LOW: '#22c55e', MODERATE: '#eab308', HIGH: '#f97316', SEVERE: '#ef4444', NO_TRAVEL: '#7c3aed',
}
const RISK_LABELS: Record<string, string> = {
  LOW: 'Low', MODERATE: 'Moderate', HIGH: 'High', SEVERE: 'Severe', NO_TRAVEL: 'No Travel',
}
const BASEMAP_STYLE: any = {
  version: 8,
  sources: {
    basemap: {
      type: 'raster',
      tiles: ['https://a.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png'],
      tileSize: 256,
      attribution: '© OpenStreetMap contributors © CARTO',
    },
  },
  layers: [{ id: 'basemap', type: 'raster', source: 'basemap' }],
}

type Place = { label: string; lat: number; lon: number }

function useDebouncedValue<T>(value: T, ms: number) {
  const [v, setV] = useState(value)
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t) }, [value, ms])
  return v
}

function PlaceInput({ label, value, onSelect, placeholder }: {
  label: string; value: Place | null; onSelect: (p: Place | null) => void; placeholder: string
}) {
  const [text, setText] = useState(value?.label ?? '')
  const [open, setOpen] = useState(false)
  const q = useDebouncedValue(text, 350)
  const [items, setItems] = useState<Place[]>([])

  useEffect(() => { setText(value?.label ?? '') }, [value?.label])

  useEffect(() => {
    if (!open || q.trim().length < 2) { setItems([]); return }
    let cancelled = false
    fetch(`${API}/geocode?q=${encodeURIComponent(q)}`)
      .then(r => r.json())
      .then(d => { if (!cancelled) setItems(d.results || []) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [q, open])

  return (
    <div className="relative">
      <label className="block text-xs font-medium text-slate-600 mb-1">{label}</label>
      <input
        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
        value={text}
        placeholder={placeholder}
        onChange={e => { setText(e.target.value); setOpen(true); if (value) onSelect(null) }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
      />
      {open && items.length > 0 && (
        <ul className="absolute z-30 mt-1 w-full max-h-56 overflow-auto rounded-lg border border-slate-200 bg-white shadow-lg text-sm">
          {items.map((it, i) => (
            <li key={i}>
              <button
                type="button"
                className="w-full text-left px-3 py-2 hover:bg-blue-50"
                onMouseDown={e => e.preventDefault()}
                onClick={() => { onSelect(it); setText(it.label); setOpen(false) }}
              >
                {it.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export default function App() {
  const [origin, setOrigin] = useState<Place | null>({ label: 'Denver, Colorado, United States', lat: 39.7392, lon: -104.9903 })
  const [destination, setDestination] = useState<Place | null>({ label: 'Colorado Springs, Colorado, United States', lat: 38.8339, lon: -104.8214 })
  const [departure, setDeparture] = useState(() => {
    const d = new Date(Date.now() + 60 * 60 * 1000)
    d.setMinutes(0, 0, 0)
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
  })
  const [load, setLoad] = useState(25000)
  const [intervalMi, setIntervalMi] = useState(25)
  const [plan, setPlan] = useState<any>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [hour, setHour] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const mapEl = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<maplibregl.Map | null>(null)
  const popupRef = useRef<maplibregl.Popup | null>(null)
  const [mapReady, setMapReady] = useState(false)

  // init map once
  useEffect(() => {
    if (!mapEl.current || mapRef.current) return
    const map = new maplibregl.Map({
      container: mapEl.current,
      style: BASEMAP_STYLE,
      center: [-105.2, 39.3],
      zoom: 7,
      attributionControl: { compact: true },
    })
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right')
    mapRef.current = map
    map.on('load', () => setMapReady(true))
    popupRef.current = new maplibregl.Popup({ closeButton: true, maxWidth: '280px' })
    return () => { map.remove(); mapRef.current = null }
  }, [])

  useEffect(() => () => { setPlaying(false) }, [])

  // playback timer
  useEffect(() => {
    if (!playing) return
    const t = setInterval(() => setHour(h => (h + 1) % 49), 450)
    return () => clearInterval(t)
  }, [playing])

  const route = useMemo(() => plan?.routes?.find((r: any) => r.id === selectedId) || plan?.routes?.[0], [plan, selectedId])

  async function submit() {
    if (!origin || !destination) { setError('Pick an origin and destination from the suggestions'); return }
    setLoading(true); setError(null); setPlaying(false)
    try {
      const r = await fetch(`${API}/plan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          origin, destination,
          departure: new Date(departure).toISOString(),
          load_lb: load, interval_mi: intervalMi,
        }),
      })
      const data = await r.json()
      if (!r.ok) throw new Error(data.error || `Request failed (${r.status})`)
      setPlan(data)
      setSelectedId(data.recommended_id)
      setHour(0)
    } catch (e: any) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  // draw routes + checkpoints whenever plan or selection changes
  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady || !plan) return

    const removeLayer = (id: string) => { if (map.getLayer(id)) map.removeLayer(id) }
    const removeSource = (id: string) => { if (map.getSource(id)) map.removeSource(id) }

    // remove old route/checkpoint layers
    plan.routes.forEach((_: any, i: number) => {
      removeLayer(`route-line-${i}`); removeLayer(`route-casing-${i}`)
      removeSource(`route-src-${i}`)
    })
    removeLayer('checkpoints'); removeSource('checkpoints')
    removeLayer('heatmap'); removeSource('heatmap')

    // heatmap first (bottom)
    map.addSource('heatmap', { type: 'geojson', data: emptyFC() })
    map.addLayer({
      id: 'heatmap', type: 'heatmap', source: 'heatmap',
      paint: {
        'heatmap-weight': ['interpolate', ['linear'], ['get', 'score'], 0, 0, 4, 1],
        'heatmap-intensity': 1.1,
        'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 4, 10, 8, 24, 12, 34],
        'heatmap-opacity': 0.72,
        'heatmap-color': [
          'interpolate', ['linear'], ['heatmap-density'],
          0, 'rgba(34,197,94,0)',
          0.15, 'rgba(34,197,94,0.45)',
          0.35, 'rgba(234,179,8,0.65)',
          0.55, 'rgba(249,115,22,0.8)',
          0.78, 'rgba(239,68,68,0.9)',
          1, 'rgba(124,58,237,0.95)',
        ],
      },
    })

    // routes
    plan.routes.forEach((rt: any, i: number) => {
      map.addSource(`route-src-${i}`, {
        type: 'geojson',
        data: { type: 'Feature', properties: { id: rt.id }, geometry: rt.geometry },
      })
      map.addLayer({
        id: `route-casing-${i}`, type: 'line', source: `route-src-${i}`,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#ffffff', 'line-width': 9, 'line-opacity': 0.9 },
      })
      map.addLayer({
        id: `route-line-${i}`, type: 'line', source: `route-src-${i}`,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': rt.recommended ? '#2563eb' : '#94a3b8',
          'line-width': rt.recommended ? 5 : 3,
          'line-opacity': rt.recommended ? 0.95 : 0.7,
        },
      })
    })

    // checkpoints for selected route
    if (route) {
      const fc = {
        type: 'FeatureCollection',
        features: route.checkpoints.map((c: any) => ({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [c.lon, c.lat] },
          properties: {
            risk: c.risk, risk_label: RISK_LABELS[c.risk] || c.risk,
            dist: c.dist_mi, eta: c.eta, wind: c.wind_mph, rain: c.rain_in_hr, snow: c.snow_in_hr,
          },
        })),
      }
      map.addSource('checkpoints', { type: 'geojson', data: fc as any })
      map.addLayer({
        id: 'checkpoints', type: 'circle', source: 'checkpoints',
        paint: {
          'circle-radius': 7,
          'circle-color': ['match', ['get', 'risk'], 'LOW', '#22c55e', 'MODERATE', '#eab308', 'HIGH', '#f97316', 'SEVERE', '#ef4444', 'NO_TRAVEL', '#7c3aed', '#64748b'],
          'circle-stroke-width': 2,
          'circle-stroke-color': '#ffffff',
        },
      })
    }

    // fit bounds
    const coords = plan.routes.flatMap((r: any) => r.geometry.coordinates as [number, number][])
    if (coords.length) {
      const b = new maplibregl.LngLatBounds(coords[0], coords[0])
      coords.forEach((c: any) => b.extend(c as [number, number]))
      map.fitBounds(b, { padding: 40, duration: 600 })
    }

    // highlight selected route color
    plan.routes.forEach((rt: any, i: number) => {
      const sel = rt.id === (route?.id ?? '')
      if (map.getLayer(`route-line-${i}`)) {
        map.setPaintProperty(`route-line-${i}`, 'line-color', sel ? '#2563eb' : '#94a3b8')
        map.setPaintProperty(`route-line-${i}`, 'line-width', sel ? 5 : 3)
        map.setPaintProperty(`route-line-${i}`, 'line-opacity', sel ? 0.95 : 0.65)
      }
    })
  }, [plan, mapReady, route])

  // checkpoint click popup
  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady || !map.getLayer('checkpoints')) return
    const onClick = (e: any) => {
      const f = e.features?.[0]
      if (!f) return
      const p = f.properties
      const eta = new Date(p.eta).toLocaleString()
      const html = `
        <div style="font-family:system-ui;font-size:12px;line-height:1.5">
          <div style="font-weight:700;font-size:13px;margin-bottom:4px">${p.risk_label}</div>
          <div>Mile ${Number(p.dist).toFixed(1)} · ETA ${eta}</div>
          <div>Wind: ${p.wind} mph</div>
          <div>Rain: ${p.rain} in/hr</div>
          <div>Snow: ${p.snow} in/hr</div>
        </div>`
      popupRef.current?.setLngLat(f.geometry.coordinates).setHTML(html).addTo(map)
    }
    const onEnter = () => { map.getCanvas().style.cursor = 'pointer' }
    const onLeave = () => { map.getCanvas().style.cursor = '' }
    map.on('click', 'checkpoints', onClick)
    map.on('mouseenter', 'checkpoints', onEnter)
    map.on('mouseleave', 'checkpoints', onLeave)
    return () => {
      map.off('click', 'checkpoints', onClick)
      map.off('mouseenter', 'checkpoints', onEnter)
      map.off('mouseleave', 'checkpoints', onLeave)
    }
  }, [plan, mapReady, route])

  // update heatmap when hour / selected route changes
  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady || !route) return
    const src = map.getSource('heatmap') as maplibregl.GeoJSONSource | undefined
    if (!src) return
    const frame: number[][] = route.heatmap_frames?.[hour] || []
    const fc: any = {
      type: 'FeatureCollection',
      features: frame.map((pt) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [pt[0], pt[1]] },
        properties: { score: pt[2] },
      })),
    }
    src.setData(fc)
  }, [hour, route, mapReady, plan])

  const departureLabel = useMemo(() => {
    const base = new Date(departure)
    if (isNaN(base.getTime())) return ''
    const d = new Date(base.getTime() + hour * 3600 * 1000)
    return d.toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit', month: 'short', day: 'numeric' })
  }, [departure, hour])

  function selectRoute(id: string) { setSelectedId(id); setPlaying(false) }

  return (
    <div className="flex h-full flex-col md:flex-row bg-slate-50">
      <aside className="w-full md:w-[390px] shrink-0 overflow-y-auto border-b md:border-b-0 md:border-r border-slate-200 bg-white p-4 md:p-5">
        <div className="mb-4">
          <h1 className="text-lg font-bold tracking-tight text-slate-900">Weather-Aware Truck Routing</h1>
          <p className="text-xs text-slate-500 mt-0.5">Safest route by weather, load weight & travel time</p>
        </div>

        <div className="space-y-3">
          <PlaceInput label="Origin" value={origin} onSelect={setOrigin} placeholder="City or address" />
          <PlaceInput label="Destination" value={destination} onSelect={setDestination} placeholder="City or address" />
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Departure</label>
              <input type="datetime-local" className="w-full rounded-lg border border-slate-300 px-2 py-2 text-sm" value={departure} onChange={e => setDeparture(e.target.value)} />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Load (lb)</label>
              <input type="number" min={0} step={1000} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" value={load} onChange={e => setLoad(Number(e.target.value))} />
            </div>
          </div>
          <div className="flex gap-2">
            {[20000, 35000, 46000].map(w => (
              <button key={w} type="button" onClick={() => setLoad(w)}
                className={`flex-1 rounded-lg border px-2 py-1.5 text-xs ${load === w ? 'border-blue-500 bg-blue-50 text-blue-700 font-semibold' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
                {w.toLocaleString()} lb
              </button>
            ))}
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Sample weather every</label>
            <div className="flex gap-2">
              {[10, 25, 50].map(v => (
                <button key={v} type="button" onClick={() => setIntervalMi(v)}
                  className={`flex-1 rounded-lg border px-2 py-1.5 text-xs ${intervalMi === v ? 'border-blue-500 bg-blue-50 text-blue-700 font-semibold' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
                  {v} mi
                </button>
              ))}
            </div>
          </div>
          <button onClick={submit} disabled={loading}
            className="w-full rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60">
            {loading ? 'Planning…' : 'Plan route'}
          </button>
          {error && <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">{error}</div>}
        </div>

        {plan && (
          <div className="mt-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-800">Routes</h2>
              <span className="text-[11px] text-slate-500">{plan.interval_mi} mi checkpoints</span>
            </div>
            {plan.routes.map((r: any) => {
              const sel = r.id === (route?.id ?? '')
              return (
                <button key={r.id} type="button" onClick={() => selectRoute(r.id)}
                  className={`w-full text-left rounded-xl border p-3 transition ${sel ? 'border-blue-500 ring-1 ring-blue-300 bg-blue-50/40' : 'border-slate-200 hover:border-slate-300'}`}>
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-sm text-slate-900 capitalize">{r.id.replace('-', ' ')}</span>
                    {r.recommended && <span className="rounded-full bg-blue-600 px-2 py-0.5 text-[10px] font-semibold text-white">Recommended</span>}
                  </div>
                  <div className="mt-1 text-xs text-slate-600">
                    {r.distance_mi} mi · {Math.floor(r.duration_min / 60)}h {Math.round(r.duration_min % 60)}m
                  </div>
                  <div className="mt-2 grid grid-cols-3 gap-1 text-[11px]">
                    <div className="rounded bg-red-50 px-2 py-1 text-red-700">Severe <b>{r.severe_miles}</b> mi</div>
                    <div className="rounded bg-orange-50 px-2 py-1 text-orange-700">High <b>{r.high_miles}</b> mi</div>
                    <div className="rounded bg-slate-100 px-2 py-1 text-slate-700">Avg <b>{r.avg_risk.toFixed(2)}</b></div>
                  </div>
                  {r.has_no_travel && <div className="mt-1 text-[11px] font-semibold text-purple-700">Contains No Travel segment</div>}
                  {r.recommended && r.recommendation_reason && <div className="mt-1 text-[11px] text-blue-700">{r.recommendation_reason}</div>}
                </button>
              )
            })}

            {route && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold text-slate-800">Forecast heatmap</h3>
                  <span className="text-[11px] text-slate-500">{departureLabel}</span>
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <button type="button" onClick={() => setPlaying(p => !p)}
                    className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-700">
                    {playing ? 'Pause' : 'Play'}
                  </button>
                  <input type="range" min={0} max={48} value={hour}
                    onChange={e => { setHour(Number(e.target.value)); setPlaying(false) }}
                    className="flex-1 accent-blue-600" />
                  <span className="w-12 text-right text-xs font-semibold text-slate-700">+{hour}h</span>
                </div>
                <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-slate-600">
                  {['LOW', 'MODERATE', 'HIGH', 'SEVERE', 'NO_TRAVEL'].map(k => (
                    <span key={k} className="inline-flex items-center gap-1">
                      <span className="inline-block h-2 w-2 rounded-full" style={{ background: RISK_COLORS[k] }} />
                      {RISK_LABELS[k]}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </aside>

      <main className="relative flex-1 min-h-[50vh]">
        <div ref={mapEl} className="absolute inset-0" />
        {!plan && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="rounded-xl bg-white/90 px-5 py-4 text-center shadow-sm border border-slate-200">
              <div className="text-sm font-semibold text-slate-800">Enter a trip to see routes & weather risk</div>
              <div className="text-xs text-slate-500 mt-1">3 routes · ETA-based checkpoints · 0–48h corridor heatmap</div>
            </div>
          </div>
        )}
      </main>
    </div>
  )
}

function emptyFC() {
  return { type: 'FeatureCollection', features: [] } as any
}
