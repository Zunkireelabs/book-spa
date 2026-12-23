import React, { useEffect, useRef, useState } from 'react';
import Icon from '../../../components/AppIcon';
import ModalShell from '../../../components/ui/ModalShell';
import Tooltip from 'components/ui/Tooltip';
import { NEPAL_TZ } from '../../../utils/nepalTime';

const addedOn = (iso) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: NEPAL_TZ }) : '');

const ROUND = 'w-11 h-11 shrink-0 rounded-full border border-white/30 inline-flex items-center justify-center hover:bg-white/10 spa-transition-fast';
const ARROW = 'absolute top-1/2 -translate-y-1/2 w-12 h-12 rounded-full bg-white/90 text-text-primary inline-flex items-center justify-center disabled:opacity-35';
const SWIPE_PX = 50;
const pageZoom = () => window.visualViewport?.scale ?? 1;

// The large view of one customer's photos. Full files are fetched only for the photo on screen and, once that has
// arrived, its two neighbours; the strip uses the small copies.
const PhotoViewer = ({ photos, index, onIndex, onClose, onDelete, onRetry, paused = false }) => {
  const photo = photos[index];
  const [loaded, setLoaded] = useState(null); // url of the full file on screen
  const [failed, setFailed] = useState(null); // url that would not load
  const [retrying, setRetrying] = useState(false);
  const [attempt, setAttempt] = useState(0); // remounts the <img> on Try again even when the url is unchanged
  const stripRef = useRef(null);
  const barRef = useRef(null);
  const touchX = useRef(null);
  const [zoomed, setZoomed] = useState(false); // once zoomed in, one finger moves around the photo instead of changing it
  const full = photo.photo_url;
  const isLoaded = loaded === full;
  const isFailed = !full || failed === full;
  const many = photos.length > 1;
  const go = (i) => { if (i >= 0 && i < photos.length) onIndex(i); };
  const goRef = useRef(go);
  goRef.current = go;

  useEffect(() => {
    if (paused) return undefined; // the delete dialog owns the keys
    const onKey = (e) => {
      if (e.key === 'ArrowLeft') goRef.current(index - 1);
      if (e.key === 'ArrowRight') goRef.current(index + 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [index, paused]);

  useEffect(() => {
    const strip = stripRef.current;
    const current = strip?.children[index];
    if (current) strip.scrollLeft = current.offsetLeft - (strip.clientWidth - current.offsetWidth) / 2;
  }, [index, photos.length]);

  useEffect(() => {
    if (!isLoaded) return;
    [photos[index + 1], photos[index - 1]].forEach((p) => { if (p?.photo_url) new Image().src = p.photo_url; });
  }, [isLoaded, index, photos]);

  useEffect(() => { // deleting removes what had focus: keep it inside the view
    if (!paused && document.activeElement === document.body) barRef.current?.closest('[role="dialog"]')?.focus();
  }, [photos.length, paused]);

  useEffect(() => { // index.html caps zoom at 1, which Android obeys: lift the cap while the photo is open
    const meta = document.querySelector('meta[name="viewport"]');
    const capped = meta?.getAttribute('content');
    if (capped) meta.setAttribute('content', capped.replace(/,\s*maximum-scale=[\d.]+/, ''));
    const onZoom = () => setZoomed(pageZoom() > 1.01);
    window.visualViewport?.addEventListener('resize', onZoom);
    return () => {
      window.visualViewport?.removeEventListener('resize', onZoom);
      if (capped) meta.setAttribute('content', capped);
    };
  }, []);

  const startTouch = (e) => { // a second finger is a pinch, not a swipe
    touchX.current = e.touches.length === 1 && pageZoom() <= 1.01 ? e.touches[0].clientX : null;
  };

  const retry = async () => {
    setRetrying(true);
    await onRetry();
    setFailed(null);
    setLoaded(null);
    setAttempt((n) => n + 1);
    setRetrying(false);
  };

  const endSwipe = (e) => {
    if (touchX.current === null) return;
    const dx = e.changedTouches[0].clientX - touchX.current;
    touchX.current = null;
    if (Math.abs(dx) > SWIPE_PX) go(index + (dx < 0 ? 1 : -1));
  };

  return (
    <ModalShell
      viewer
      onClose={() => { if (!paused) onClose(); }}
      aria-label="Customer photos"
    >
      <div ref={barRef} className="flex items-center justify-between gap-3 px-4 pt-[max(12px,env(safe-area-inset-top))] pb-3">
        <p className="text-sm tabular-nums">{index + 1} / {photos.length}{photo.created_at ? ` · ${addedOn(photo.created_at)}` : ''}</p>
        <div className="flex gap-2">
          {onDelete && <Tooltip label="Delete photo"><button type="button" aria-label="Delete photo" onClick={onDelete} className={ROUND}><Icon name="Trash2" size={20} /></button></Tooltip>}
          <Tooltip label="Close"><button type="button" aria-label="Close photos" onClick={onClose} className={ROUND}><Icon name="X" size={20} /></button></Tooltip>
        </div>
      </div>

      <div
        className={`relative flex-1 min-h-0 sm:mx-6 ${zoomed ? 'touch-auto' : 'touch-pan-y touch-pinch-zoom'}`}
        onTouchStart={startTouch}
        onTouchEnd={endSwipe}
      >
        {isFailed ? (
          <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-sm">
            <span>Couldn't load this photo</span>
            <button type="button" onClick={retry} disabled={retrying} className="h-11 px-4 rounded-spa border border-white/40 hover:bg-white/10 disabled:opacity-50">
              {retrying ? 'Trying...' : 'Try again'}
            </button>
          </div>
        ) : (
          <>
            {!isLoaded && photo.thumb_url && photo.thumb_url !== full && (
              <img key={`t-${photo.id}`} src={photo.thumb_url} alt="" className="absolute inset-0 w-full h-full object-contain" />
            )}
            <img
              key={`${photo.id}-${attempt}`}
              src={full}
              alt={`Photo ${index + 1} of ${photos.length}`}
              onLoad={() => setLoaded(full)}
              onError={() => setFailed(full)}
              className={`absolute inset-0 w-full h-full object-contain ${isLoaded ? '' : 'opacity-0'}`}
            />
          </>
        )}
        {many && (
          <>
            <button type="button" aria-label="Previous photo" onClick={() => go(index - 1)} disabled={index === 0} className={`${ARROW} left-2`}><Icon name="ChevronLeft" size={22} /></button>
            <button type="button" aria-label="Next photo" onClick={() => go(index + 1)} disabled={index === photos.length - 1} className={`${ARROW} right-2`}><Icon name="ChevronRight" size={22} /></button>
          </>
        )}
      </div>

      {many && (
        <div ref={stripRef} className="relative flex shrink-0 justify-[safe_center] gap-2 overflow-x-auto px-4 pt-3.5 pb-[max(14px,env(safe-area-inset-bottom))]">
          {photos.map((p, i) => (
            <button
              key={p.id}
              type="button"
              aria-label={`Show photo ${i + 1}`}
              aria-current={i === index}
              onClick={() => go(i)}
              className={`w-20 h-14 shrink-0 rounded-md overflow-hidden ${i === index ? 'outline-2 outline-white outline-offset-1' : 'opacity-60'}`}
            >
              <img src={p.thumb_url || p.photo_url} alt="" loading="lazy" className="w-full h-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </ModalShell>
  );
};

export default PhotoViewer;
