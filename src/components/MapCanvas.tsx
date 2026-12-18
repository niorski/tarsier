import React, { useEffect, useRef, useState } from 'react';
import { useThermalController } from '../hooks/useThermalController';
import type { BasemapAdapter } from '../map/BasemapAdapter';
import { MapLibreAdapter } from '../map/MapLibreAdapter';
import { useMapStore } from '../store/useMapStore';

interface MapCanvasProps {
  onAdapterReady: (adapter: BasemapAdapter | null) => void;
  onRegisterInspector: (fn: (lngLat: [number, number], name?: string) => void) => void;
}

export const MapCanvas: React.FC<MapCanvasProps> = ({
  onAdapterReady,
  onRegisterInspector,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const adapterRef = useRef<BasemapAdapter | null>(null);
  const [mountedReady, setMountedReady] = useState(false);

  const initialCenter = useMapStore((s) => s.initialCenter);
  const initialZoom = useMapStore((s) => s.initialZoom);
  const theme = useMapStore((s) => s.theme);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const adapter = new MapLibreAdapter();
    adapterRef.current = adapter;
    let cancelled = false;

    adapter
      .mount(el, initialCenter, initialZoom, theme)
      .then(() => {
        if (cancelled) return;
        onAdapterReady(adapter);
        setMountedReady(true);
      })
      .catch(() => {
        if (!cancelled) {
          useMapStore
            .getState()
            .showToast('error', 'Map WebGL context failed to initialize');
        }
      });

    return () => {
      cancelled = true;
      onAdapterReady(null);
      adapter.unmount();
      adapterRef.current = null;
      setMountedReady(false);
    };
  }, []);

  const { inspectCoordinate } = useThermalController(adapterRef, mountedReady);

  useEffect(() => {
    onRegisterInspector(inspectCoordinate);
  }, [inspectCoordinate, onRegisterInspector]);

  return (
    <div
      ref={containerRef}
      id="hc-map-canvas"
      className="fixed inset-0 h-full w-full"
      aria-label="Tarsier Interactive Thermal Map"
    />
  );
};
