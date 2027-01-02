import React, { useEffect, useMemo, useRef } from 'react';
import { formatVietnamDateTime } from '../../lib/vietnamTime';

interface ExamWatermarkProps {
  active: boolean;
  studentLabel: string;
  attemptId: string;
  onTamper?: () => void;
}

export function ExamWatermark({
  active,
  studentLabel,
  attemptId,
  onTamper,
}: ExamWatermarkProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const onTamperRef = useRef(onTamper);
  onTamperRef.current = onTamper;

  const stampText = useMemo(() => {
    const shortId = attemptId ? attemptId.slice(0, 8) : 'attempt';
    const timeText = formatVietnamDateTime(new Date().toISOString());
    return `${studentLabel} • ${shortId} • ${timeText}`;
  }, [studentLabel, attemptId]);

  const svgDataUri = useMemo(() => {
    const safeText = stampText
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="380" height="220" viewBox="0 0 380 220"><g transform="rotate(-24 190 110)"><text x="190" y="110" text-anchor="middle" fill="rgba(100,116,139,0.22)" font-family="system-ui, sans-serif" font-size="13" font-weight="600">${safeText}</text></g></svg>`;
    return `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`;
  }, [stampText]);

  useEffect(() => {
    const hostEl = hostRef.current;
    if (!active || !hostEl) return;

    let syncing = false;

    const enforceStyles = (el: HTMLElement) => {
      el.setAttribute('data-exam-watermark', 'true');
      el.setAttribute('data-testid', 'exam-watermark');
      el.setAttribute('aria-hidden', 'true');
      el.removeAttribute('hidden');
      el.style.position = 'fixed';
      el.style.inset = '0';
      el.style.pointerEvents = 'none';
      el.style.userSelect = 'none';
      el.style.zIndex = '40';
      el.style.display = 'block';
      el.style.visibility = 'visible';
      el.style.opacity = '1';
      el.style.backgroundImage = svgDataUri;
      el.style.backgroundRepeat = 'repeat';
    };

    const ensureNode = (): HTMLDivElement => {
      const existing = hostEl.querySelector<HTMLDivElement>('[data-exam-watermark="true"]');
      if (existing) {
        enforceStyles(existing);
        return existing;
      }
      const el = document.createElement('div');
      const sr = document.createElement('span');
      sr.className = 'sr-only';
      sr.textContent = stampText;
      el.appendChild(sr);
      enforceStyles(el);
      hostEl.appendChild(el);
      return el;
    };

    syncing = true;
    ensureNode();
    syncing = false;

    if (typeof MutationObserver === 'undefined') {
      return () => {
        hostEl.innerHTML = '';
      };
    }

    const observer = new MutationObserver((mutations) => {
      if (syncing) return;
      let tampered = false;

      for (const m of mutations) {
        if (m.type === 'childList') {
          if (!hostEl.querySelector('[data-exam-watermark="true"]')) {
            tampered = true;
          }
        } else if (m.type === 'attributes') {
          const target = m.target as HTMLElement;
          if (target.getAttribute('data-exam-watermark') === 'true') {
            const hiddenOrFaded =
              target.style.display === 'none' ||
              target.style.visibility === 'hidden' ||
              (target.style.opacity !== '' && Number(target.style.opacity) < 0.2) ||
              target.hasAttribute('hidden');
            if (hiddenOrFaded) {
              tampered = true;
            }
          }
        }
      }

      if (tampered) {
        syncing = true;
        ensureNode();
        syncing = false;
        onTamperRef.current?.();
      }
    });

    observer.observe(hostEl, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style', 'class', 'hidden'],
    });

    return () => {
      observer.disconnect();
      hostEl.innerHTML = '';
    };
  }, [active, stampText, svgDataUri]);

  if (!active) return null;

  return <div ref={hostRef} className="pointer-events-none select-none" />;
}
