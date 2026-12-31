import { useState } from 'react'
import * as maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import './index.css'

const API = '/api'

export default function App() {
  const [origin, setOrigin] = useState('39.7392,-104.9903')
  const [dest, setDest] = useState('37.7749,-122.4194')
  const [departure, setDeparture] = useState(() => new Date().toISOString().slice(0,16))
  const [load, setLoad] = useState(25000)
  const [interval, setIntervalMi] = useState(25)
  const [plan, setPlan] = useState<any>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [hour, setHour] = useState(0)

  async function submit() {
    setLoading(true); setError(null)
    const [ola, olo] = origin.split(',').map(Number)
    const [dla, dlo] = dest.split(',').map(Number)
    try {
      const r = await fetch(`${API}/plan`, {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({
          origin: {lat: ola, lon: olo, label: origin},
          destination: {lat: dla, lon: dlo, label: dest},
          departure: new Date(departure).toISOString(),
          load_lb: load, interval_mi: interval,
        })
      })
      const data = await r.json()
      if (!r.ok) throw new Error(data.error || 'request failed')
      setPlan(data)
      setHour(0)
      setTimeout(() => renderMap(data), 50)
    } catch (e:any) { setError(e.message) }
    finally { setLoading(false) }
  }

  function renderMap(data:any) {
    const el = document.getElementById('map')
    if (!el) return
    el.innerHTML = ''
    const map = new maplibregl.Map({
      container: el,
      style: 'https://demotiles.maplibre.org/style.json',
      center: [ (data.origin.lon+data.destination.lon)/2, (data.origin.lat+data.destination.lat)/2 ],
      zoom: 4,
    })
    map.on('load', () => {
      data.routes.forEach((rt:any, i:number) => {
        map.addSource(`route-${i}`, { type:'geojson', data: { type:'Feature', geometry: rt.geometry } })
        map.addLayer({
          id: `route-${i}`, type:'line', source:`route-${i}`,
          paint: { 'line-color': rt.recommended ? '#2563eb' : '#94a3b8',
                   'line-width': rt.recommended ? 5 : 3, 'line-opacity': 0.85 }
        })
      })
      // checkpoints for recommended
      const rec = data.routes.find((r:any)=>r.recommended) || data.routes[0]
      const pts = { type:'FeatureCollection', features: rec.checkpoints.map((c:any)=>({
        type:'Feature', geometry:{type:'Point',coordinates:[c.lon,c.lat]},
        properties:{risk:c.risk, label:c.risk_label}
      })) }
      map.addSource('ckpts', {type:'geojson', data: pts})
      map.addLayer({ id:'ckpts', type:'circle', source:'ckpts',
        paint: { 'circle-radius': 7,
          'circle-color': ['match',['get','risk'],'LOW','#22c55e','MODERATE','#eab308','HIGH','#f97316','SEVERE','#ef4444','NO_TRAVEL','#7c3aed','#64748b'],
          'circle-stroke-width':2, 'circle-stroke-color':'#fff' } })
    })
    ;(window as any).__map = map
    ;(window as any).__plan = data
  }

  function updateHeatmap() {
    const map = (window as any).__map
    const data = (window as any).__plan
    if (!map || !data) return
    const rec = data.routes.find((r:any)=>r.recommended) || data.routes[0]
    const frame = rec.heatmap_frames[hour] || []
    const fc = { type:'FeatureCollection', features: frame.map((p:any)=>({
      type:'Feature', geometry:{type:'Point',coordinates:[p[0],p[1]]}, properties:{score:p[2]}
    })) }
    if (map.getSource('heat')) {
      (map.getSource('heat') as any).setData(fc)
    } else {
      map.addSource('heat', {type:'geojson', data: fc})
      map.addLayer({ id:'heat', type:'heatmap', source:'heat',
        paint: { 'heatmap-weight': ['interpolate',['linear'],['get','score'],0,0,4,1],
          'heatmap-intensity': 1, 'heatmap-radius': 24,
          'heatmap-color': ['interpolate',['linear'],['heatmap-density'],0,'rgba(0,0,0,0)',0.2,'#22c55e',0.4,'#eab308',0.6,'#f97316',0.8,'#ef4444',1,'#7c3aed'] } },
        'ckpts')
    }
  }

  return (
    <div className="flex h-full">
      <aside className="w-[360px] p-4 overflow-auto border-r bg-white">
        <h1 className="text-xl font-bold mb-3">Weather-Aware Truck Routing</h1>
        <label className="block text-sm">Origin (lat,lon)</label>
        <input className="border w-full p-2 mb-2" value={origin} onChange={e=>setOrigin(e.target.value)} />
        <label className="block text-sm">Destination (lat,lon)</label>
        <input className="border w-full p-2 mb-2" value={dest} onChange={e=>setDest(e.target.value)} />
        <label className="block text-sm">Departure</label>
        <input type="datetime-local" className="border w-full p-2 mb-2" value={departure} onChange={e=>setDeparture(e.target.value)} />
        <label className="block text-sm">Load (lb)</label>
        <input type="number" className="border w-full p-2 mb-2" value={load} onChange={e=>setLoad(Number(e.target.value))} />
        <label className="block text-sm">Sample every (mi)</label>
        <select className="border w-full p-2 mb-3" value={interval} onChange={e=>setIntervalMi(Number(e.target.value))}>
          <option value={10}>10</option><option value={25}>25</option><option value={50}>50</option>
        </select>
        <button onClick={submit} disabled={loading} className="bg-blue-600 text-white px-4 py-2 rounded w-full">
          {loading ? 'Planning…' : 'Plan route'}
        </button>
        {error && <div className="text-red-600 mt-2 text-sm">{error}</div>}
        {plan && (
          <div className="mt-4 space-y-3">
            <div className="text-sm text-gray-600">Recommended: <b>{plan.recommended_id}</b></div>
            {plan.routes.map((r:any)=>(
              <div key={r.id} className={`border rounded p-2 ${r.recommended?'border-blue-500':''}`}>
                <div className="font-semibold">{r.id} {r.recommended && '★'}</div>
                <div className="text-xs">{r.distance_mi} mi · {r.duration_min} min · severe {r.severe_miles} mi · high {r.high_miles} mi · avg risk {r.avg_risk}</div>
                {r.recommendation_reason && <div className="text-xs text-blue-700">{r.recommendation_reason}</div>}
              </div>
            ))}
            <div className="mt-2">
              <label className="text-sm">Forecast hour: {hour}h</label>
              <input type="range" min={0} max={48} value={hour} onChange={e=>{setHour(Number(e.target.value)); updateHeatmap()}} className="w-full" />
            </div>
          </div>
        )}
      </aside>
      <main id="map" className="flex-1" />
    </div>
  )
}
