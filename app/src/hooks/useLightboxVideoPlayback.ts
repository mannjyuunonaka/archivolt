import { useRef, useState, useCallback, useEffect, useLayoutEffect } from 'react';
import type { MediaFileItem } from '../types.ts';
import {
  readSavedMuteState,
  saveMuteState,
  syncVideoMuteState,
  releaseVideoElement,
} from '../utils/lightboxMedia.ts';

interface UseLightboxVideoPlaybackOptions {
  file: MediaFileItem | null;
}

const PLAYBACK_RATES = [1, 1.25, 1.5, 2, 0.5] as const;
export type VideoPlaybackRate = (typeof PLAYBACK_RATES)[number];

export type VideoLoadingEvent =
  | 'loadstart'
  | 'waiting'
  | 'stalled'
  | 'seeking'
  | 'canplay'
  | 'playing'
  | 'seeked'
  | 'timeupdate'
  | 'pause'
  | 'error';

export function shouldShowVideoLoadingForEvent(
  event: VideoLoadingEvent,
  readyState: number
): boolean | null {
  switch (event) {
    case 'loadstart':
    case 'waiting':
    case 'seeking':
      return true;
    case 'stalled':
      return readyState < 3 ? true : null;
    case 'canplay':
    case 'playing':
    case 'error':
      return false;
    case 'seeked':
    case 'pause':
      return readyState >= 2 ? false : null;
    case 'timeupdate':
      return readyState >= 3 ? false : null;
    default:
      return null;
  }
}

function formatDurationCompact(seconds: number): string {
  if (!seconds || seconds <= 0) return '0:00';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

/**
 * MediaLightbox 用の 60fps rAF スクラブ・再生速度・スキップ・アニメーション WebP 再生制御フック
 */
export function useLightboxVideoPlayback({ file }: UseLightboxVideoPlaybackOptions) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const seekBarRef = useRef<HTMLDivElement | null>(null);
  const seekFillRef = useRef<HTMLDivElement | null>(null);
  const seekTimeLabelRef = useRef<HTMLDivElement | null>(null);

  const [, setIsPlaying] = useState<boolean>(true);
  const [playFeedback, setPlayFeedback] = useState<'play' | 'pause' | null>(null);
  const [seekFeedback, setSeekFeedback] = useState<{ delta: number; id: number } | null>(null);
  const [isMuted, setIsMuted] = useState<boolean>(() => readSavedMuteState());
  const isMutedRef = useRef<boolean>(isMuted);
  isMutedRef.current = isMuted;
  const [playbackRate, setPlaybackRate] = useState<VideoPlaybackRate>(1);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);
  const [isScrubbing, setIsScrubbing] = useState<boolean>(false);
  const [transcodeFallbackFileId, setTranscodeFallbackFileId] = useState<number | null>(null);
  const [animatedWebpImageFallbackId, setAnimatedWebpImageFallbackId] = useState<number | null>(null);
  const [isVideoLoading, setIsVideoLoading] = useState<boolean>(false);

  const playFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seekFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadingDelayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seekRafRef = useRef<number | null>(null);
  const lastVideoSeekAtRef = useRef<number>(0);
  const pendingSeekTimeRef = useRef<number | null>(null);
  const pendingSeekRatioRef = useRef<number>(0);
  const pendingDurationRef = useRef<number>(0);

  const isAnimatedWebpFile = useCallback(
    (target: MediaFileItem | null | undefined): boolean =>
      Boolean(
        target &&
          target.media_type === 'image' &&
          target.ext?.toLowerCase() === '.webp' &&
          target.is_animated
      ),
    []
  );

  const isAnimatedWebpVideo = Boolean(
    file && isAnimatedWebpFile(file) && animatedWebpImageFallbackId !== file.id
  );
  const isVideoPlayback = Boolean(file && (file.media_type === 'video' || isAnimatedWebpVideo));

  const handleTogglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (playFeedbackTimerRef.current) {
      clearTimeout(playFeedbackTimerRef.current);
    }
    if (v.paused) {
      void v.play();
      setIsPlaying(true);
      setPlayFeedback('play');
    } else {
      v.pause();
      setIsPlaying(false);
      setPlayFeedback('pause');
    }
    playFeedbackTimerRef.current = setTimeout(() => {
      setPlayFeedback(null);
      playFeedbackTimerRef.current = null;
    }, 350);
  }, []);

  const clearVideoLoading = useCallback(() => {
    if (loadingDelayTimerRef.current) {
      clearTimeout(loadingDelayTimerRef.current);
      loadingDelayTimerRef.current = null;
    }
    setIsVideoLoading(false);
  }, []);

  const scheduleVideoLoading = useCallback(() => {
    if (loadingDelayTimerRef.current) return;
    loadingDelayTimerRef.current = setTimeout(() => {
      loadingDelayTimerRef.current = null;
      setIsVideoLoading(true);
    }, 120);
  }, []);

  const handleVideoLoadingEvent = useCallback(
    (event: VideoLoadingEvent, video?: HTMLVideoElement | null) => {
      const next = shouldShowVideoLoadingForEvent(event, video?.readyState ?? 0);
      if (next === true) {
        scheduleVideoLoading();
      } else if (next === false) {
        clearVideoLoading();
      }
    },
    [clearVideoLoading, scheduleVideoLoading]
  );

  const handleTimeUpdate = useCallback(() => {
    if (videoRef.current) {
      if (videoRef.current.readyState >= 3) {
        clearVideoLoading();
      }
      if (!isScrubbing) {
        setCurrentTime(videoRef.current.currentTime);
      }
    }
  }, [clearVideoLoading, isScrubbing]);

  const handleLoadedMetadata = useCallback(() => {
    if (videoRef.current) {
      syncVideoMuteState(videoRef.current, isMutedRef.current);
      videoRef.current.playbackRate = playbackRate;
      if (videoRef.current.duration && Number.isFinite(videoRef.current.duration)) {
        setDuration(videoRef.current.duration);
      }
    }
  }, [playbackRate]);

  const applyVideoSeekTime = useCallback((nextTime: number, commitImmediate: boolean) => {
    const v = videoRef.current;
    if (!v) return;
    const now = performance.now();
    if (!commitImmediate && now - lastVideoSeekAtRef.current < 50) {
      return;
    }
    lastVideoSeekAtRef.current = now;
    const maybeFastSeek = (v as HTMLVideoElement & { fastSeek?: (t: number) => void }).fastSeek;
    if (!commitImmediate && typeof maybeFastSeek === 'function') {
      try {
        maybeFastSeek.call(v, nextTime);
        return;
      } catch {
        // fallback to currentTime
      }
    }
    v.currentTime = nextTime;
  }, []);

  const seekToClientX = useCallback(
    (clientX: number, commitImmediate = false) => {
      const bar = seekBarRef.current;
      if (!bar) return;
      const rect = bar.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const effectiveDur = duration || file?.duration || 0;
      if (effectiveDur <= 0) return;

      const nextTime = ratio * effectiveDur;
      pendingSeekTimeRef.current = nextTime;
      pendingSeekRatioRef.current = ratio;
      pendingDurationRef.current = effectiveDur;

      if (commitImmediate) {
        if (seekRafRef.current !== null) {
          cancelAnimationFrame(seekRafRef.current);
          seekRafRef.current = null;
        }
        if (seekFillRef.current) {
          seekFillRef.current.style.width = `${ratio * 100}%`;
        }
        if (seekTimeLabelRef.current) {
          seekTimeLabelRef.current.textContent = `${formatDurationCompact(nextTime)} / ${formatDurationCompact(effectiveDur)}`;
        }
        applyVideoSeekTime(nextTime, true);
        setCurrentTime(nextTime);
        pendingSeekTimeRef.current = null;
        return;
      }

      if (seekRafRef.current === null) {
        seekRafRef.current = requestAnimationFrame(() => {
          seekRafRef.current = null;
          const t = pendingSeekTimeRef.current;
          const r = pendingSeekRatioRef.current;
          const dur = pendingDurationRef.current;
          if (t === null) return;
          if (seekFillRef.current) {
            seekFillRef.current.style.width = `${r * 100}%`;
          }
          if (seekTimeLabelRef.current) {
            seekTimeLabelRef.current.textContent = `${formatDurationCompact(t)} / ${formatDurationCompact(dur)}`;
          }
          applyVideoSeekTime(t, false);
        });
      }
    },
    [applyVideoSeekTime, duration, file?.duration]
  );

  const skipBySeconds = useCallback(
    (deltaSeconds: number) => {
      const v = videoRef.current;
      if (!v) return;
      const effectiveDur =
        (Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0) ||
        duration ||
        file?.duration ||
        0;
      if (effectiveDur <= 0) return;
      const baseTime = Number.isFinite(v.currentTime) ? v.currentTime : currentTime;
      const nextTime = Math.max(0, Math.min(effectiveDur, baseTime + deltaSeconds));
      v.currentTime = nextTime;
      setCurrentTime(nextTime);

      if (seekFeedbackTimerRef.current) {
        clearTimeout(seekFeedbackTimerRef.current);
      }
      setSeekFeedback({ delta: deltaSeconds, id: Date.now() });
      seekFeedbackTimerRef.current = setTimeout(() => {
        setSeekFeedback(null);
        seekFeedbackTimerRef.current = null;
      }, 480);
    },
    [currentTime, duration, file?.duration]
  );

  const cyclePlaybackRate = useCallback(() => {
    setPlaybackRate((prev) => {
      const idx = PLAYBACK_RATES.indexOf(prev);
      const next = PLAYBACK_RATES[(idx + 1) % PLAYBACK_RATES.length];
      if (videoRef.current) {
        videoRef.current.playbackRate = next;
      }
      return next;
    });
  }, []);

  const syncVideoMuteElement = useCallback((el?: HTMLVideoElement | null) => {
    const target = el ?? videoRef.current;
    if (target) {
      syncVideoMuteState(target, isMutedRef.current);
    }
  }, []);

  const applyMuteState = useCallback((nextMuted: boolean) => {
    isMutedRef.current = nextMuted;
    setIsMuted(nextMuted);
    saveMuteState(nextMuted);
    syncVideoMuteState(videoRef.current, nextMuted);
  }, []);

  const toggleMute = useCallback(() => {
    applyMuteState(!isMutedRef.current);
  }, [applyMuteState]);

  useEffect(() => {
    if (!isScrubbing) return;
    const handleGlobalMouseUp = () => {
      if (seekRafRef.current !== null) {
        cancelAnimationFrame(seekRafRef.current);
        seekRafRef.current = null;
      }
      if (pendingSeekTimeRef.current !== null) {
        applyVideoSeekTime(pendingSeekTimeRef.current, true);
        setCurrentTime(pendingSeekTimeRef.current);
        pendingSeekTimeRef.current = null;
      }
      setIsScrubbing(false);
    };
    window.addEventListener('mouseup', handleGlobalMouseUp);
    return () => window.removeEventListener('mouseup', handleGlobalMouseUp);
  }, [applyVideoSeekTime, isScrubbing]);

  useEffect(() => {
    const v = videoRef.current;
    setCurrentTime(0);
    setDuration(file?.duration || 0);
    setIsPlaying(true);
    setPlayFeedback(null);
    setSeekFeedback(null);
    setIsScrubbing(false);
    pendingSeekTimeRef.current = null;

    return () => {
      releaseVideoElement(v);
    };
  }, [file?.id, file?.duration]);

  useEffect(() => {
    if (!isVideoPlayback) {
      clearVideoLoading();
      return;
    }
    if ((videoRef.current?.readyState ?? 0) < 3) {
      scheduleVideoLoading();
    } else {
      clearVideoLoading();
    }
  }, [file?.id, transcodeFallbackFileId, isVideoPlayback, clearVideoLoading, scheduleVideoLoading]);

  useLayoutEffect(() => {
    if (!isVideoPlayback) return;
    if (videoRef.current) {
      syncVideoMuteState(videoRef.current, isMuted);
      if (videoRef.current.playbackRate !== playbackRate) {
        videoRef.current.playbackRate = playbackRate;
      }
    }
  }, [file?.id, file?.media_type, isVideoPlayback, transcodeFallbackFileId, isMuted, playbackRate]);

  useEffect(() => {
    if (!file) {
      releaseVideoElement(videoRef.current);
    }
  }, [file]);

  useEffect(() => {
    return () => {
      if (playFeedbackTimerRef.current) {
        clearTimeout(playFeedbackTimerRef.current);
        playFeedbackTimerRef.current = null;
      }
      if (seekFeedbackTimerRef.current) {
        clearTimeout(seekFeedbackTimerRef.current);
        seekFeedbackTimerRef.current = null;
      }
      if (seekRafRef.current !== null) {
        cancelAnimationFrame(seekRafRef.current);
        seekRafRef.current = null;
      }
      if (loadingDelayTimerRef.current) {
        clearTimeout(loadingDelayTimerRef.current);
        loadingDelayTimerRef.current = null;
      }
      releaseVideoElement(videoRef.current);
    };
  }, []);

  return {
    videoRef,
    seekBarRef,
    seekFillRef,
    seekTimeLabelRef,
    setIsPlaying,
    playFeedback,
    seekFeedback,
    isMuted,
    playbackRate,
    currentTime,
    duration,
    isScrubbing,
    setIsScrubbing,
    transcodeFallbackFileId,
    setTranscodeFallbackFileId,
    animatedWebpImageFallbackId,
    setAnimatedWebpImageFallbackId,
    isAnimatedWebpFile,
    isAnimatedWebpVideo,
    isVideoPlayback,
    isVideoLoading,
    handleVideoLoadingEvent,
    handleTogglePlay,
    handleTimeUpdate,
    handleLoadedMetadata,
    seekToClientX,
    skipBySeconds,
    cyclePlaybackRate,
    applyMuteState,
    toggleMute,
    syncVideoMuteElement,
  };
}
