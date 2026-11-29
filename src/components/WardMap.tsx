import { useEffect, useRef } from 'react';
import L from 'leaflet';
import type { Pole, WorkOrder } from '../../shared/types';

interface WardMapProps {
  poles: Pole[];
  workOrders?: WorkOrder[];
  selectedPoleId?: string | null;
  onSelectPole?: (pole: Pole) => void;
  heightClass?: string;
}

export function WardMap({
  poles,
  workOrders = [],
  selectedPoleId,
  onSelectPole,
  heightClass = 'h-[330px]',
}: WardMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const initialLat = poles[0]?.lat ?? 25.6093;
    const initialLon = poles[0]?.lon ?? 85.1376;
    const map = L.map(containerRef.current).setView([initialLat, initialLon], 17);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 20,
    }).addTo(map);

    mapRef.current = map;
    layerRef.current = L.layerGroup().addTo(map);

    return () => {
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();
    if (poles.length === 0) return;

    // Draw feeder lines
    const byFeeder = new Map<string, Pole[]>();
    for (const p of poles) {
      const list = byFeeder.get(p.feeder_id) ?? [];
      list.push(p);
      byFeeder.set(p.feeder_id, list);
    }
    for (const [feederId, list] of byFeeder.entries()) {
      if (list.length >= 2) {
        const anyOutage = list.some((p) => p.status === 'FEEDER_OUTAGE');
        L.polyline(
          list.map((p) => [p.lat, p.lon] as [number, number]),
          {
            color: anyOutage ? '#8278A6' : '#8A968E',
            weight: 3,
            dashArray: '6 6',
            opacity: 0.75,
          }
        )
          .bindTooltip(`Feeder: ${feederId}`)
          .addTo(layer);
      }
    }

    // Draw 15m clustering rings + markers re-paletted to clay/iris/moss
    for (const pole of poles) {
      const openWo = workOrders.find(
        (w) =>
          w.pole_id === pole.pole_id &&
          w.status !== 'CLOSED_VERIFIED' &&
          w.status !== 'PAYOUT_ELIGIBLE'
      );
      const isSelected = pole.pole_id === selectedPoleId;
      const color =
        pole.status === 'FEEDER_OUTAGE'
          ? '#8278A6'
          : openWo || pole.status === 'FAULT_REPORTED'
          ? '#BE6A5A'
          : '#5C9A74';

      if (openWo || isSelected) {
        L.circle([pole.lat, pole.lon], {
          radius: 15,
          color: isSelected ? '#C58B30' : color,
          fillColor: isSelected ? '#C58B30' : color,
          fillOpacity: 0.14,
          weight: 1.5,
          dashArray: '5 4',
        }).addTo(layer);
      }

      const marker = L.circleMarker([pole.lat, pole.lon], {
        radius: isSelected ? 10 : 7.5,
        color: isSelected ? '#2E3A33' : '#FBFCF9',
        weight: isSelected ? 3 : 2,
        fillColor: color,
        fillOpacity: 0.96,
      });

      const complaintsLabel = openWo
        ? `<br/><b>Open WO:</b> ${openWo.wo_id} (${openWo.complaint_count} receipts)`
        : '';

      marker.bindPopup(
        `<div style="font-size:12px;line-height:1.45">
          <b>${pole.stencil_code}</b> (${pole.pole_id})<br/>
          ${pole.landmark_names[0] || pole.ward_name}<br/>
          Status: <b>${pole.status}</b> | ${pole.contract_mode}${complaintsLabel}
        </div>`
      );

      if (onSelectPole) {
        marker.on('click', () => onSelectPole(pole));
      }
      marker.addTo(layer);
    }

    const selected = poles.find((p) => p.pole_id === selectedPoleId);
    if (selected) {
      map.panTo([selected.lat, selected.lon]);
    }
  }, [poles, workOrders, selectedPoleId, onSelectPole]);

  const selected = poles.find((p) => p.pole_id === selectedPoleId);

  return (
    <div className={`relative w-full overflow-hidden rounded-2xl border border-rule bg-[#E6EAE1] ${heightClass}`}>
      <div ref={containerRef} className="h-full w-full" />
      {selected && (
        <div className="pointer-events-none absolute bottom-3 left-3 z-[400] rounded-lg border border-rule bg-paper/95 px-3 py-2 shadow-panel backdrop-blur">
          <p className="text-2xs text-ink-soft">Selected</p>
          <p className="rr-id font-semibold">{selected.pole_id}</p>
        </div>
      )}
    </div>
  );
}
