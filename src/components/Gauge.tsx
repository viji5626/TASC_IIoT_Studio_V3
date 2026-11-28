import React, { useState, useEffect, useRef } from 'react';
import { getResolvedZones, getZoneForValue, PanelColorZone } from '../utils/gaugeThresholds';

interface GaugeProps {
  value: number;
  min: number;
  max: number;
  unit: string;
  color1?: string;
  color2?: string;
  color3?: string;
  colorZones?: Array<{ color: string; label?: string }>;
  thresholds?: number[];
  precision?: number | string;
  lowThreshold?: number;
  highThreshold?: number;
  hideText?: boolean;
  fontSize?: number | string;
  showActiveZoneName?: boolean;
}

const Gauge: React.FC<GaugeProps> = ({ 
  value, 
  min, 
  max, 
  unit, 
  color1 = '#38bdf8', 
  color2 = '#10b981', 
  color3 = '#f43f5e',
  colorZones,
  thresholds,
  precision = 2,
  lowThreshold,
  highThreshold,
  hideText = false,
  fontSize,
  showActiveZoneName
}) => {
  const radius = 38;
  const strokeWidth = 7;
  const parsedMin = typeof min === 'number' ? min : parseFloat(String(min));
  const safeMin = Number.isFinite(parsedMin) ? parsedMin : 0;
  const parsedMax = typeof max === 'number' ? max : parseFloat(String(max));
  const resolvedMaxCandidate = Number.isFinite(parsedMax) ? parsedMax : safeMin + 100;
  const safeMax = resolvedMaxCandidate > safeMin ? resolvedMaxCandidate : safeMin + 1;

  const isBlankVal = value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
  const parsedValue = isBlankVal ? NaN : Number(value);
  const targetNumValue = Number.isFinite(parsedValue) ? parsedValue : safeMin;

  const [displayValue, setDisplayValue] = useState<number>(targetNumValue);
  const displayValueRef = useRef<number>(targetNumValue);
  const requestRef = useRef<number>();

  useEffect(() => {
    const startValue = Number.isFinite(displayValueRef.current) ? displayValueRef.current : safeMin;
    const targetValue = targetNumValue;
    
    if (Math.abs(startValue - targetValue) < 0.001) {
      displayValueRef.current = targetValue;
      setDisplayValue(targetValue);
      return;
    }

    const duration = 500; // ms transition duration
    const startTime = performance.now();

    const animate = (currentTime: number) => {
      const elapsed = currentTime - startTime;
      const progress = Math.min(elapsed / duration, 1);
      // Smooth cubic ease out
      const easeProgress = 1 - Math.pow(1 - progress, 3);
      const currentValue = startValue + (targetValue - startValue) * easeProgress;

      displayValueRef.current = currentValue;
      setDisplayValue(currentValue);

      if (progress < 1) {
        requestRef.current = requestAnimationFrame(animate);
      } else {
        displayValueRef.current = targetValue;
        setDisplayValue(targetValue);
      }
    };

    requestRef.current = requestAnimationFrame(animate);

    return () => {
      if (requestRef.current) {
        cancelAnimationFrame(requestRef.current);
      }
    };
  }, [targetNumValue, safeMin]);

  const safeDisplayVal = Number.isFinite(displayValue) ? displayValue : safeMin;
  const normalizedValue = Math.min(Math.max(safeDisplayVal, safeMin), safeMax);
  const range = safeMax - safeMin || 1;
  
  const resolved = getResolvedZones({
    payloadMin: safeMin,
    payloadMax: safeMax,
    lowThreshold,
    highThreshold,
    firstColor: color1,
    secondColor: color2,
    thirdColor: color3,
    colorZones,
    thresholds
  });

  const matched = getZoneForValue(normalizedValue, resolved);
  const currentColor = matched.zone.color;

  const percentage = Math.max(0, Math.min(100, ((normalizedValue - safeMin) / range) * 100));
  
  // Angle bounds from -180 deg to 0 deg
  const startAngle = -180;
  const endAngle = 0;
  const angle = startAngle + (percentage / 100) * (endAngle - startAngle);

  const angleFromVal = (val: number) => {
    const pct = Math.max(0, Math.min(100, ((val - safeMin) / range) * 100));
    return startAngle + (pct / 100) * (endAngle - startAngle);
  };

  const polarToCartesian = (centerX: number, centerY: number, radius: number, angleInDegrees: number) => {
    const angleInRadians = (angleInDegrees * Math.PI) / 180.0;
    return {
      x: centerX + radius * Math.cos(angleInRadians),
      y: centerY + radius * Math.sin(angleInRadians),
    };
  };

  const describeArc = (x: number, y: number, radius: number, startAng: number, endAng: number) => {
    if (Math.abs(endAng - startAng) < 0.1) return '';
    const start = polarToCartesian(x, y, radius, endAng);
    const end = polarToCartesian(x, y, radius, startAng);
    const largeArcFlag = endAng - startAng <= 180 ? '0' : '1';
    return `M ${start.x} ${start.y} A ${radius} ${radius} 0 ${largeArcFlag} 0 ${end.x} ${end.y}`;
  };

  const trackPath = describeArc(50, 48, radius, -180, 0);

  // Generate segment paths for all resolved zones
  const zoneSegmentPaths = resolved.zones.map((zone, idx) => {
    const startVal = idx === 0 ? safeMin : resolved.thresholds[idx - 1];
    const endVal = idx === resolved.zones.length - 1 ? safeMax : resolved.thresholds[idx];
    const startAng = angleFromVal(startVal);
    const endAng = angleFromVal(endVal);
    const path = describeArc(50, 48, radius, startAng, endAng);
    const isFirst = idx === 0;
    const isLast = idx === resolved.zones.length - 1;
    return { path, color: zone.color, isFirst, isLast };
  });

  const activePath = describeArc(50, 48, radius, -180, angle);
  const needlePos = polarToCartesian(50, 48, radius - 4, angle);

  return (
    <div className="relative w-full h-full flex flex-col items-center justify-center p-0.5 overflow-hidden">
      <svg viewBox="0 0 100 58" className="w-full h-auto max-h-[80%] max-w-full drop-shadow-md overflow-visible">

        {/* Outer Background Track */}
        <path d={trackPath} fill="none" stroke="#1e293b" strokeWidth={strokeWidth} strokeLinecap="round" />

        {/* Segment Tracks with Subtle Color Tinting for all zones */}
        {zoneSegmentPaths.map((seg, i) =>
          seg.path ? (
            <path
              key={i}
              d={seg.path}
              fill="none"
              stroke={seg.color}
              strokeWidth={strokeWidth}
              strokeOpacity="0.25"
              strokeLinecap={seg.isFirst || seg.isLast ? 'round' : undefined}
            />
          ) : null
        )}

        {/* Active Arc with Smooth Animation & Dynamic Color */}
        <path 
          d={activePath} 
          fill="none" 
          stroke={currentColor} 
          strokeWidth={strokeWidth} 
          strokeLinecap="round" 
          style={{ filter: `drop-shadow(0 0 4px ${currentColor}88)` }}
        />

        {/* Needle Line */}
        <line 
          x1="50" y1="48" 
          x2={needlePos.x} 
          y2={needlePos.y}
          stroke="#ffffff" 
          strokeWidth="2.5" 
          strokeLinecap="round"
        />

        {/* Needle Base Circle */}
        <circle cx="50" cy="48" r="4" fill="#ffffff" className="drop-shadow-sm" />
        <circle cx="50" cy="48" r="2" fill={currentColor} />

        {/* Min / Max Labels */}
        <text x="10" y="56" fill="#64748b" fontSize="6" fontWeight="bold" textAnchor="middle">{safeMin}</text>
        <text x="90" y="56" fill="#64748b" fontSize="6" fontWeight="bold" textAnchor="middle">{safeMax}</text>
      </svg>

      {!hideText && (
        <div className="mt-[-4px] text-center flex items-baseline justify-center space-x-1 shrink-0">
          {(() => {
            let formattedStr = String(safeDisplayVal);
            if (String(precision).toLowerCase() !== 'none') {
              const p = typeof precision === 'number' ? precision : parseInt(String(precision));
              if (!isNaN(p)) {
                const clamped = Math.max(0, Math.min(12, p));
                formattedStr = safeDisplayVal.toFixed(clamped);
              }
            }
            return (
              <span 
                className="font-bold tracking-tight text-white digital-font"
                style={{ fontSize: fontSize ? (typeof fontSize === 'number' ? `${fontSize}px` : `${parseInt(String(fontSize))}px`) : undefined }}
              >
                {formattedStr}
              </span>
            );
          })()}
          {unit && (
            <span 
              className="text-sky-400 font-semibold"
              style={{ fontSize: fontSize ? `${Math.max(10, Math.round((parseInt(String(fontSize)) || 18) * 0.55))}px` : undefined }}
            >
              {unit}
            </span>
          )}
        </div>
      )}

      {showActiveZoneName && matched?.zone?.label && (
        <div className="mt-0.5 flex justify-center items-center shrink-0 select-none">
          <span
            className="px-2 py-0.5 rounded-full text-[8.5px] font-mono font-bold tracking-wider uppercase border shadow-sm transition-all duration-300"
            style={{
              backgroundColor: `${currentColor}20`,
              borderColor: `${currentColor}60`,
              color: currentColor
            }}
          >
            {matched.zone.label}
          </span>
        </div>
      )}
    </div>
  );
};

export default React.memo(Gauge);
