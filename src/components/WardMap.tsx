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
  heightClass = 'h-72',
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
            color: anyOutage ? '#7C3AED' : '#64748B',
            weight: 3,
            dashArray: '6 6',
            opacity: 0.7,
          }
        )
          .bindTooltip(`Feeder: ${feederId}`)
          .addTo(layer);
      }
    }

    // Draw 15m clustering rings + markers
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
          ? '#7C3AED'
          : openWo || pole.status === 'FAULT_REPORTED'
          ? '#DC2626'
          : '#16A34A';

      if (openWo || isSelected) {
        L.circle([pole.lat, pole.lon], {
          radius: 15,
          color: isSelected ? '#E59A2B' : color,
          fillColor: isSelected ? '#E59A2B' : color,
          fillOpacity: 0.14,
          weight: 1.5,
        }).addTo(layer);
      }

      const marker = L.circleMarker([pole.lat, pole.lon], {
        radius: isSelected ? 10 : 8,
        color: isSelected ? '#1F3A2E' : '#FFFFFF',
        weight: isSelected ? 3 : 2,
        fillColor: color,
        fillOpacity: 0.95,
      });

      const complaintsLabel = openWo
        ? `<br/><b>Open WO:</b> ${openWo.wo_id} (${openWo.complaint_count} receipts)`
        : '';

      marker.bindPopup(
        `<div style="font-size:12px;line-height:1.4">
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

  return (
    <div className={`w-full overflow-hidden rounded-xl border border-stone-300 bg-stone-100 ${heightClass}`}>
      <div ref={containerRef} className="h-full w-full" />
    </div>
  );
}
