import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Download,
  Maximize2,
  Minimize2,
  Music,
  Pause,
  Play,
  Volume2,
  VolumeX,
} from "lucide-react";
import { formatTrainingMediaTime } from "@/lib/training-rules";

interface TrainingMediaPlayerProps {
  kind: "video" | "audio";
  src: string;
  title: string;
  mimeType: string;
  fileName: string;
  onDownload: () => void;
}

const SPEED_OPTIONS = [1, 1.25, 1.5, 2] as const;

export function TrainingMediaPlayer({
  kind,
  src,
  title,
  mimeType,
  fileName,
  onDownload,
}: TrainingMediaPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mediaRef = useRef<HTMLMediaElement | null>(null);

  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);

  useEffect(() => {
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setMediaError(null);
  }, [src]);

  useEffect(() => {
    const onFsChange = () => {
      const active =
        typeof document !== "undefined" && document.fullscreenElement === containerRef.current;
      setIsFullscreen(active);
    };
    if (typeof document !== "undefined") {
      document.addEventListener("fullscreenchange", onFsChange);
      return () => document.removeEventListener("fullscreenchange", onFsChange);
    }
    return undefined;
  }, []);

  const togglePlay = async () => {
    const el = mediaRef.current;
    if (!el) return;
    setMediaError(null);
    if (playing) {
      el.pause();
      setPlaying(false);
    } else {
      try {
        await el.play();
        setPlaying(true);
      } catch {
        setMediaError(
          `Your browser could not decode ${fileName} inline. Use Download to open it in a local media player.`,
        );
      }
    }
  };

  const toggleMute = () => {
    const el = mediaRef.current;
    if (!el) return;
    const nextMuted = !el.muted;
    el.muted = nextMuted;
    setMuted(nextMuted);
  };

  const handleVolumeChange = (nextVol: number) => {
    const clamped = Math.max(0, Math.min(1, nextVol));
    setVolume(clamped);
    const el = mediaRef.current;
    if (!el) return;
    el.volume = clamped;
    const nextMuted = clamped === 0;
    el.muted = nextMuted;
    setMuted(nextMuted);
  };

  const handleSeek = (nextTime: number) => {
    const el = mediaRef.current;
    const maxTime = duration > 0 ? duration : el?.duration || 0;
    const clamped = Math.max(0, Math.min(maxTime || nextTime, nextTime));
    setCurrentTime(clamped);
    if (el) {
      el.currentTime = clamped;
    }
  };

  const cycleSpeed = () => {
    const idx = SPEED_OPTIONS.indexOf(playbackRate as (typeof SPEED_OPTIONS)[number]);
    const next = SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length] ?? 1;
    setPlaybackRate(next);
    if (mediaRef.current) {
      mediaRef.current.playbackRate = next;
    }
  };

  const toggleFullscreen = async () => {
    const el = containerRef.current;
    if (!el || kind !== "video") return;
    try {
      if (document.fullscreenElement === el) {
        await document.exitFullscreen();
        setIsFullscreen(false);
      } else if (typeof el.requestFullscreen === "function") {
        await el.requestFullscreen();
        setIsFullscreen(true);
      } else {
        setIsFullscreen((prev) => !prev);
      }
    } catch {
      setIsFullscreen((prev) => !prev);
    }
  };

  return (
    <div
      ref={containerRef}
      className={`training-player ${kind === "video" ? "is-video" : "is-audio"} ${
        isFullscreen ? "is-fullscreen" : ""
      }`}
    >
      {kind === "video" ? (
        <div className="training-video-stage" onClick={() => void togglePlay()}>
          <video
            ref={(node) => {
              mediaRef.current = node;
            }}
            className="training-video-el"
            src={src}
            preload="metadata"
            playsInline
            aria-label={title}
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration;
              setDuration(Number.isFinite(d) ? d : 0);
            }}
            onTimeUpdate={(e) => {
              setCurrentTime(e.currentTarget.currentTime);
            }}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            onError={() =>
              setMediaError(
                `This browser cannot play ${mimeType || fileName} directly. Download the file to watch it locally.`,
              )
            }
          />
        </div>
      ) : (
        <div className="training-audio-stage">
          <div className="training-audio-disc" aria-hidden="true">
            <Music size={26} />
          </div>
          <div className="training-audio-meta">
            <div className="training-audio-title">{title}</div>
            <div className="training-audio-sub">{fileName}</div>
          </div>
          <audio
            ref={(node) => {
              mediaRef.current = node;
            }}
            src={src}
            preload="metadata"
            aria-label={title}
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration;
              setDuration(Number.isFinite(d) ? d : 0);
            }}
            onTimeUpdate={(e) => {
              setCurrentTime(e.currentTarget.currentTime);
            }}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            onError={() =>
              setMediaError(
                `This browser cannot play ${mimeType || fileName} directly. Download the file to listen locally.`,
              )
            }
          />
        </div>
      )}

      {mediaError && (
        <div className="training-player-error" role="alert">
          <AlertTriangle size={16} />
          <span>{mediaError}</span>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onDownload}>
            <Download size={14} /> Download file
          </button>
        </div>
      )}

      <div className="training-player-controls">
        <button
          type="button"
          className="training-ctrl-btn is-primary"
          onClick={() => void togglePlay()}
          aria-label={playing ? "Pause" : "Play"}
          title={playing ? "Pause" : "Play"}
        >
          {playing ? <Pause size={16} /> : <Play size={16} />}
        </button>

        <span className="training-time-readout">
          {formatTrainingMediaTime(currentTime)} / {formatTrainingMediaTime(duration)}
        </span>

        <input
          type="range"
          className="training-seek-slider"
          aria-label="Seek media progress"
          min={0}
          max={duration > 0 ? duration : 100}
          step={0.1}
          value={duration > 0 ? Math.min(currentTime, duration) : currentTime}
          onChange={(e) => handleSeek(Number(e.target.value))}
        />

        <div className="training-volume-wrap">
          <button
            type="button"
            className="training-ctrl-btn"
            onClick={toggleMute}
            aria-label={muted || volume === 0 ? "Unmute" : "Mute"}
            title={muted || volume === 0 ? "Unmute" : "Mute"}
          >
            {muted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>
          <input
            type="range"
            className="training-volume-slider"
            aria-label="Volume"
            min={0}
            max={1}
            step={0.05}
            value={muted ? 0 : volume}
            onChange={(e) => handleVolumeChange(Number(e.target.value))}
          />
        </div>

        <button
          type="button"
          className="training-speed-btn"
          onClick={cycleSpeed}
          aria-label="Playback speed"
          title="Change playback speed"
        >
          {playbackRate}x
        </button>

        {kind === "video" && (
          <button
            type="button"
            className="training-ctrl-btn"
            onClick={() => void toggleFullscreen()}
            aria-label={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
            title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
          >
            {isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
        )}
      </div>
    </div>
  );
}
