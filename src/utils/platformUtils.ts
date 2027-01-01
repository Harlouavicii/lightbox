import { useEffect, useState } from 'react';

export type PlatformOS = 'ios' | 'ipados' | 'android' | 'macos' | 'windows' | 'linux';
export type DeviceFormFactor = 'phone' | 'tablet' | 'desktop';

export interface PlatformInfo {
  os: PlatformOS;
  formFactor: DeviceFormFactor;
  viewportWidth: number;
  isPhoneViewport: boolean;
  isTabletViewport: boolean;
  isCompactViewport: boolean;
  isTouchDevice: boolean;
  canPickDirectory: boolean;
  canWebkitDirectory: boolean;
  canWebShareFiles: boolean;
  isMobileMemoryConstrained: boolean;
  scanConcurrency: number;
  thumbMaxEdge: number;
  modKeyLabel: '⌘' | 'Ctrl';
  undoShortcutLabel: string;
  badgeLabel: string;
}

function detectOS(): PlatformOS {
  if (typeof navigator === 'undefined') return 'macos';
  const ua = navigator.userAgent || '';
  const platform = navigator.platform || '';
  const maxTouchPoints = navigator.maxTouchPoints || 0;

  // iPadOS 13+ reports platform === 'MacIntel' with maxTouchPoints > 1
  if (/iPad/i.test(ua) || (platform === 'MacIntel' && maxTouchPoints > 1)) {
    return 'ipados';
  }
  if (/iPhone|iPod/i.test(ua)) {
    return 'ios';
  }
  if (/Android/i.test(ua)) {
    return 'android';
  }
  if (/Mac/i.test(platform) || /Mac OS X|Macintosh/i.test(ua)) {
    return 'macos';
  }
  if (/Win/i.test(platform) || /Windows/i.test(ua)) {
    return 'windows';
  }
  return 'linux';
}

function detectWebShareFiles(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (typeof navigator.share !== 'function') return false;
  if (typeof navigator.canShare !== 'function') return false;
  try {
    const testFile = new File(['x'], 'test.jpg', { type: 'image/jpeg' });
    return navigator.canShare({ files: [testFile] });
  } catch {
    return false;
  }
}

function detectWebkitDirectory(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const input = document.createElement('input');
    return 'webkitdirectory' in input;
  } catch {
    return false;
  }
}

function detectTouchDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  return Boolean(
    'ontouchstart' in window ||
      (navigator.maxTouchPoints ?? 0) > 0 ||
      window.matchMedia?.('(pointer: coarse)').matches
  );
}

export function detectPlatformInfo(): PlatformInfo {
  const os = detectOS();
  const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1440;
  const isTouchDevice = detectTouchDevice();

  const canPickDirectory =
    typeof window !== 'undefined' &&
    typeof (window as Window & { showDirectoryPicker?: unknown }).showDirectoryPicker ===
      'function';
  const canWebkitDirectory = detectWebkitDirectory();
  const canWebShareFiles = detectWebShareFiles();

  const isPhoneViewport = viewportWidth < 768;
  const isTabletViewport = viewportWidth >= 768 && viewportWidth < 1024;
  const isCompactViewport = viewportWidth < 1024;

  let formFactor: DeviceFormFactor = 'desktop';
  if (os === 'ios' || (os === 'android' && isPhoneViewport) || isPhoneViewport) {
    formFactor = 'phone';
  } else if (os === 'ipados' || (os === 'android' && !isPhoneViewport) || isTabletViewport) {
    formFactor = 'tablet';
  }

  const deviceMemory =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory
      : undefined;

  const isMobileMemoryConstrained =
    os === 'ios' ||
    os === 'ipados' ||
    os === 'android' ||
    (typeof deviceMemory === 'number' && deviceMemory <= 4);

  const scanConcurrency =
    formFactor === 'phone' ? 1 : formFactor === 'tablet' ? 2 : 3;

  const thumbMaxEdge =
    formFactor === 'phone' ? 480 : formFactor === 'tablet' ? 640 : 480;

  const isAppleCommand = os === 'macos' || os === 'ipados' || os === 'ios';
  const modKeyLabel: '⌘' | 'Ctrl' = isAppleCommand ? '⌘' : 'Ctrl';
  const undoShortcutLabel = `${modKeyLabel}+Z`;

  let badgeLabel = '桌面全功能';
  if (os === 'ios') {
    badgeLabel = 'iPhone · 触控优化';
  } else if (os === 'ipados') {
    badgeLabel = 'iPadOS · 平板模式';
  } else if (os === 'android') {
    badgeLabel = formFactor === 'tablet' ? 'Android · 平板模式' : 'Android · 触控优化';
  } else if (os === 'macos') {
    badgeLabel = isPhoneViewport
      ? 'macOS · 窄屏触控'
      : isTabletViewport
      ? 'macOS · 紧凑视图'
      : 'macOS · 桌面全功能';
  } else if (os === 'windows') {
    badgeLabel = isPhoneViewport
      ? 'Windows · 窄屏视图'
      : isTabletViewport
      ? 'Windows · 紧凑视图'
      : 'Windows · 桌面全功能';
  } else {
    badgeLabel = isPhoneViewport ? '移动视图 · 触控优化' : '桌面全功能';
  }

  return {
    os,
    formFactor,
    viewportWidth,
    isPhoneViewport,
    isTabletViewport,
    isCompactViewport,
    isTouchDevice,
    canPickDirectory,
    canWebkitDirectory,
    canWebShareFiles,
    isMobileMemoryConstrained,
    scanConcurrency,
    thumbMaxEdge,
    modKeyLabel,
    undoShortcutLabel,
    badgeLabel,
  };
}

export function usePlatformInfo(): PlatformInfo {
  const [info, setInfo] = useState<PlatformInfo>(() => detectPlatformInfo());

  useEffect(() => {
    const update = () => setInfo(detectPlatformInfo());
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, []);

  return info;
}

/**
 * Checks whether a file extension is HEIC/HEIF (natively supported in Safari/iOS/macOS,
 * often unsupported for canvas decoding in desktop Chrome/Windows).
 */
export function isHeicExtension(ext: string): boolean {
  const lower = ext.toLowerCase();
  return lower === 'heic' || lower === 'heif';
}
