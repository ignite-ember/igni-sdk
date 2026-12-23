"use client";
/**
 * An image in the viewer, at the scale that fits its panel, with the zoom's
 * controls over its corner. Ctrl or ⌘ with the wheel (a pinch) zooms about the
 * pointer, a drag moves a picture larger than its panel, a double click
 * switches between fitted and full size. Adapted from igni-app.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type SyntheticEvent } from "react";
import { flushSync } from "react-dom";

import { ExpandIcon, NamedIcon } from "../Icons.js";
import { Button } from "../page/Button.js";
import { ImageZoom, type ImageZoomView as Drawn, type Point, type ZoomOutcome } from "./ImageZoom.js";
import type { FilesLabels } from "./labels.js";
import { ScrollTween } from "./scrollTween.js";

/** How long a zoom takes to glide into place. */
const ZOOM_MS = 140;

/** Whether the person asked for less motion than the zoom's glide. */
function reducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

/** A drag of the picture across the pane. */
interface Drag {
  pointerId: number;
  x: number;
  y: number;
  left: number;
  top: number;
}

/** The view's props. */
export interface ImageZoomViewProps {
  /** The picture's address. */
  src: string;
  /** What it is called. */
  alt: string;
  labels: FilesLabels;
}

/** A picture that can be zoomed and moved. */
export function ImageZoomView({ src, alt, labels }: ImageZoomViewProps) {
  const zoom = useRef(new ImageZoom()).current;
  const tween = useRef(new ScrollTween()).current;
  const paneRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const drag = useRef<Drag | null>(null);
  /** Where a wheel zoom put the pane, applied once the picture is its
   *  new size. */
  const pending = useRef<Point | null>(null);
  const [view, setView] = useState<Drawn>(zoom.view);

  /** Whether the picture glides into a new scale (a button, a key) or
   *  follows a gesture at once (a wheel). */
  const glide = useCallback((on: boolean) => {
    imgRef.current?.classList.toggle("is-gliding", on);
  }, []);

  /** Draw a zoom: the new picture, and the pane scrolled to where the
   *  zoom was about. */
  const apply = useCallback(
    (outcome: ZoomOutcome) => {
      glide(true);
      setView(outcome.view);
      const el = paneRef.current;
      if (!el) return;
      tween.start(el, outcome.scroll, reducedMotion() ? 0 : ZOOM_MS);
    },
    [glide, tween],
  );

  /** The next level up, about the middle of the pane. */
  const zoomIn = useCallback(() => {
    const el = paneRef.current;
    if (!el) return;
    apply(zoom.zoomIn(zoom.centre(), { x: el.scrollLeft, y: el.scrollTop }));
  }, [apply, zoom]);

  /** The next level down, about the middle of the pane. */
  const zoomOut = useCallback(() => {
    const el = paneRef.current;
    if (!el) return;
    apply(zoom.zoomOut(zoom.centre(), { x: el.scrollLeft, y: el.scrollTop }));
  }, [apply, zoom]);

  /** Draw the picture at the scale that fits the pane. */
  const fit = useCallback(() => {
    const el = paneRef.current;
    if (!el) return;
    apply(zoom.fit({ x: el.scrollLeft, y: el.scrollTop }));
  }, [apply, zoom]);

  // The pane's size decides the fit scale, so it is measured as the pane
  // is laid out and again whenever it changes.
  useEffect(() => {
    const el = paneRef.current;
    if (!el) return;
    const measure = () => {
      zoom.setPanelSize(el.clientWidth, el.clientHeight);
      setView(zoom.view);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [zoom]);

  // Another file: the picture starts again at the scale that fits.
  useEffect(() => {
    zoom.reset();
    setView(zoom.view);
    const el = paneRef.current;
    if (el) {
      el.scrollLeft = 0;
      el.scrollTop = 0;
    }
  }, [src, zoom]);

  useEffect(() => () => tween.cancel(), [tween]);

  // A wheel with the zoom key zooms the picture about the pointer; a
  // plain wheel scrolls the pane. The picture follows the fingers: the
  // new scale and the new scroll are applied at once, with no glide to
  // wait for, so a pinch moves the picture as it happens.
  useEffect(() => {
    const el = paneRef.current;
    if (!el) return undefined;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      // A glide from an earlier step would fight this one.
      tween.cancel();
      glide(false);
      const rect = el.getBoundingClientRect();
      const outcome = zoom.zoomByWheel(
        event.deltaY,
        { x: event.clientX - rect.left, y: event.clientY - rect.top },
        { x: el.scrollLeft, y: el.scrollTop },
      );
      pending.current = outcome.scroll;
      // The picture is drawn in the same frame as the gesture, so it
      // moves with the fingers rather than a frame behind them.
      flushSync(() => setView(outcome.view));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [glide, tween, zoom]);

  // The pane goes where a wheel zoom put it, as soon as the picture is
  // its new size — the scroll cannot be set before that, or the pane
  // would not let it go that far.
  useLayoutEffect(() => {
    const el = paneRef.current;
    const to = pending.current;
    if (!el || !to) return;
    pending.current = null;
    el.scrollLeft = to.x;
    el.scrollTop = to.y;
  }, [view]);

  // Keys pressed in the picture or on its controls; the host page keeps its own zoom elsewhere.
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey) return;
    const mod = event.metaKey || event.ctrlKey;
    if (event.key === "+" || event.key === "=") zoomIn();
    else if (event.key === "-") zoomOut();
    else if (event.key === "0" && mod) fit();
    else return;
    event.preventDefault();
  };

  const onLoad = (event: SyntheticEvent<HTMLImageElement>) => {
    const img = event.currentTarget;
    zoom.setImageSize(img.naturalWidth, img.naturalHeight);
    setView(zoom.view);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    // A finger already moves the pane by itself.
    if (event.button !== 0 || !view.pannable || event.pointerType === "touch") return;
    const el = paneRef.current;
    if (!el) return;
    drag.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      left: el.scrollLeft,
      top: el.scrollTop,
    };
    el.setPointerCapture?.(event.pointerId);
    el.style.cursor = "grabbing";
    el.focus({ preventScroll: true });
    event.preventDefault();
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const held = drag.current;
    const el = paneRef.current;
    if (!held || !el || held.pointerId !== event.pointerId) return;
    el.scrollLeft = held.left - (event.clientX - held.x);
    el.scrollTop = held.top - (event.clientY - held.y);
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    const el = paneRef.current;
    if (!el) return;
    el.releasePointerCapture?.(event.pointerId);
    el.style.cursor = "";
  };

  const onDoubleClick = () => {
    const el = paneRef.current;
    if (!el) return;
    apply(zoom.toggleFit({ x: el.scrollLeft, y: el.scrollTop }));
  };

  return (
    <div className="igni-files-zoom" data-pannable={view.pannable || undefined} onKeyDown={onKeyDown}>
      <div
        className="igni-files-zoom-pane"
        ref={paneRef}
        role="group"
        aria-label={alt}
        tabIndex={0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onDoubleClick={onDoubleClick}
      >
        <div className="igni-files-zoom-canvas" style={{ width: view.width, height: view.height }}>
          <img
            className="igni-files-zoom-image"
            ref={imgRef}
            src={src}
            alt={alt}
            draggable={false}
            onLoad={onLoad}
            style={{ transform: `scale(${view.scale})` }}
          />
        </div>
      </div>
      <div className="igni-files-zoom-bar" role="toolbar" aria-label={labels.zoom}>
        <Button variant="icon" size="sm" label={labels.zoomOut} icon={<NamedIcon name="minus" size={14} />} onClick={zoomOut} />
        <span className="igni-files-zoom-level" aria-live="polite">
          {view.fit ? labels.fitted : `${view.percent}%`}
        </span>
        <Button variant="icon" size="sm" label={labels.zoomIn} icon={<NamedIcon name="plus" size={14} />} onClick={zoomIn} />
        <Button variant="icon" size="sm" label={labels.zoomFit} icon={<ExpandIcon />} onClick={fit} />
      </div>
    </div>
  );
}
