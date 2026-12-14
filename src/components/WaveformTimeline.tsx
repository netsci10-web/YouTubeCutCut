import React, { useRef, useEffect, useState, useMemo } from "react";

const BAR_COUNT = 160;
// 문장 길이 정보가 없을 때 한 문장이 이어진다고 보는 최대 시간(초)
const MAX_ASSUMED_SUBTITLE_SEC = 6;

// 자막 타이밍으로 "말소리 밀도" 막대를 계산합니다.
// 각 막대(시간 칸)마다 그 칸에서 말한 글자 수/초를 구해 0~1로 정규화합니다.
// 실제 소리 크기가 아니라, 실제로 말하는 시간대와 말의 빠르기를 나타냅니다.
function buildSpeechBars(
  subs: { start: number; text: string; dur?: number }[],
  duration: number
): number[] {
  if (!subs.length || duration <= 0) return [];
  const bucket = duration / BAR_COUNT;
  const charsPerBar = new Array(BAR_COUNT).fill(0);

  subs.forEach((sub, i) => {
    const next = subs[i + 1]?.start;
    let end = sub.dur !== undefined ? sub.start + sub.dur : sub.start + MAX_ASSUMED_SUBTITLE_SEC;
    if (next !== undefined && next > sub.start) end = Math.min(end, next);
    end = Math.min(end, duration);
    const start = Math.max(0, sub.start);
    if (end <= start) return;

    const chars = sub.text.replace(/\s+/g, "").length || 1;
    const charsPerSec = chars / (end - start);
    const first = Math.floor(start / bucket);
    const last = Math.min(BAR_COUNT - 1, Math.floor((end - 1e-6) / bucket));
    for (let b = first; b <= last; b++) {
      const overlap = Math.min(end, (b + 1) * bucket) - Math.max(start, b * bucket);
      if (overlap > 0) charsPerBar[b] += charsPerSec * overlap;
    }
  });

  // 칸당 글자 수 → 초당 글자 수(밀도), 상위값(95백분위) 기준 정규화로 튀는 값에 덜 민감하게
  const density = charsPerBar.map((c) => c / bucket);
  const sorted = density.filter((d) => d > 0).sort((a, b) => a - b);
  if (!sorted.length) return [];
  const ref = sorted[Math.floor(sorted.length * 0.95)] || sorted[sorted.length - 1];
  return density.map((d) => (d > 0 ? Math.min(1, d / ref) : 0));
}

interface WaveformTimelineProps {
  duration: number;
  currentTime: number;
  startTime: number;
  endTime: number;
  onChangeStart: (val: number) => void;
  onChangeEnd: (val: number) => void;
  onSeek: (val: number) => void;
  videoId: string;
  isStartSet?: boolean;
  isEndSet?: boolean;
  isRangeEnabled?: boolean;
  subtitles?: { start: number; text: string; dur?: number }[];
  isLoadingSubtitles?: boolean;
  onRequestSubtitles?: () => void;
}

export function WaveformTimeline({
  duration,
  currentTime,
  startTime,
  endTime,
  onChangeStart,
  onChangeEnd,
  onSeek,
  videoId,
  isStartSet = true,
  isEndSet = true,
  isRangeEnabled = true,
  subtitles = [],
  isLoadingSubtitles = false,
  onRequestSubtitles,
}: WaveformTimelineProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [dragTarget, setDragTarget] = useState<"start" | "end" | "seek" | null>(null);
  // 영상 ID로 만든 난수 "가짜 파형" 대신, 자막 타이밍 기반 말소리 막대 (자막이 없으면 빈 배열 → 단순 타임라인)
  const waves = useMemo(() => buildSpeechBars(subtitles, duration), [subtitles, duration]);
  const hasSpeechBars = waves.length > 0;

  // Convert client coordinate to seconds
  const getSecondsFromEvent = (e: React.MouseEvent | MouseEvent): number => {
    if (!containerRef.current || duration <= 0) return 0;
    const rect = containerRef.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(e.clientX - rect.left, rect.width));
    return (x / rect.width) * duration;
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    if (!containerRef.current || duration <= 0) return;
    const rect = containerRef.current.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const totalWidth = rect.width;

    const clickPct = clickX / totalWidth;
    const clickSeconds = clickPct * duration;

    const startPct = startTime / duration;
    const endPct = endTime / duration;

    const startX = startPct * totalWidth;
    const endX = endPct * totalWidth;

    // Check handle tolerance (12px on either side)
    const tolerance = 12;
    if (Math.abs(clickX - startX) <= tolerance) {
      setDragTarget("start");
    } else if (Math.abs(clickX - endX) <= tolerance) {
      setDragTarget("end");
    } else {
      setDragTarget("seek");
      onSeek(clickSeconds);
    }

    e.preventDefault();
  };

  useEffect(() => {
    if (dragTarget === null) return;

    const handleMouseMove = (e: MouseEvent) => {
      const seconds = getSecondsFromEvent(e);
      if (dragTarget === "start") {
        // Clamp A so it cannot exceed B (keep 0.1s minimum gap)
        const val = Math.max(0, Math.min(seconds, endTime - 0.2));
        onChangeStart(val);
      } else if (dragTarget === "end") {
        // Clamp B so it cannot go below A (keep 0.1s minimum gap)
        const val = Math.max(startTime + 0.2, Math.min(seconds, duration));
        onChangeEnd(val);
      } else if (dragTarget === "seek") {
        onSeek(Math.max(0, Math.min(seconds, duration)));
      }
    };

    const handleMouseUp = () => {
      setDragTarget(null);
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [dragTarget, startTime, endTime, duration, onChangeStart, onChangeEnd, onSeek]);

  // Format second timestamps nicely (MM:SS)
  const formatTime = (sec: number) => {
    const s = Math.max(0, sec);
    const mins = Math.floor(s / 60);
    const secs = Math.floor(s % 60);
    const ms = Math.floor((s % 1) * 10);
    return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}.${ms}`;
  };

  const startPct = duration > 0 ? (startTime / duration) * 100 : 0;
  const endPct = duration > 0 ? (endTime / duration) * 100 : 100;
  const currentPct = duration > 0 ? (currentTime / duration) * 100 : 0;

  return (
    <div className="w-full select-none mt-2">
      {/* Visual coordinates metadata */}
      <div className={`flex items-center text-xs text-slate-400 font-mono mb-2 px-1 gap-4 flex-wrap sm:flex-nowrap ${isRangeEnabled ? "justify-between" : "justify-center"}`}>
        {/* 시작지점 (A)와 미세조정 */}
        {isRangeEnabled && (
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={(e) => {
                e.stopPropagation();
                onChangeStart(Math.max(0, Math.min(currentTime, endTime - 0.2)));
              }}
              type="button"
              title="현재 재생 위치를 시작지점(A)으로 지정 [단축키: Q]"
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-905 hover:bg-emerald-500/10 active:scale-95 border border-slate-800 hover:border-emerald-500/30 text-slate-300 transition-all cursor-pointer font-sans h-9"
            >
              <span className={`w-2 h-2 rounded-full ring-2 ring-emerald-950 inline-block ${isStartSet ? "bg-emerald-500" : "bg-slate-600 animate-pulse"}`}></span>
              <span className="text-slate-300 font-semibold text-xs text-[11px]">시작지점 (A):</span>
              <strong className={`font-mono text-xs ${isStartSet ? "text-emerald-400" : "text-slate-550"} text-[11px]`}>
                {isStartSet ? formatTime(startTime) : "지정하기"}
              </strong>
            </button>
            
            <div className="flex items-center gap-1">
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onChangeStart(Math.max(0, startTime - 1));
                }}
                type="button"
                className="px-2 py-1.5 text-[10.5px] font-bold bg-slate-900 border border-slate-800 hover:bg-slate-800 rounded-xl text-slate-300 font-mono h-9 transition-colors flex items-center justify-center cursor-pointer select-none"
                title="시작 시점 1초 앞으로 당기기"
              >
                -1s
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onChangeStart(Math.min(endTime - 0.2, startTime + 1));
                }}
                type="button"
                className="px-2 py-1.5 text-[10.5px] font-bold bg-slate-900 border border-slate-800 hover:bg-slate-800 rounded-xl text-slate-300 font-mono h-9 transition-colors flex items-center justify-center cursor-pointer select-none"
                title="시작 시점 1초 뒤로 미루기"
              >
                +1s
              </button>
            </div>
          </div>
        )}

        <span className="text-slate-400 font-sans text-xs bg-slate-950/40 border border-slate-900 px-3 py-1.5 rounded-xl h-9 flex items-center shrink-0">
          현재: <strong className="text-sky-300 font-mono font-bold ml-1">{formatTime(currentTime)}</strong>
        </span>

        {/* 종료지점 (B)와 미세조정 */}
        {isRangeEnabled && (
          <div className="flex items-center gap-1.5 shrink-0">
            <div className="flex items-center gap-1">
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onChangeEnd(Math.max(startTime + 0.2, endTime - 1));
                }}
                type="button"
                className="px-2 py-1.5 text-[10.5px] font-bold bg-slate-900 border border-slate-800 hover:bg-slate-800 rounded-xl text-slate-300 font-mono h-9 transition-colors flex items-center justify-center cursor-pointer select-none"
                title="종료 시점 1초 앞으로 당기기"
              >
                -1s
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onChangeEnd(Math.min(duration, endTime + 1));
                }}
                type="button"
                className="px-2 py-1.5 text-[10.5px] font-bold bg-slate-900 border border-slate-800 hover:bg-slate-800 rounded-xl text-slate-300 font-mono h-9 transition-colors flex items-center justify-center cursor-pointer select-none"
                title="종료 시점 1초 뒤로 미루기"
              >
                +1s
              </button>
            </div>

            <button
              onClick={(e) => {
                e.stopPropagation();
                onChangeEnd(Math.max(startTime + 0.2, Math.min(currentTime, duration)));
              }}
              type="button"
              title="현재 재생 위치를 종료지점(B)으로 지정 [단축키: W]"
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-905 hover:bg-rose-500/10 active:scale-95 border border-slate-800 hover:border-rose-500/30 text-slate-300 transition-all cursor-pointer font-sans h-9"
            >
              <span className="text-slate-300 font-semibold text-xs text-[11px]">종료지점 (B):</span>
              <strong className={`font-mono text-xs ${isEndSet ? "text-rose-400" : "text-slate-550"} text-[11px]`}>
                {isEndSet ? formatTime(endTime) : "지정하기"}
              </strong>
              <span className={`w-2 h-2 rounded-full ring-2 ring-rose-950 inline-block ${isEndSet ? "bg-rose-500" : "bg-slate-600 animate-pulse"}`}></span>
            </button>
          </div>
        )}
      </div>

      <div
        ref={containerRef}
        onMouseDown={handleMouseDown}
        className="relative h-10 w-full bg-slate-900 border border-slate-800 rounded-xl overflow-hidden cursor-pointer"
        id="waveform-area"
      >
        {/* Shaded loop region background */}
        {isRangeEnabled && isStartSet && isEndSet && (
          <div
            className="absolute h-full bg-slate-800/40 border-x border-slate-700/50"
            style={{
              left: `${startPct}%`,
              width: `${endPct - startPct}%`,
            }}
          />
        )}

        {/* Shaded non-loop inactive regions */}
        {isRangeEnabled && isStartSet && (
          <div
            className="absolute h-full left-0 top-0 bg-slate-950/60"
            style={{ width: `${startPct}%` }}
          />
        )}
        {isRangeEnabled && isEndSet && (
          <div
            className="absolute h-full right-0 top-0 bg-slate-950/60"
            style={{ left: `${endPct}%` }}
          />
        )}

        {/* Realistic procedural audio waveform bars */}
        {/* 말소리 막대: 재생선·A/B 핸들과 같은 좌표(전체 폭 %)로 배치해 위치가 정확히 일치 */}
        <div className="absolute inset-x-0 inset-y-1.5 pointer-events-none">
          {!hasSpeechBars && (
            <div className="absolute left-0 right-0 top-1/2 -translate-y-1/2 h-[3px] bg-slate-700/60 rounded-full" />
          )}
          {waves.map((height, idx) => {
            const barPct = ((idx + 0.5) / waves.length) * 100; // 막대 중앙의 시간 위치
            const effectiveStartPct = isStartSet ? startPct : 0;
            const effectiveEndPct = isEndSet ? endPct : 100;
            const isInsideSelection = !isRangeEnabled || (barPct >= effectiveStartPct && barPct <= effectiveEndPct);
            const isPassedPlayhead = barPct <= currentPct;

            let barColor = "bg-slate-700 opacity-40";
            if (isInsideSelection) {
              barColor = isPassedPlayhead ? "bg-amber-400 opacity-90" : "bg-teal-500 opacity-60";
            } else if (isPassedPlayhead) {
              barColor = "bg-slate-500 opacity-50";
            }

            if (height <= 0) return null; // 말하지 않는 구간은 비워 둠
            return (
              <div
                key={idx}
                className={`absolute top-1/2 -translate-y-1/2 rounded-sm transition-colors duration-150 ${barColor}`}
                style={{
                  left: `calc(${(idx / waves.length) * 100}% + 0.5px)`,
                  width: `calc(${100 / waves.length}% - 1px)`,
                  height: `${(0.15 + height * 0.85) * 100}%`,
                }}
              />
            );
          })}
        </div>

        {/* Live playhead pointer vertical line */}
        <div
          className="absolute top-0 bottom-0 w-[2px] bg-sky-400 shadow-[0_0_8px_#38bdf8] pointer-events-none transition-all duration-75"
          style={{ left: `${currentPct}%` }}
        >
          <div className="absolute top-0 -left-1 w-2.5 h-2.5 rounded-full bg-sky-400 border border-slate-900" />
        </div>

        {/* Draggable Handle A Line & Ribbon */}
        {isStartSet && isRangeEnabled && (
          <div
            className="absolute top-0 bottom-0 w-[2px] bg-emerald-500 cursor-ew-resize group"
            style={{ left: `${startPct}%` }}
          >
            <div className="absolute -top-1 -left-2.5 w-6 h-6 flex items-center justify-center bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-[10px] rounded-full shadow-[0_2px_5px_rgba(0,0,0,0.5)] border-2 border-slate-900 leading-none">
              A
            </div>
            <div className="absolute bottom-1 -left-1.5 w-3 h-3 bg-emerald-500 border border-slate-900 transform rotate-45" />
          </div>
        )}

        {/* Draggable Handle B Line & Ribbon */}
        {isEndSet && isRangeEnabled && (
          <div
            className="absolute top-0 bottom-0 w-[2px] bg-rose-500 cursor-ew-resize group"
            style={{ left: `${endPct}%` }}
          >
            <div className="absolute -top-1 -left-2.5 w-6 h-6 flex items-center justify-center bg-rose-500 hover:bg-rose-400 text-slate-950 font-extrabold text-[10px] rounded-full shadow-[0_2px_5px_rgba(0,0,0,0.5)] border-2 border-slate-900 leading-none">
              B
            </div>
            <div className="absolute bottom-1 -left-1.5 w-3 h-3 bg-rose-500 border border-slate-900 transform rotate-45" />
          </div>
        )}
      </div>

      {/* Helpful duration coordinates helper footer */}
      <div className="flex justify-between text-[11px] text-slate-500 font-mono mt-1 px-1">
        <span>00:00.0</span>
        {videoId && (
          hasSpeechBars ? (
            <span className="text-[10px] font-sans text-slate-500" title="실제 소리 크기가 아니라, 자막 기준으로 말하는 시간대와 말의 빠르기를 표시합니다.">
              막대 = 자막 기준 말소리 구간
            </span>
          ) : (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onRequestSubtitles?.(); }}
              disabled={isLoadingSubtitles || !onRequestSubtitles}
              className="text-[10px] font-sans text-indigo-400 hover:text-indigo-300 disabled:text-slate-600 cursor-pointer"
              title="자막을 불러오면 말하는 구간이 막대로 표시됩니다."
            >
              {isLoadingSubtitles ? "자막 불러오는 중..." : "자막 불러와서 말소리 구간 표시"}
            </button>
          )
        )}
        {isRangeEnabled ? (
          <span className="text-amber-500 font-medium">
            선택 구간 간격: {isStartSet && isEndSet ? formatTime(endTime - startTime) : "미지정"}
          </span>
        ) : (
          <span className="text-slate-600/80 italic font-sans text-[10px]">구간 재생 꺼짐</span>
        )}
        <span>{formatTime(duration)}</span>
      </div>
    </div>
  );
}
