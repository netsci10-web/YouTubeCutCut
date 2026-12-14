import React, { useEffect, useRef, useState } from "react";
import { Play, Pause, Minimize2, Maximize2, Monitor, RotateCw, Volume2, Sparkles } from "lucide-react";

interface SyncStateData {
  videoId: string;
  startTime: number;
  endTime: number;
  loopActive: boolean;
  playbackSpeed: number;
  isPlaying: boolean;
  currentTime: number;
  playerVolume?: number;
  isMuted?: boolean;
  isRangeEnabled?: boolean;
  isEndSet?: boolean;
}

export function PopoutPlayerView() {
  const [videoId, setVideoId] = useState("");
  const [startTime, setStartTime] = useState(0);
  const [endTime, setEndTime] = useState(10);
  const [loopActive, setLoopActive] = useState(true);
  // 메인 창에서 "구간 기능"이 꺼져 있으면 보조창도 반복하지 않아야 함
  const [rangeEnabled, setRangeEnabled] = useState(true);
  const [playbackSpeed, setPlaybackSpeed] = useState(1.0);
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState("대기 중...");

  const playerRef = useRef<any>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const iframeReadyRef = useRef<boolean>(false);
  const loopIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const videoIdRef = useRef("");
  videoIdRef.current = videoId;

  // Initialize video settings from query parameters
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const vId = params.get("videoId") || "H6J_RZZqG9E";
    const sTime = parseFloat(params.get("startTime") || "0");
    const eTime = parseFloat(params.get("endTime") || "300");
    const speed = parseFloat(params.get("speed") || "1.0");

    setVideoId(vId);
    setStartTime(sTime);
    setEndTime(eTime);
    setPlaybackSpeed(speed);
  }, []);

  // Set up synchronization listener (both message and storage for ultra robustness)
  useEffect(() => {
    // 1. Direct message sync from opener tab/frame
    const handleMessage = (e: MessageEvent) => {
      // 유튜브 iframe이 보내는 문자열/null 메시지나 다른 출처의 메시지는 무시
      if (e.origin !== window.location.origin) return;
      if (!e.data || typeof e.data !== "object") return;
      const { action } = e.data;
      if (!action) return;

      setConnectionStatus("동기화 연결됨 🟢");

      if (action === "sync_state") {
        const state: SyncStateData = e.data;
        
        // Determine whether a completely different video is loaded
        const isVideoChanging = state.videoId && state.videoId !== videoIdRef.current;

        setStartTime(state.startTime);
        setEndTime(state.endTime);
        setLoopActive(state.loopActive);
        setRangeEnabled(state.isRangeEnabled !== false && state.isEndSet !== false);
        setPlaybackSpeed(state.playbackSpeed);
        
        if (isVideoChanging) {
          setVideoId(state.videoId);
          // Let the [videoId] useEffect load/cue the new video dynamically
        } else {
          // If it's the exact same video, just sync player states without destroying it
          if (playerRef.current && iframeReadyRef.current) {
            playerRef.current.setPlaybackRate(state.playbackSpeed);
            
            if (state.playerVolume !== undefined && typeof playerRef.current.setVolume === "function") {
              playerRef.current.setVolume(state.playerVolume);
            }
            if (state.isMuted !== undefined && typeof playerRef.current.unMute === "function") {
              if (state.isMuted) {
                playerRef.current.mute();
              } else {
                playerRef.current.unMute();
              }
            }

            // Pause/Play sync
            try {
              const currentState = playerRef.current.getPlayerState();
              if (state.isPlaying && currentState !== 1) {
                playerRef.current.playVideo();
              } else if (!state.isPlaying && currentState === 1) {
                playerRef.current.pauseVideo();
              }
            } catch (pErr) {}
          }
        }
      } else if (action === "seek") {
        const dest = parseFloat(e.data.currentTime);
        if (playerRef.current && iframeReadyRef.current && !isNaN(dest)) {
          playerRef.current.seekTo(dest, true);
          setCurrentTime(dest);
        }
      } else if (action === "play_pause") {
        if (playerRef.current && iframeReadyRef.current) {
          const state = playerRef.current.getPlayerState();
          if (state === 1) {
            playerRef.current.pauseVideo();
          } else {
            playerRef.current.playVideo();
          }
        }
      }
    };

    // 2. Cross-tab storage fallback sync
    const handleStorageEvent = (e: StorageEvent) => {
      if (e.key === "yt_loop_sync" && e.newValue) {
        try {
          const { action, data } = JSON.parse(e.newValue);
          setConnectionStatus("스토리지 동기화 중 🟢");

          if (action === "sync_state") {
            const isVideoChanging = data.videoId && data.videoId !== videoIdRef.current;
            setStartTime(data.startTime);
            setEndTime(data.endTime);
            setLoopActive(data.loopActive);
            setRangeEnabled(data.isRangeEnabled !== false && data.isEndSet !== false);
            setPlaybackSpeed(data.playbackSpeed);
            
            if (isVideoChanging) {
              setVideoId(data.videoId);
            } else {
              if (playerRef.current && iframeReadyRef.current) {
                playerRef.current.setPlaybackRate(data.playbackSpeed);
                if (data.isPlaying) playerRef.current.playVideo();
                else playerRef.current.pauseVideo();
              }
            }
          } else if (action === "seek") {
            if (playerRef.current && iframeReadyRef.current) {
              playerRef.current.seekTo(data.currentTime, true);
              setCurrentTime(data.currentTime);
            }
          }
        } catch (e) {}
      }
    };

    window.addEventListener("message", handleMessage);
    window.addEventListener("storage", handleStorageEvent);

    // Alert initiator opener that the popup has loaded successfully
    if (window.opener) {
      window.opener.postMessage({ status: "popout_ready" }, window.location.origin);
    }

    // 창이 실제로 닫힐 때만 메인 창에 알림
    // (기존에는 이 정리 함수가 영상이 바뀔 때마다 실행되어, 영상 전환만으로 메인 창이 "보조창 닫힘"으로 처리됐음)
    const notifyClosed = () => {
      if (window.opener && !window.opener.closed) {
        window.opener.postMessage({ action: "popout_closed" }, window.location.origin);
      }
    };
    window.addEventListener("pagehide", notifyClosed);

    return () => {
      window.removeEventListener("message", handleMessage);
      window.removeEventListener("storage", handleStorageEvent);
      window.removeEventListener("pagehide", notifyClosed);
    };
  }, []);

  // Load Youtube Iframe API script inside popup context
  useEffect(() => {
    if (!videoId) return;

    // VERY IMPORTANT: If player already exists and is ready, load/cue the new video dynamically
    // rather than tearing down and rebuilding the whole iframe components!
    if (playerRef.current && iframeReadyRef.current) {
      try {
        if (typeof playerRef.current.loadVideoById === "function") {
          // If parent is playing, load and play immediately. Otherwise cue.
          if (isPlaying) {
            playerRef.current.loadVideoById({
              videoId: videoId,
              startSeconds: startTime
            });
          } else {
            playerRef.current.cueVideoById({
              videoId: videoId,
              startSeconds: startTime
            });
          }
          if (typeof playerRef.current.setPlaybackRate === "function") {
            playerRef.current.setPlaybackRate(playbackSpeed);
          }
          return; // Skip destroying and rebuilding iframe layout!
        }
      } catch (err) {
        console.warn("Failed dynamic loading, falling back to clean recreation:", err);
      }
    }

    // Otherwise, clean initialize the player
    if (playerRef.current) {
      try {
        playerRef.current.destroy();
      } catch (e) {}
      playerRef.current = null;
    }
    iframeReadyRef.current = false;

    // Initialize player
    const initPlayer = () => {
      if (!(window as any).YT) return;
      playerRef.current = new (window as any).YT.Player("youtube-popout-frame", {
        videoId: videoId,
        playerVars: {
          autoplay: 1,
          controls: 0, // borderless clean cinematic viewport
          rel: 0,
          modestbranding: 1,
          playsinline: 1,
        },
        events: {
          onReady: (event: any) => {
            iframeReadyRef.current = true;
            event.target.setPlaybackRate(playbackSpeed);
            
            // 항상 오토플레이를 구현하기 위해 우선 mute한 다음 플레이 및 탐색(seekTo) 시그널을 강제로 보내고,
            // 그 뒤 즉각적인 일시정지(pauseVideo) 및 unmute를 실행하여 비디오를 활성화 & 대기 상태로 맞춥니다.
            try {
              event.target.mute();
              event.target.seekTo(startTime, true);
              event.target.playVideo();
            } catch (e) {}

            setTimeout(() => {
              try {
                if (event.target) {
                  if (typeof event.target.pauseVideo === "function") {
                    event.target.pauseVideo();
                  }
                  if (typeof event.target.seekTo === "function") {
                    event.target.seekTo(startTime, true);
                  }
                  if (typeof event.target.unMute === "function") {
                    event.target.unMute();
                  }
                }
              } catch (e) {}
              setIsPlaying(false);
            }, 350);
          },
          onStateChange: (event: any) => {
            if (event.data === 1) setIsPlaying(true);
            else setIsPlaying(false);
          },
        },
      });
    };

    if (!(window as any).YT) {
      const tag = document.createElement("script");
      tag.src = "https://www.youtube.com/iframe_api";
      const firstScriptTag = document.getElementsByTagName("script")[0];
      firstScriptTag?.parentNode?.insertBefore(tag, firstScriptTag);
      (window as any).onYouTubeIframeAPIReady = initPlayer;
    } else {
      initPlayer();
    }
  }, [videoId]);

  // Setup separate loop intervals inside the popup for maximum responsive timing accuracy
  useEffect(() => {
    if (loopIntervalRef.current) clearInterval(loopIntervalRef.current);

    loopIntervalRef.current = setInterval(() => {
      if (!playerRef.current || !iframeReadyRef.current) return;
      try {
        const time = playerRef.current.getCurrentTime();
        if (typeof time === "number" && !isNaN(time)) {
          setCurrentTime(time);

          // 부모(opener)창에 실시간 재생 시간 및 상태 넘기기
          if (window.opener && !window.opener.closed) {
            try {
              const playerState = playerRef.current.getPlayerState();
              const currentIsPlaying = (playerState === 1); // 1 = PLAYING
              window.opener.postMessage({
                action: "popout_time_update",
                currentTime: time,
                isPlaying: currentIsPlaying
              }, window.location.origin);
            } catch (err) {}
          }

          if (loopActive && rangeEnabled && time >= endTime) {
            playerRef.current.seekTo(startTime, true);
            setCurrentTime(startTime);
          }
        }
      } catch (err) {}
    }, 60);

    return () => {
      if (loopIntervalRef.current) clearInterval(loopIntervalRef.current);
    };
  }, [startTime, endTime, loopActive, rangeEnabled]);

  // Robustly force playback rate sync inside the popout player instance on speed updates
  useEffect(() => {
    if (playerRef.current && iframeReadyRef.current && typeof playerRef.current.setPlaybackRate === "function") {
      try {
        playerRef.current.setPlaybackRate(playbackSpeed);
      } catch (e) {}
    }
  }, [playbackSpeed]);

  // Request fullscreen toggle on the container element
  const toggleFullscreen = () => {
    if (!containerRef.current) return;

    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().then(() => {
        setIsFullscreen(true);
      }).catch((err) => {
        alert("전체화면 전환 중 오류가 발생했습니다: " + err.message);
      });
    } else {
      document.exitFullscreen().then(() => {
        setIsFullscreen(false);
      });
    }
  };

  // Adjust fullscreen listener for Esc clicks
  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", handleFullscreenChange);
  }, []);

  const formatTime = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const secs = Math.floor(sec % 60);
    const ms = Math.floor((sec % 1) * 10);
    return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}.${ms}`;
  };

  return (
    <div
      ref={containerRef}
      className="fixed inset-0 bg-black text-white flex flex-col justify-between select-none overflow-hidden font-sans"
      id="popout-viewport-root"
    >
      {/* 1. Header hud overlay (auto-hides in pure presentation or styled beautifully) */}
      <div className="absolute top-0 left-0 right-0 z-50 bg-gradient-to-b from-black/85 via-black/40 to-transparent p-4 flex items-center justify-between pointer-events-none">
        <div className="flex items-center gap-2 pointer-events-auto">
          <div className="w-8 h-8 rounded-lg bg-indigo-600 flex items-center justify-center animate-pulse">
            <Monitor className="w-4.5 h-4.5 text-white" />
          </div>
          <div>
            <h2 className="text-xs font-bold font-display tracking-tight text-white flex items-center gap-1.5">
              분리형 보조 플레이어 윈도우
              <span className="text-[9px] bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 px-1.5 py-0.5 rounded-full font-mono">
                {connectionStatus}
              </span>
            </h2>
            <p className="text-[9px] text-slate-300">이 창을 서브 모니터로 드래그한 다음 전체화면을 켜세요.</p>
          </div>
        </div>

        <div className="flex items-center gap-2 pointer-events-auto">
          <button
            onClick={toggleFullscreen}
            type="button"
            className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold px-3.5 py-1.5 rounded-lg border border-indigo-400/20 text-white transition-all shadow-md shadow-indigo-600/10"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            {isFullscreen ? "전체화면 종료 (Esc)" : "보조모니터 전체화면 켜기"}
          </button>
        </div>
      </div>

      {/* 2. Absolute Centered Cinematic Iframe Container (Full screen) */}
      <div className="w-full h-full flex items-center justify-center bg-black relative" id="popout-frame-container">
        <div id="youtube-popout-frame" className="w-full h-full pointer-events-none" />
        
        {/* Double click trigger layer for fullscreen convenience */}
        <div 
          className="absolute inset-0 z-10 cursor-pointer" 
          onDoubleClick={toggleFullscreen}
          title="더블 클릭 시 전체화면으로 전환합니다."
        />
      </div>

      {/* 3. Bottom HUD stats layer (Transparent clean look) */}
      <div className="absolute bottom-0 left-0 right-0 z-50 bg-gradient-to-t from-black/90 via-black/45 to-transparent p-4 flex flex-col sm:flex-row justify-between items-center gap-2 border-t border-white/5 pointer-events-none text-xs font-mono text-slate-300">
        <div className="flex items-center gap-4">
          <span>현재 시점: <strong className="text-sky-300 font-bold text-sm">{formatTime(currentTime)}</strong></span>
          <span className="text-slate-500">|</span>
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-500" />
            구간 시작 A: <strong className="text-emerald-400">{formatTime(startTime)}</strong>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-rose-500" />
            구간 종료 B: <strong className="text-rose-400">{formatTime(endTime)}</strong>
          </span>
        </div>

        <div className="flex items-center gap-3">
          <span className="bg-slate-900/80 px-2 py-0.5 rounded border border-white/10 text-[10px]">
             반복 설정: <strong className="text-indigo-450">{loopActive && rangeEnabled ? 'ON' : 'OFF'}</strong>
          </span>
          <span className="bg-slate-900/80 px-2 py-0.5 rounded border border-white/10 text-[10px]">
             학습속도: <strong className="text-amber-450">{playbackSpeed.toFixed(2)}x</strong>
          </span>
        </div>
      </div>

    </div>
  );
}
