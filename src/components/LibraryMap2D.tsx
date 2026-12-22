import React, { useMemo } from "react";
import type { CabinetDoc, MapEntrance, RoomDimensions } from "../types.ts";

export const MAP_WIDTH = 760;
export const MAP_HEIGHT = 440;
export const MAP_PADDING = 10;
export const MAP_MAX_INNER = 740;

export function getRoomCanvasSize(roomDimensions?: RoomDimensions): {
  canvasW: number;
  canvasH: number;
  pxPerCm: number;
} {
  const rawLen = Number(roomDimensions?.length_m);
  const rawWid = Number(roomDimensions?.width_m);
  if (!(rawLen > 0 && rawWid > 0)) {
    return { canvasW: MAP_WIDTH, canvasH: MAP_HEIGHT, pxPerCm: 0 };
  }
  const lengthM = Math.max(1, Math.min(60, rawLen));
  const widthM = Math.max(1, Math.min(60, rawWid));
  const maxM = Math.max(lengthM, widthM);
  const pxPerM = MAP_MAX_INNER / maxM;
  const innerW = Math.max(120, Math.round(lengthM * pxPerM));
  const innerH = Math.max(120, Math.round(widthM * pxPerM));
  return {
    canvasW: innerW + MAP_PADDING * 2,
    canvasH: innerH + MAP_PADDING * 2,
    pxPerCm: pxPerM / 100,
  };
}

function adaptCabinetsToRoom(cabinets: CabinetDoc[], roomDimensions?: RoomDimensions): {
  canvasW: number;
  canvasH: number;
  displayCabinets: CabinetDoc[];
} {
  const { canvasW, canvasH, pxPerCm } = getRoomCanvasSize(roomDimensions);
  let fromW = Number(roomDimensions?.canvas_w) > 0 ? Number(roomDimensions!.canvas_w) : 0;
  let fromH = Number(roomDimensions?.canvas_h) > 0 ? Number(roomDimensions!.canvas_h) : 0;
  if (!(fromW > 0 && fromH > 0)) {
    const hasTallCoords = cabinets.some((c) => c.y + c.height > MAP_HEIGHT + 8);
    fromW = hasTallCoords ? canvasW : MAP_WIDTH;
    fromH = hasTallCoords ? canvasH : MAP_HEIGHT;
  }
  const frameChanged = Math.abs(fromW - canvasW) >= 1 || Math.abs(fromH - canvasH) >= 1;
  const hasPxScale = pxPerCm > 0;
  if (!frameChanged && !hasPxScale) {
    return { canvasW, canvasH, displayCabinets: cabinets };
  }
  const fromInnerW = Math.max(100, fromW - MAP_PADDING * 2);
  const fromInnerH = Math.max(100, fromH - MAP_PADDING * 2);
  const toInnerW = Math.max(100, canvasW - MAP_PADDING * 2);
  const toInnerH = Math.max(100, canvasH - MAP_PADDING * 2);
  const sizeScale = Math.min(toInnerW / fromInnerW, toInnerH / fromInnerH);
  const r1 = (n: number) => Math.round(n * 10) / 10;

  const displayCabinets = cabinets.map((c) => {
    const oldCx = c.x + c.width / 2;
    const oldCy = c.y + c.height / 2;
    let newCx = frameChanged ? MAP_PADDING + ((oldCx - MAP_PADDING) / fromInnerW) * toInnerW : oldCx;
    let newCy = frameChanged ? MAP_PADDING + ((oldCy - MAP_PADDING) / fromInnerH) * toInnerH : oldCy;
    const wCm = Number(c.width_cm);
    const dCm = Number(c.depth_cm);
    const useCm = hasPxScale && wCm > 0 && dCm > 0;
    const newW = useCm ? Math.max(8, Math.min(toInnerW, wCm * pxPerCm)) : Math.max(8, c.width * sizeScale);
    const newH = useCm ? Math.max(8, Math.min(toInnerH, dCm * pxPerCm)) : Math.max(8, c.height * sizeScale);
    if (!frameChanged && Math.abs(newW - c.width) < 0.25 && Math.abs(newH - c.height) < 0.25) {
      return c;
    }
    const rad = ((c.rotation || 0) * Math.PI) / 180;
    const halfW = (Math.abs(newW * Math.cos(rad)) + Math.abs(newH * Math.sin(rad))) / 2;
    const halfH = (Math.abs(newW * Math.sin(rad)) + Math.abs(newH * Math.cos(rad))) / 2;
    newCx = Math.max(15 + halfW, Math.min(Math.max(15 + halfW, canvasW - 15 - halfW), newCx));
    newCy = Math.max(15 + halfH, Math.min(Math.max(15 + halfH, canvasH - 20 - halfH), newCy));
    return {
      ...c,
      x: r1(newCx - newW / 2),
      y: r1(newCy - newH / 2),
      width: r1(newW),
      height: r1(newH),
    };
  });
  return { canvasW, canvasH, displayCabinets };
}

interface LibraryMap2DProps {
  cabinets: CabinetDoc[];
  bookCountsByCabinet?: Record<string, number>;
  highlightedCabinetId?: string | null;
  highlightedCabinetCode?: string | null;
  secondaryHighlightedCabinetId?: string | null;
  secondaryHighlightedCabinetCode?: string | null;
  entrance?: MapEntrance;
  onSelectCabinet?: (cabinet: CabinetDoc) => void;
  roomDimensions?: RoomDimensions;
  compact?: boolean;
}

export const LibraryMap2D: React.FC<LibraryMap2DProps> = ({
  cabinets,
  bookCountsByCabinet = {},
  highlightedCabinetId,
  highlightedCabinetCode,
  secondaryHighlightedCabinetId,
  secondaryHighlightedCabinetCode,
  entrance = { wall: "bottom", offset: 0.5 },
  onSelectCabinet,
  roomDimensions,
  compact = false,
}) => {
  const { canvasW, canvasH, displayCabinets } = useMemo(
    () => adaptCabinetsToRoom(cabinets, roomDimensions),
    [cabinets, roomDimensions?.width_m, roomDimensions?.length_m, roomDimensions?.canvas_w, roomDimensions?.canvas_h]
  );

  const entranceCoords = useMemo(() => {
    const rawOff = Number(entrance?.offset ?? 0.5);
    const normalizedOff = rawOff > 1 ? rawOff / 100 : rawOff;
    const off = Math.min(0.92, Math.max(0.08, Number.isFinite(normalizedOff) ? normalizedOff : 0.5));
    switch (entrance?.wall) {
      case "top":
        return { x: off * canvasW - 48, y: 0, w: 96, h: 20, tx: off * canvasW, ty: 14 };
      case "left":
        return { x: 0, y: off * canvasH - 36, w: 22, h: 72, tx: 11, ty: off * canvasH + 4 };
      case "right":
        return { x: canvasW - 22, y: off * canvasH - 36, w: 22, h: 72, tx: canvasW - 11, ty: off * canvasH + 4 };
      case "bottom":
      default:
        return { x: off * canvasW - 48, y: canvasH - 20, w: 96, h: 20, tx: off * canvasW, ty: canvasH - 6 };
    }
  }, [entrance, canvasW, canvasH]);

  if (cabinets.length === 0) {
    return (
      <div className="flex min-h-[160px] flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] p-6 text-center text-sm text-[var(--otzar-text-muted)]">
        <p className="font-medium text-[var(--otzar-text)]">אין ארונות מוגדרים במפה עדיין</p>
        <p className="mt-1 text-xs">סנכרן נתונים מהמחשב או הגדר ארונות בממשק הניהול.</p>
      </div>
    );
  }

  return (
    <div className="w-full overflow-hidden rounded-2xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)]">
      {roomDimensions && !compact && (
        <div className="flex items-center justify-between border-b border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] px-3 py-1.5 text-xs text-[var(--otzar-text-muted)]">
          <span className="font-semibold text-[var(--otzar-text)]">
            מידות חדר: {roomDimensions.length_m}×{roomDimensions.width_m} מ׳
          </span>
          <span className="tabular-nums">
            {(roomDimensions.width_m * roomDimensions.length_m).toFixed(1)} מ״ר
          </span>
        </div>
      )}
      <svg
        viewBox={`0 0 ${canvasW} ${canvasH}`}
        width={canvasW * 2}
        height={canvasH * 2}
        className={`mx-auto block h-auto w-auto max-w-full select-none ${compact ? "max-h-[240px]" : "max-h-[380px]"}`}
        role="img"
        aria-label="מפת ארונות הספרייה"
      >
        <defs>
          <pattern id="mob-map-grid" width="24" height="24" patternUnits="userSpaceOnUse">
            <path d="M 24 0 L 0 0 0 24" fill="none" stroke="currentColor" strokeOpacity="0.06" strokeWidth="1" />
          </pattern>
        </defs>
        <rect x="0" y="0" width={canvasW} height={canvasH} fill="url(#mob-map-grid)" />
        <rect
          x="4"
          y="4"
          width={canvasW - 8}
          height={canvasH - 8}
          rx="14"
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.18"
          strokeWidth="2"
        />

        {/* Entrance */}
        <g>
          <rect
            x={entranceCoords.x}
            y={entranceCoords.y}
            width={entranceCoords.w}
            height={entranceCoords.h}
            rx="6"
            fill="#10b981"
          />
          <text
            x={entranceCoords.tx}
            y={entranceCoords.ty}
            textAnchor="middle"
            fontSize="11"
            fontWeight="700"
            fill="#ffffff"
          >
            כניסה
          </text>
        </g>

        {displayCabinets.map((cab) => {
          const isHighlighted =
            (highlightedCabinetId && cab.sync_id === highlightedCabinetId) ||
            (highlightedCabinetCode && cab.code === highlightedCabinetCode);
          const isSecondary =
            !isHighlighted &&
            Boolean(
              (secondaryHighlightedCabinetId && cab.sync_id === secondaryHighlightedCabinetId) ||
              (secondaryHighlightedCabinetCode && cab.code === secondaryHighlightedCabinetCode)
            );
          const count = bookCountsByCabinet[cab.sync_id] ?? 0;
          const cx = cab.x + cab.width / 2;
          const cy = cab.y + cab.height / 2;
          const rot = cab.rotation || 0;

          return (
            <g
              key={cab.sync_id}
              transform={rot ? `rotate(${rot} ${cx} ${cy})` : undefined}
              onClick={() => onSelectCabinet?.(cab)}
              className={onSelectCabinet ? "cursor-pointer" : undefined}
            >
              {isHighlighted && (
                <rect
                  x={cab.x - 6}
                  y={cab.y - 6}
                  width={cab.width + 12}
                  height={cab.height + 12}
                  rx="12"
                  fill="none"
                  stroke="#ea580c"
                  strokeWidth="3"
                  strokeDasharray="6 4"
                />
              )}
              <rect
                x={cab.x}
                y={cab.y}
                width={cab.width}
                height={cab.height}
                rx="9"
                fill={isHighlighted ? "#ea580c" : isSecondary ? "var(--otzar-accent-soft)" : "var(--otzar-bg)"}
                stroke={isHighlighted ? "#9a3412" : isSecondary ? "#ea580c" : "var(--otzar-accent)"}
                strokeWidth={isHighlighted ? "2.5" : isSecondary ? "2.2" : "1.8"}
                strokeDasharray={isSecondary ? "5 3" : undefined}
              />
              <text
                x={cx}
                y={cy - 4}
                textAnchor="middle"
                fontSize={Math.min(18, Math.max(12, cab.height * 0.25))}
                fontWeight="800"
                fill={isHighlighted ? "#ffffff" : "var(--otzar-text)"}
              >
                {cab.code}
              </text>
              <text
                x={cx}
                y={cy + 14}
                textAnchor="middle"
                fontSize="10.5"
                fontWeight="500"
                fill={isHighlighted ? "#ffedd5" : "var(--otzar-text-muted)"}
              >
                {(cab.main_subject || `${cab.shelves_count} מדפים`).slice(0, 14)}
                {count > 0 ? ` (${count})` : ""}
              </text>
              {cab.height >= 70 && cab.width_cm && cab.depth_cm && (
                <text
                  x={cx}
                  y={cy + 26}
                  textAnchor="middle"
                  fontSize="9.5"
                  fontWeight="500"
                  fill={isHighlighted ? "#ffedd5" : "var(--otzar-text-muted)"}
                  opacity={0.85}
                >
                  {cab.width_cm}×{cab.depth_cm} ס״מ
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
};
